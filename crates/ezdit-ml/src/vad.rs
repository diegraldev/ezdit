//! Speech-activity detection without a neural network: an adaptive RMS
//! threshold derived from the recording's own noise floor plus a zero-crossing
//! check for hiss.

use crate::{SpeechRange, VadOptions};

#[derive(Clone, Copy, Debug)]
struct FrameStats {
    time: f64,
    rms: f64,
    zcr: f64,
}

struct FramePlan {
    frames: Vec<FrameStats>,
    hop_seconds: f64,
}

fn frame_stats(samples: &[f32], sample_rate: u32, frame_ms: f64, hop_ms: f64) -> FramePlan {
    let rate = f64::from(sample_rate);
    let frame_length = ((frame_ms / 1000.0) * rate).round().max(1.0) as usize;
    let hop_length = ((hop_ms / 1000.0) * rate).round().max(1.0) as usize;
    let mut frames = Vec::new();
    let mut offset = 0;

    while offset < samples.len() {
        let end = samples.len().min(offset + frame_length);
        if end <= offset {
            break;
        }
        let mut energy = 0.0;
        let mut crossings = 0_usize;
        let mut previous = samples[offset];
        for (index, sample) in samples[offset..end].iter().enumerate() {
            energy += f64::from(*sample) * f64::from(*sample);
            if index > 0 && (*sample >= 0.0) != (previous >= 0.0) {
                crossings += 1;
            }
            previous = *sample;
        }
        let length = end - offset;
        frames.push(FrameStats {
            time: offset as f64 / rate,
            rms: (energy / length as f64).sqrt(),
            zcr: if length > 1 {
                crossings as f64 / (length - 1) as f64
            } else {
                0.0
            },
        });
        offset += hop_length;
    }

    FramePlan {
        frames,
        hop_seconds: hop_length as f64 / rate,
    }
}

fn percentile(values: &[f64], fraction: f64) -> f64 {
    if values.is_empty() {
        return 0.0;
    }
    let mut sorted = values.to_vec();
    sorted.sort_by(f64::total_cmp);
    let index = ((fraction * sorted.len() as f64).floor() as usize).min(sorted.len() - 1);
    sorted[index]
}

fn round_ms(value: f64) -> f64 {
    (value * 1000.0).round() / 1000.0
}

fn merge_ranges(ranges: &[SpeechRange], min_gap_seconds: f64) -> Vec<SpeechRange> {
    let mut merged: Vec<SpeechRange> = Vec::new();
    for range in ranges.iter().copied() {
        if let Some(previous) = merged.last_mut()
            && range.start - previous.end <= min_gap_seconds
        {
            previous.end = previous.end.max(range.end);
            continue;
        }
        merged.push(range);
    }
    merged
}

struct VadConfig {
    frame_ms: f64,
    hop_ms: f64,
    absolute_floor: f64,
    threshold_factor: f64,
    hangover_ms: f64,
    min_speech_ms: f64,
    min_gap_ms: f64,
    padding_ms: f64,
    max_zcr: f64,
}

impl VadConfig {
    fn from_options(options: &VadOptions) -> Self {
        Self {
            frame_ms: options.frame_ms.unwrap_or(20.0),
            hop_ms: options.hop_ms.unwrap_or(10.0),
            absolute_floor: options.absolute_floor.unwrap_or(0.004),
            threshold_factor: options.threshold_factor.unwrap_or(3.0),
            hangover_ms: options.hangover_ms.unwrap_or(220.0),
            min_speech_ms: options.min_speech_ms.unwrap_or(200.0),
            min_gap_ms: options.min_gap_ms.unwrap_or(300.0),
            padding_ms: options.padding_ms.unwrap_or(80.0),
            max_zcr: options.max_zcr.unwrap_or(0.45),
        }
    }
}

