//! Non-destructive caption edits: retime text, split at a word boundary, merge
//! adjacent blocks.

use ezdit_core::CaptionId;
use ezdit_model::{Caption, CaptionWord, Extra};

use crate::caption_layout::layout_lines;

const EDIT_MAX_CHARS: usize = 42;
const EDIT_MAX_LINES: usize = 2;
const MERGE_MAX_LINES: usize = 4;

fn words_from_text(text: &str) -> Vec<&str> {
    text.split_whitespace()
        .filter(|word| !word.is_empty())
        .collect()
}

fn weight_of(word: &str) -> usize {
    word.chars().count().max(1)
}

fn words_to_caption_text(words: &[CaptionWord], max_lines: usize) -> String {
    if words.is_empty() {
        return String::new();
    }
    layout_lines(words, EDIT_MAX_CHARS, max_lines).join("\n")
}

/// Replaces the caption's text and spreads its existing duration across the new
/// words proportionally to word length. Caption id, start and end are preserved,
/// so an edit never moves the block on the timeline.
#[must_use]
pub fn edit_caption_text(caption: &Caption, new_text: &str) -> Caption {
    let tokens = words_from_text(new_text);
    let text = tokens.join(" ");
    let duration = (caption.end - caption.start).max(0.0);

    if tokens.is_empty() {
        return Caption {
            text: String::new(),
            words: Vec::new(),
            ..caption.clone()
        };
    }

    let total_weight: usize = tokens.iter().map(|token| weight_of(token)).sum();
    let mut words = Vec::with_capacity(tokens.len());
    let mut cursor = caption.start;

    for (index, token) in tokens.iter().enumerate() {
        let is_last = index + 1 == tokens.len();
        let slice = if is_last {
            caption.end - cursor
        } else {
            duration * weight_of(token) as f64 / total_weight as f64
        };
        let end = if is_last {
            caption.end
        } else {
            caption.end.min(cursor + slice)
        };
        words.push(CaptionWord {
            text: (*token).to_owned(),
            start: cursor,
            end: cursor.max(end),
        });
        cursor = end;
    }

    Caption {
        text,
        words,
        ..caption.clone()
    }
}

/// Splits a caption at a timeline time. The cut snaps to the first word whose
/// midpoint is after `at`, so no word is shared between the two captions.
/// Splitting outside the caption (or with a single word) is a no-op.
#[must_use]
pub fn split_caption(caption: &Caption, at: f64) -> Vec<Caption> {
    if !at.is_finite() || at <= caption.start || at >= caption.end {
        return vec![caption.clone()];
    }

    let fallback = if caption.text.is_empty() {
        caption
            .words
            .iter()
            .map(|word| word.text.as_str())
            .collect::<Vec<_>>()
            .join(" ")
    } else {
        caption.text.clone()
    };
    let source = if caption.words.len() >= 2 {
        caption.clone()
    } else {
        edit_caption_text(caption, &fallback)
    };
    if source.words.len() < 2 {
        return vec![caption.clone()];
    }

    let cut_index = source
        .words
        .iter()
        .position(|word| (word.start + word.end) / 2.0 >= at);
    let index = cut_index.unwrap_or(source.words.len() - 1);
    if index == 0 {
        return vec![caption.clone()];
    }

    let before = source.words[..index].to_vec();
    let after = source.words[index..].to_vec();
    let boundary = after.first().map_or(caption.end, |word| word.start);

    vec![
        Caption {
            id: CaptionId::from(format!("{}-a", caption.id.as_str())),
            start: caption.start,
            end: boundary,
            text: words_to_caption_text(&before, EDIT_MAX_LINES),
            words: before,
            style: None,
            extra: Extra::new(),
        },
        Caption {
            id: CaptionId::from(format!("{}-b", caption.id.as_str())),
            start: boundary,
            end: caption.end,
            text: words_to_caption_text(&after, EDIT_MAX_LINES),
            words: after,
            style: None,
            extra: Extra::new(),
        },
    ]
}

