//! Caption grouping, line wrapping and timeline layout.
//!
//! Groups words into caption blocks using three signals: a character budget, a
//! pause threshold and sentence punctuation. Word timings stay attached so the
//! renderer can do karaoke highlighting.

use ezdit_core::CaptionId;
use ezdit_model::{Caption, CaptionWord, Extra};
use serde::{Deserialize, Serialize};

/// Default maximum characters per rendered line.
pub const DEFAULT_MAX_CHARS: usize = 42;
/// Default maximum lines per caption.
pub const DEFAULT_MAX_LINES: usize = 2;
/// Default hard limit for a caption's on-screen duration, in seconds.
pub const DEFAULT_MAX_DURATION: f64 = 6.0;
/// Default lower bound for a caption's duration, in seconds.
pub const DEFAULT_MIN_DURATION: f64 = 0.8;
/// Default pause that starts a new caption, in seconds.
pub const DEFAULT_MAX_GAP: f64 = 0.65;
/// Default prefix for generated caption ids.
pub const DEFAULT_ID_PREFIX: &str = "caption";

/// Partial overrides for [`CaptionLayoutOptions`]; `None` uses the default.
#[allow(missing_docs)]
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct CaptionLayoutOptions {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub max_chars: Option<usize>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub max_lines: Option<usize>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub max_duration: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub min_duration: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub max_gap: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub id_prefix: Option<String>,
}

/// Fully resolved layout settings.
#[allow(missing_docs)]
#[derive(Clone, Debug, PartialEq)]
pub struct CaptionLayout {
    pub max_chars: usize,
    pub max_lines: usize,
    pub max_duration: f64,
    pub min_duration: f64,
    pub max_gap: f64,
    pub id_prefix: String,
}

impl Default for CaptionLayout {
    fn default() -> Self {
        Self {
            max_chars: DEFAULT_MAX_CHARS,
            max_lines: DEFAULT_MAX_LINES,
            max_duration: DEFAULT_MAX_DURATION,
            min_duration: DEFAULT_MIN_DURATION,
            max_gap: DEFAULT_MAX_GAP,
            id_prefix: DEFAULT_ID_PREFIX.to_owned(),
        }
    }
}

impl CaptionLayoutOptions {
    /// Fills the unset fields with [`CaptionLayout::default`].
    #[must_use]
    pub fn resolve(&self) -> CaptionLayout {
        let defaults = CaptionLayout::default();
        CaptionLayout {
            max_chars: self.max_chars.unwrap_or(defaults.max_chars),
            max_lines: self.max_lines.unwrap_or(defaults.max_lines),
            max_duration: self.max_duration.unwrap_or(defaults.max_duration),
            min_duration: self.min_duration.unwrap_or(defaults.min_duration),
            max_gap: self.max_gap.unwrap_or(defaults.max_gap),
            id_prefix: self.id_prefix.clone().unwrap_or(defaults.id_prefix),
        }
    }
}

fn is_usable_word(word: &CaptionWord) -> bool {
    word.start.is_finite()
        && word.end.is_finite()
        && word.end > word.start
        && !word.text.trim().is_empty()
}

fn ends_sentence(text: &str) -> bool {
    let trimmed = text.trim();
    let mut chars = trimmed.chars().rev();
    let Some(mut last) = chars.next() else {
        return false;
    };
    if matches!(last, '"' | '\'' | '”' | '’' | ')' | ']') {
        let Some(previous) = chars.next() else {
            return false;
        };
        last = previous;
    }
    matches!(last, '.' | '!' | '?' | '…')
}

/// Splits a group of words into lines no longer than `max_chars`.
#[must_use]
pub fn layout_lines(words: &[CaptionWord], max_chars: usize, max_lines: usize) -> Vec<String> {
    let max_lines = max_lines.max(1);
    let mut lines = Vec::new();
    let mut current = String::new();

    for word in words {
        let text = word.text.trim();
        if text.is_empty() {
            continue;
        }
        let candidate = if current.is_empty() {
            text.to_owned()
        } else {
            format!("{current} {text}")
        };
        if candidate.chars().count() <= max_chars || current.is_empty() {
            current = candidate;
            continue;
        }
        if lines.len() + 1 < max_lines {
            lines.push(std::mem::take(&mut current));
            current = text.to_owned();
        } else {
            // Last allowed line: keep the remaining words rather than dropping them.
            current = candidate;
        }
    }

    if !current.is_empty() {
        lines.push(current);
    }
    lines
}