/// Detects speech ranges with energy + zero-crossing heuristics.
///
/// Deterministic, synchronous and fast enough to run on a 30-minute mixdown.
#[must_use]
pub fn detect_speech(samples: &[f32], sample_rate: u32, options: &VadOptions) -> Vec<SpeechRange> {
    if samples.is_empty() || sample_rate == 0 {
        return Vec::new();
    }
    let config = VadConfig::from_options(options);
    let plan = frame_stats(samples, sample_rate, config.frame_ms, config.hop_ms);
    if plan.frames.is_empty() {
        return Vec::new();
    }

    let rms_values: Vec<f64> = plan.frames.iter().map(|frame| frame.rms).collect();
    let noise_floor = 1e-5_f64.max(percentile(&rms_values, 0.1));
    let loud_level = percentile(&rms_values, 0.9);
    // A clip with no silence at all (e.g. a sustained take) has a noise floor
    // that looks loud. Fall back to a level relative to its own loud frames.
    let has_silence = loud_level > 0.0 && noise_floor < loud_level * 0.25;
    let enter_threshold = if has_silence {
        (noise_floor * config.threshold_factor)
            .max(config.absolute_floor)
            .min(loud_level * 0.6)
    } else {
        (loud_level * 0.15).max(config.absolute_floor)
    };
    let exit_threshold = (config.absolute_floor * 0.6).max(enter_threshold * 0.55);
    let hangover_frames = ((config.hangover_ms / config.hop_ms).round() as usize).max(1);

    let mut raw: Vec<SpeechRange> = Vec::new();
    let mut in_speech = false;
    let mut start = 0.0;
    let mut silence_frames = 0_usize;

    for frame in &plan.frames {
        let voiced = frame.zcr <= config.max_zcr;
        let threshold = if in_speech {
            exit_threshold
        } else {
            enter_threshold
        };
        let loud = frame.rms >= threshold;
        let active = loud && (voiced || frame.rms >= enter_threshold * 2.5);

        if active {
            silence_frames = 0;
            if !in_speech {
                in_speech = true;
                start = frame.time;
            }
        } else if in_speech {
            silence_frames += 1;
            if silence_frames >= hangover_frames {
                let end = frame.time - (silence_frames - 1) as f64 * plan.hop_seconds;
                if end > start {
                    raw.push(SpeechRange { start, end });
                }
                in_speech = false;
            }
        }
    }

    if in_speech && let Some(last) = plan.frames.last() {
        raw.push(SpeechRange {
            start,
            end: last.time + plan.hop_seconds,
        });
    }

    let min_speech = config.min_speech_ms / 1000.0;
    let min_gap = config.min_gap_ms / 1000.0;
    let padding = config.padding_ms / 1000.0;
    let duration = samples.len() as f64 / f64::from(sample_rate);

    let mut padded: Vec<SpeechRange> = raw
        .into_iter()
        .filter(|range| range.end - range.start >= min_speech)
        .map(|range| SpeechRange {
            start: (range.start - padding).max(0.0),
            end: (range.end + padding).min(duration),
        })
        .collect();
    padded.sort_by(|left, right| left.start.total_cmp(&right.start));

    merge_ranges(&padded, min_gap)
        .into_iter()
        .map(|range| SpeechRange {
            start: round_ms(range.start),
            end: round_ms(range.end),
        })
        .collect()
}

/// Backwards-compatible alias for [`detect_speech`].
#[must_use]
pub fn vad_segments(samples: &[f32], sample_rate: u32, options: &VadOptions) -> Vec<SpeechRange> {
    detect_speech(samples, sample_rate, options)
}