/// Merges two adjacent captions into one block, sorted and re-laid out.
#[must_use]
pub fn merge_captions(first: &Caption, second: &Caption) -> Caption {
    let mut words: Vec<CaptionWord> = first
        .words
        .iter()
        .chain(second.words.iter())
        .cloned()
        .collect();
    words.sort_by(|left, right| left.start.total_cmp(&right.start));
    let start = first.start.min(second.start);
    let end = first.end.max(second.end);
    let fallback = [first.text.trim(), second.text.trim()]
        .into_iter()
        .filter(|text| !text.is_empty())
        .collect::<Vec<_>>()
        .join(" ");

    Caption {
        id: first.id.clone(),
        start,
        end,
        text: if words.is_empty() {
            fallback
        } else {
            words_to_caption_text(&words, MERGE_MAX_LINES)
        },
        words,
        style: None,
        extra: Extra::new(),
    }
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used, clippy::expect_used)]

    use super::*;
    use crate::test_support::assert_json_eq;
    use serde_json::Value;

    fn fixture() -> Value {
        let path = format!(
            "{}/../../fixtures/golden/ml-captionEdit.json",
            env!("CARGO_MANIFEST_DIR")
        );
        let text = std::fs::read_to_string(path).expect("read fixture");
        serde_json::from_str(&text).expect("parse fixture")
    }

    fn case<'a>(fixture: &'a Value, name: &str) -> &'a Value {
        fixture
            .as_array()
            .expect("fixture array")
            .iter()
            .find(|entry| entry["name"] == name)
            .expect("golden case")
    }

    fn caption(id: &str, start: f64, end: f64, words: Vec<CaptionWord>) -> Caption {
        Caption {
            id: CaptionId::from(id),
            start,
            end,
            text: words
                .iter()
                .map(|word| word.text.as_str())
                .collect::<Vec<_>>()
                .join(" "),
            words,
            style: None,
            extra: Extra::new(),
        }
    }

    fn spoken(start: f64, texts: &[&str]) -> Vec<CaptionWord> {
        texts
            .iter()
            .enumerate()
            .map(|(index, text)| CaptionWord {
                text: (*text).to_owned(),
                start: start + index as f64,
                end: start + index as f64 + 1.0,
            })
            .collect()
    }

    fn assert_caption_eq(actual: &Caption, expected: &Value) {
        assert_json_eq(&serde_json::to_value(actual).expect("serialize"), expected);
    }

    #[test]
    fn text_edits_match_the_fixture() {
        let fixture = fixture();
        let case = case(&fixture, "editCaptionText");
        let original: Caption =
            serde_json::from_value(case["input"]["caption"].clone()).expect("caption");
        let texts = case["input"]["texts"].as_array().expect("texts");
        let output = &case["output"];

        assert_caption_eq(
            &edit_caption_text(&original, texts[0].as_str().expect("text")),
            &output["edited"],
        );
        assert_caption_eq(
            &edit_caption_text(&original, texts[1].as_str().expect("text")),
            &output["normalized"],
        );
        assert_caption_eq(
            &edit_caption_text(&original, texts[2].as_str().expect("text")),
            &output["empty"],
        );
        assert_caption_eq(
            &edit_caption_text(&original, texts[3].as_str().expect("text")),
            &output["many"],
        );
        assert_caption_eq(
            &edit_caption_text(&caption("c2", 5.0, 5.0, Vec::new()), "hello world"),
            &output["zeroLength"],
        );
    }

    #[test]
    fn splitting_matches_the_fixture() {
        let fixture = fixture();
        let case = case(&fixture, "splitCaption");
        let four = caption(
            "c1",
            0.0,
            4.0,
            spoken(0.0, &["one", "two", "three", "four"]),
        );
        let output = &case["output"];

        let middle = split_caption(&four, 2.0);
        let middle_value = serde_json::to_value(&middle).expect("serialize");
        assert_json_eq(&middle_value, &output["middle"]);

        for (index, at) in [0.0_f64, 4.0, f64::NAN].iter().enumerate() {
            let split = split_caption(&four, *at);
            let value = serde_json::to_value(&split).expect("serialize");
            assert_json_eq(&value, &output["outside"][index]);
        }

        let solo = caption("solo", 0.0, 1.0, spoken(0.0, &["hello"]));
        assert_json_eq(
            &serde_json::to_value(split_caption(&solo, 0.5)).expect("serialize"),
            &output["single"],
        );
    }

    #[test]
    fn merging_matches_the_fixture() {
        let fixture = fixture();
        let case = case(&fixture, "mergeCaptions");
        let first = caption("a", 0.0, 2.0, spoken(0.0, &["one", "two"]));
        let second = caption("b", 2.0, 4.0, spoken(2.0, &["three"]));
        assert_caption_eq(&merge_captions(&first, &second), &case["output"]);
    }
}
