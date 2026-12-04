//! Whisper chunk cleanup and word helpers.
//!
//! Whisper returns annotation chunks (`[BLANK_AUDIO]`), special tokens and
//! timestamps that may be missing. These helpers turn that raw stream into the
//! schema's [`CaptionWord`] list without losing the audio rhythm.

use ezdit_model::CaptionWord;
use serde::{Deserialize, Serialize};

/// One raw chunk from the ASR runtime.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RawTranscriptChunk {
    /// Untrimmed chunk text.
    pub text: String,
    /// Optional `[start, end]` in seconds.
    #[serde(default)]
    pub timestamp: Option<[Option<f64>; 2]>,
}

/// Drops Whisper's control tokens and annotation-only chunks.
#[must_use]
pub fn is_speech_word(text: &str) -> bool {
    let trimmed = text.trim();
    if trimmed.is_empty() {
        return false;
    }
    if is_special_token(trimmed) {
        return false;
    }
    if is_sound_tag(trimmed) {
        return false;
    }
    true
}

fn is_special_token(text: &str) -> bool {
    text.len() >= 4 && text.starts_with("<|") && text.ends_with("|>")
}

fn is_sound_tag(text: &str) -> bool {
    let bytes = text.as_bytes();
    let Some(first) = bytes.first().copied() else {
        return false;
    };
    let Some(last) = bytes.last().copied() else {
        return false;
    };
    let opener = first == b'[' || first == b'(';
    let closer = (first == b'[' && last == b']') || (first == b'(' && last == b')');
    if !opener || !closer || bytes.len() < 3 {
        return false;
    }
    let inner = text[1..text.len() - 1].to_ascii_lowercase();
    matches!(
        inner.as_str(),
        "blank_audio" | "music" | "applause" | "laughter" | "inaudible"
    )
}

/// Estimates a plausible word duration when the runtime reports no timings.
#[must_use]
pub fn estimate_word_duration(text: &str) -> f64 {
    let letters = text.chars().filter(|ch| !ch.is_whitespace()).count();
    let estimate = 0.08 * letters as f64 + 0.08;
    estimate.clamp(0.18, 1.2)
}

/// Converts raw chunks into schema words, applying an offset and filling missing
/// timestamps without losing the audio rhythm.
#[must_use]
pub fn normalize_word_chunks(
    chunks: &[RawTranscriptChunk],
    offset_seconds: f64,
) -> Vec<CaptionWord> {
    let mut words = Vec::with_capacity(chunks.len());
    let mut cursor = offset_seconds;

    for chunk in chunks {
        let text = chunk.text.trim();
        if !is_speech_word(text) {
            continue;
        }

        let raw_start = chunk.timestamp.and_then(|timestamp| timestamp[0]);
        let raw_end = chunk.timestamp.and_then(|timestamp| timestamp[1]);
        let start = cursor.max(offset_seconds + raw_start.unwrap_or(cursor - offset_seconds));
        let end = (start + 0.02).max(offset_seconds + raw_end.unwrap_or(start - offset_seconds));
        words.push(CaptionWord {
            text: text.to_owned(),
            start,
            end,
        });
        cursor = end;
    }

    words
}

fn normalize_text(text: &str) -> String {
    text.to_lowercase()
        .chars()
        .filter(|ch| ch.is_alphanumeric() || *ch == '\'')
        .collect()
}

/// Drops the duplicate head of a chunk that overlaps the tail of the previous
/// one. Keeps the first copy when text and timing agree.
#[must_use]
pub fn merge_overlap_words(
    existing: &[CaptionWord],
    incoming: &[CaptionWord],
    overlap_start: f64,
    overlap_end: f64,
) -> Vec<CaptionWord> {
    if existing.is_empty() {
        return incoming.to_vec();
    }

    let recent: Vec<&CaptionWord> = existing
        .iter()
        .filter(|word| word.start >= overlap_start - 0.25)
        .collect();
    let mut result = Vec::with_capacity(incoming.len());

    for word in incoming {
        if word.start > overlap_end {
            result.push(word.clone());
            continue;
        }
        let key = normalize_text(&word.text);
        let duplicate = recent.iter().any(|candidate| {
            normalize_text(&candidate.text) == key && (candidate.start - word.start).abs() < 0.4
        });
        if !duplicate {
            result.push(word.clone());
        }
    }

    result
}