/// Groups words into caption blocks.
#[must_use]
pub fn group_caption_words(
    words: &[CaptionWord],
    options: &CaptionLayoutOptions,
) -> Vec<Vec<CaptionWord>> {
    let layout = options.resolve();
    let char_budget = layout.max_chars * layout.max_lines;
    let mut sorted: Vec<CaptionWord> = words
        .iter()
        .filter(|word| is_usable_word(word))
        .cloned()
        .collect();
    sorted.sort_by(|left, right| left.start.total_cmp(&right.start));

    let mut groups: Vec<Vec<CaptionWord>> = Vec::new();
    let mut group: Vec<CaptionWord> = Vec::new();

    for word in sorted {
        let Some(previous) = group.last() else {
            group.push(word);
            continue;
        };

        let gap = word.start - previous.end;
        let joined = format!(
            "{} {}",
            group
                .iter()
                .map(|entry| entry.text.trim())
                .collect::<Vec<_>>()
                .join(" "),
            word.text.trim()
        );
        let duration = word.end - group.first().map_or(word.start, |first| first.start);
        let pause_break = gap > layout.max_gap;
        let punctuation_break = ends_sentence(&previous.text);
        let length_break = joined.chars().count() > char_budget;
        let duration_break = duration > layout.max_duration;

        if pause_break || punctuation_break || length_break || duration_break {
            groups.push(std::mem::take(&mut group));
            group.push(word);
        } else {
            group.push(word);
        }
    }

    if !group.is_empty() {
        groups.push(group);
    }
    groups
}