/// Complement of speech, filtered to real idle stretches. Auto-edit uses these
/// ranges to compress dead air without cutting into breathing room.
#[must_use]
pub fn detect_idle(
    samples: &[f32],
    sample_rate: u32,
    options: &VadOptions,
    min_idle_ms: Option<f64>,
) -> Vec<SpeechRange> {
    if samples.is_empty() || sample_rate == 0 {
        return Vec::new();
    }
    let duration = samples.len() as f64 / f64::from(sample_rate);
    let min_idle = min_idle_ms.unwrap_or(500.0) / 1000.0;
    let speech = detect_speech(samples, sample_rate, options);
    let mut idle = Vec::new();
    let mut cursor = 0.0;

    for range in speech {
        if range.start - cursor >= min_idle {
            idle.push(SpeechRange {
                start: round_ms(cursor),
                end: round_ms(range.start),
            });
        }
        cursor = cursor.max(range.end);
    }
    if duration - cursor >= min_idle {
        idle.push(SpeechRange {
            start: round_ms(cursor),
            end: round_ms(duration),
        });
    }
    idle
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used, clippy::expect_used)]

    use super::*;
    use serde_json::Value;

    const SR: u32 = 16_000;

    fn fixture() -> Value {
        let path = format!(
            "{}/../../fixtures/golden/ml-vad.json",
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

    fn tone(seconds: f64, amplitude: f32, frequency: f32, sample_rate: u32) -> Vec<f32> {
        let length = (seconds * f64::from(sample_rate)).round() as usize;
        (0..length)
            .map(|index| {
                (std::f32::consts::TAU * frequency * index as f32 / sample_rate as f32).sin()
                    * amplitude
            })
            .collect()
    }

    fn silence(seconds: f64, sample_rate: u32) -> Vec<f32> {
        vec![0.0; (seconds * f64::from(sample_rate)).round() as usize]
    }

    fn noise(seconds: f64, amplitude: f32, sample_rate: u32) -> Vec<f32> {
        let length = (seconds * f64::from(sample_rate)).round() as usize;
        let mut seed: i64 = 123_456_789;
        let mut data = Vec::with_capacity(length);
        for _ in 0..length {
            seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648;
            data.push(((seed as f64 / 2_147_483_648.0) * 2.0 - 1.0) as f32 * amplitude);
        }
        data
    }

    fn concat(parts: &[Vec<f32>]) -> Vec<f32> {
        parts.iter().flatten().copied().collect()
    }

    fn ranges(value: &Value) -> Vec<SpeechRange> {
        value
            .as_array()
            .expect("ranges")
            .iter()
            .map(|pair| SpeechRange {
                start: pair[0].as_f64().expect("start"),
                end: pair[1].as_f64().expect("end"),
            })
            .collect()
    }

    #[test]
    fn speech_detection_matches_the_fixture() {
        let fixture = fixture();
        let output = &case(&fixture, "detectSpeech")["output"];
        let default = VadOptions::default();

        let phrases = concat(&[
            silence(0.3, SR),
            tone(0.5, 0.3, 220.0, SR),
            silence(0.6, SR),
            tone(0.4, 0.3, 220.0, SR),
            silence(0.3, SR),
        ]);
        let other_rate = concat(&[
            silence(0.2, 48_000),
            tone(0.5, 0.3, 180.0, 48_000),
            silence(0.2, 48_000),
        ]);
        let cases = [
            ("silence", detect_speech(&silence(2.0, SR), SR, &default)),
            ("noise", detect_speech(&noise(2.0, 0.001, SR), SR, &default)),
            ("phrases", detect_speech(&phrases, SR, &default)),
            (
                "blip",
                detect_speech(
                    &concat(&[
                        silence(0.2, SR),
                        tone(0.05, 0.3, 220.0, SR),
                        silence(0.5, SR),
                    ]),
                    SR,
                    &default,
                ),
            ),
            (
                "merged",
                detect_speech(
                    &concat(&[
                        silence(0.2, SR),
                        tone(0.4, 0.3, 220.0, SR),
                        silence(0.25, SR),
                        tone(0.4, 0.3, 220.0, SR),
                        silence(0.2, SR),
                    ]),
                    SR,
                    &default,
                ),
            ),
            ("otherRate", detect_speech(&other_rate, 48_000, &default)),
        ];
        for (name, actual) in cases {
            assert_eq!(actual, ranges(&output[name]), "case {name}");
        }
        assert!(detect_speech(&[], SR, &default).is_empty());
    }

    #[test]
    fn idle_detection_matches_the_fixture() {
        let fixture = fixture();
        let output = &case(&fixture, "detectIdle")["output"];
        let audio = concat(&[
            silence(0.4, SR),
            tone(0.4, 0.3, 220.0, SR),
            silence(0.8, SR),
            tone(0.4, 0.3, 220.0, SR),
            silence(0.4, SR),
        ]);
        assert_eq!(
            detect_idle(&audio, SR, &VadOptions::default(), Some(200.0)),
            ranges(&output["idle"])
        );
    }
}