/// Joins words back into one display string.
#[must_use]
pub fn words_to_text(words: &[CaptionWord]) -> String {
    words
        .iter()
        .map(|word| word.text.trim())
        .filter(|text| !text.is_empty())
        .collect::<Vec<_>>()
        .join(" ")
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used, clippy::expect_used)]

    use super::*;
    use crate::test_support::assert_json_eq;
    use serde_json::Value;

    fn fixture() -> Value {
        let path = format!(
            "{}/../../fixtures/golden/ml-transcript.json",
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

    fn approx(actual: f64, expected: f64) {
        assert!(
            (actual - expected).abs() <= 1e-9,
            "expected {expected}, got {actual}"
        );
    }

    #[test]
    fn speech_word_detection_matches_the_fixture() {
        let fixture = fixture();
        let case = case(&fixture, "isSpeechWord");
        for (input, expected) in case["input"]
            .as_array()
            .expect("inputs")
            .iter()
            .zip(case["output"].as_array().expect("outputs"))
        {
            assert_eq!(
                is_speech_word(input.as_str().expect("text")),
                expected.as_bool().expect("bool"),
                "{input:?}"
            );
        }
    }

    #[test]
    fn normalization_matches_the_fixture() {
        let fixture = fixture();
        let input = &case(&fixture, "normalizeWordChunks")["input"];
        let output = &case(&fixture, "normalizeWordChunks")["output"];

        let chunks: Vec<RawTranscriptChunk> =
            serde_json::from_value(input["chunks"].clone()).expect("chunks");
        let actual = serde_json::to_value(normalize_word_chunks(
            &chunks,
            input["offset"].as_f64().expect("offset"),
        ))
        .expect("serialize");
        assert_json_eq(&actual, &output["offset"]);

        let partial = normalize_word_chunks(
            &[
                RawTranscriptChunk {
                    text: "one".to_owned(),
                    timestamp: Some([Some(0.0), None]),
                },
                RawTranscriptChunk {
                    text: "two".to_owned(),
                    timestamp: None,
                },
                RawTranscriptChunk {
                    text: "three".to_owned(),
                    timestamp: Some([None, Some(0.9)]),
                },
            ],
            0.0,
        );
        assert_json_eq(
            &serde_json::to_value(partial).expect("serialize"),
            &output["partial"],
        );

        let filtered = normalize_word_chunks(
            &[
                RawTranscriptChunk {
                    text: "   ".to_owned(),
                    timestamp: None,
                },
                RawTranscriptChunk {
                    text: "<|nospeech|>".to_owned(),
                    timestamp: Some([Some(0.0), Some(1.0)]),
                },
                RawTranscriptChunk {
                    text: "word".to_owned(),
                    timestamp: Some([Some(1.0), Some(1.2)]),
                },
            ],
            0.0,
        );
        assert_json_eq(
            &serde_json::to_value(filtered).expect("serialize"),
            &output["filtered"],
        );
    }

    #[test]
    fn overlap_merge_matches_the_fixture() {
        let fixture = fixture();
        let output = &case(&fixture, "mergeOverlapWords")["output"];
        let existing = vec![
            CaptionWord {
                text: "hello".to_owned(),
                start: 28.0,
                end: 28.4,
            },
            CaptionWord {
                text: "world".to_owned(),
                start: 28.4,
                end: 29.0,
            },
        ];
        let incoming = vec![
            CaptionWord {
                text: "Hello".to_owned(),
                start: 28.1,
                end: 28.5,
            },
            CaptionWord {
                text: "again".to_owned(),
                start: 29.1,
                end: 29.6,
            },
        ];
        let merged = merge_overlap_words(&existing, &incoming, 28.0, 30.0);
        assert_json_eq(
            &serde_json::to_value(merged).expect("serialize"),
            &output["merged"],
        );

        let different = merge_overlap_words(
            &[CaptionWord {
                text: "hello".to_owned(),
                start: 28.0,
                end: 28.4,
            }],
            &[CaptionWord {
                text: "yellow".to_owned(),
                start: 28.1,
                end: 28.5,
            }],
            28.0,
            30.0,
        );
        assert_json_eq(
            &serde_json::to_value(different).expect("serialize"),
            &output["different"],
        );

        let none = merge_overlap_words(
            &[],
            &[CaptionWord {
                text: "hello".to_owned(),
                start: 0.0,
                end: 0.4,
            }],
            0.0,
            2.0,
        );
        assert_json_eq(
            &serde_json::to_value(none).expect("serialize"),
            &output["none"],
        );
    }

    #[test]
    fn text_and_durations_match_the_fixture() {
        let fixture = fixture();
        let output = &case(&fixture, "text")["output"];
        let words = vec![
            CaptionWord {
                text: " Hello ".to_owned(),
                start: 0.0,
                end: 0.3,
            },
            CaptionWord {
                text: "world".to_owned(),
                start: 0.3,
                end: 0.6,
            },
        ];
        assert_eq!(
            words_to_text(&words),
            output["wordsToText"].as_str().expect("text")
        );
        let durations = output["durations"].as_array().expect("durations");
        approx(
            estimate_word_duration("a"),
            durations[0].as_f64().expect("d"),
        );
        approx(
            estimate_word_duration(&"a".repeat(100)),
            durations[1].as_f64().expect("d"),
        );
        approx(
            estimate_word_duration("hello world"),
            durations[2].as_f64().expect("d"),
        );
    }
}