/// Turns Whisper words into editable schema captions. Every word keeps its own
/// timing; `text` contains the line breaks the renderer should honour.
#[must_use]
pub fn layout_captions(words: &[CaptionWord], options: &CaptionLayoutOptions) -> Vec<Caption> {
    let layout = options.resolve();
    let groups = group_caption_words(words, options);

    let mut captions: Vec<Caption> = groups
        .into_iter()
        .enumerate()
        .map(|(index, group)| {
            let start = group.first().map_or(0.0, |first| first.start);
            let end = group.last().map_or(start, |last| last.end);
            let text = layout_lines(&group, layout.max_chars, layout.max_lines).join("\n");
            Caption {
                id: CaptionId::from(format!("{}-{index}", layout.id_prefix)),
                start,
                end,
                text,
                words: group,
                style: None,
                extra: Extra::new(),
            }
        })
        .collect();

    // Extend very short captions into the following pause without overlapping.
    for index in 0..captions.len() {
        let (caption_start, caption_end) = (captions[index].start, captions[index].end);
        let target = caption_start + layout.min_duration;
        let limit = captions
            .get(index + 1)
            .map_or(target, |next| (next.start - 0.02).max(caption_start));
        if caption_end < target {
            let candidate = target.min(limit);
            if candidate > caption_start {
                captions[index].end = candidate;
            }
        }
    }

    captions
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used, clippy::expect_used)]

    use super::*;
    use crate::test_support::assert_json_eq;
    use serde_json::Value;

    fn fixture() -> Value {
        let path = format!(
            "{}/../../fixtures/golden/ml-captionLayout.json",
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

    fn word(text: &str, start: f64, end: f64) -> CaptionWord {
        CaptionWord {
            text: text.to_owned(),
            start,
            end,
        }
    }

    #[test]
    fn line_wrapping_matches_the_fixture() {
        let fixture = fixture();
        let case = case(&fixture, "layoutLines");
        let output = &case["output"];
        assert_eq!(
            layout_lines(
                &[
                    word("one", 0.0, 0.2),
                    word("two", 0.2, 0.4),
                    word("three", 0.4, 0.6)
                ],
                7,
                3
            ),
            output["wrapped"]
                .as_array()
                .expect("wrapped")
                .iter()
                .map(|value| value.as_str().expect("line").to_owned())
                .collect::<Vec<_>>()
        );
        assert_eq!(
            layout_lines(
                &[
                    word("one", 0.0, 0.2),
                    word("two", 0.2, 0.4),
                    word("three", 0.4, 0.6),
                    word("four", 0.6, 0.8),
                    word("five", 0.8, 1.0),
                ],
                7,
                1
            ),
            vec!["one two three four five".to_owned()]
        );
        assert_eq!(
            layout_lines(&[word("supercalifragilistic", 0.0, 1.0)], 5, 2),
            vec!["supercalifragilistic".to_owned()]
        );
        assert_eq!(output["long"][0].as_str(), Some("supercalifragilistic"));
    }

    #[test]
    fn grouping_matches_the_fixture() {
        let fixture = fixture();
        let output = &case(&fixture, "groupCaptionWords")["output"];
        let defaults = CaptionLayoutOptions::default();
        assert_json_eq(
            &serde_json::to_value(group_caption_words(
                &[word("one", 0.0, 0.4), word("two", 1.6, 2.0)],
                &defaults,
            ))
            .expect("serialize"),
            &output["pause"],
        );

        let sentence = vec![
            word("Hello", 0.0, 0.3),
            word("world.", 0.3, 0.8),
            word("Next", 0.9, 1.2),
            word("line", 1.2, 1.5),
        ];
        assert_json_eq(
            &serde_json::to_value(group_caption_words(&sentence, &defaults)).expect("serialize"),
            &output["punctuation"],
        );

        let chars = CaptionLayoutOptions {
            max_chars: Some(5),
            max_lines: Some(1),
            ..Default::default()
        };
        assert_json_eq(
            &serde_json::to_value(group_caption_words(
                &[
                    word("one", 0.0, 0.2),
                    word("two", 0.2, 0.4),
                    word("three", 0.4, 0.6),
                    word("four", 0.6, 0.8),
                ],
                &chars,
            ))
            .expect("serialize"),
            &output["chars"],
        );

        let duration = CaptionLayoutOptions {
            max_duration: Some(2.5),
            ..Default::default()
        };
        assert_json_eq(
            &serde_json::to_value(group_caption_words(
                &[
                    word("slow", 0.0, 2.0),
                    word("talker", 2.0, 4.0),
                    word("here", 4.0, 5.0),
                ],
                &duration,
            ))
            .expect("serialize"),
            &output["duration"],
        );

        assert_json_eq(
            &serde_json::to_value(group_caption_words(
                &[
                    word("second", 1.0, 1.5),
                    word("   ", 1.6, 1.7),
                    word("first", 0.0, 0.5),
                    word("bad", 2.0, 1.0),
                ],
                &defaults,
            ))
            .expect("serialize"),
            &output["sorted"],
        );
    }

    #[test]
    fn caption_layout_matches_the_fixture() {
        let fixture = fixture();
        let case = case(&fixture, "layoutCaptions");
        let words: Vec<CaptionWord> =
            serde_json::from_value(case["input"]["words"].clone()).expect("words");
        let captions = layout_captions(&words, &CaptionLayoutOptions::default());
        let actual = serde_json::to_value(&captions).expect("serialize");
        assert_json_eq(&actual, &case["output"]["captions"]);

        let repeat: Vec<CaptionWord> =
            serde_json::from_value(case["input"]["repeat"].clone()).expect("repeat");
        let options = CaptionLayoutOptions {
            max_chars: Some(7),
            max_lines: Some(1),
            id_prefix: Some("cap".to_owned()),
            ..Default::default()
        };
        let sentence = layout_captions(&repeat, &options);
        assert_json_eq(
            &serde_json::to_value(sentence).expect("serialize"),
            &case["output"]["sentence"],
        );

        assert!(layout_captions(&[], &CaptionLayoutOptions::default()).is_empty());
    }
}
