//! Idle speed-up: find stretches with no pointer/click/keyboard activity and no speech, then
//! compress them with eased ramps.
//!
//! The resulting [`SpeedMap`](crate::SpeedMap) is a pure, monotonic source-time ↔ output-time
//! mapping shared by preview, export and audio. Everything in this module is deterministic and
//! allocation-free on the query path.

use ezdit_core::{TelemetryEvent, TelemetryTrack};

use crate::{SpeechSpan, SpeedMap, SpeedSegment};

/// Tuning for [`plan_speed_segments`].
#[derive(Clone, Debug, PartialEq)]
pub struct SpeedupOptions {
    /// Speech ranges, already known (e.g. from Whisper or [`detect_speech_ranges`]).
    pub speech: Vec<SpeechSpan>,
    /// Explicit recording duration, seconds.
    pub end_time: Option<f64>,
    /// Activity events closer than this belong to the same burst (default `0.5` s).
    pub activity_gap: f64,
    /// Shortest idle gap worth speeding up, after padding.
    pub min_inactive: f64,
    /// Real-time padding kept at both ends of a speed segment.
    pub padding: f64,
    /// Real-time guard kept at the start and end of the recording.
    pub edge_guard: f64,
    /// Slowest compression factor.
    pub min_speed: f64,
    /// Fastest compression factor.
    pub max_speed: f64,
    /// Ramp length inside each speed segment, seconds.
    pub ramp: f64,
}

impl Default for SpeedupOptions {
    fn default() -> Self {
        Self {
            speech: Vec::new(),
            end_time: None,
            activity_gap: 0.5,
            min_inactive: 2.0,
            padding: 0.25,
            edge_guard: 0.4,
            min_speed: 4.0,
            max_speed: 8.0,
            ramp: 0.35,
        }
    }
}

/// Tuning for [`detect_speech_ranges`].
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct VadOptions {
    /// Analysis window, seconds.
    pub window: f64,
    /// RMS threshold for speech (linear, `0.02` ≈ −34 dBFS).
    pub threshold: f64,
    /// Shortest accepted speech run, seconds.
    pub min_speech: f64,
    /// Silence required to close a speech run, seconds.
    pub min_silence: f64,
    /// Speech runs closer than this are merged, seconds.
    pub merge_gap: f64,
    /// Padding added to each side, seconds.
    pub padding: f64,
}

impl Default for VadOptions {
    fn default() -> Self {
        Self {
            window: 0.03,
            threshold: 0.02,
            min_speech: 0.25,
            min_silence: 0.3,
            merge_gap: 0.3,
            padding: 0.05,
        }
    }
}

/// A simple `[start, end]` range in seconds.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct SpeechRange {
    /// Range start, seconds.
    pub start: f64,
    /// Range end, seconds.
    pub end: f64,
}

fn clamp(value: f64, min: f64, max: f64) -> f64 {
    if value < min {
        min
    } else if value > max {
        max
    } else {
        value
    }
}

fn smoothstep(t: f64) -> f64 {
    let x = clamp(t, 0.0, 1.0);
    x * x * (3.0 - 2.0 * x)
}

fn normalize_spans(spans: &[SpeechSpan]) -> Vec<SpeechRange> {
    let mut ranges = Vec::with_capacity(spans.len());
    for span in spans {
        let (start, end) = span.range();
        if !start.is_finite() || !end.is_finite() || end <= start {
            continue;
        }
        ranges.push(SpeechRange {
            start: start.max(0.0),
            end,
        });
    }
    ranges.sort_by(|a, b| a.start.total_cmp(&b.start));
    ranges
}

fn merge_ranges(ranges: &mut [SpeechRange], join_gap: f64) -> Vec<SpeechRange> {
    let mut merged: Vec<SpeechRange> = Vec::with_capacity(ranges.len());
    for range in ranges.iter() {
        if let Some(last) = merged.last_mut()
            && range.start - last.end <= join_gap
        {
            last.end = last.end.max(range.end);
            continue;
        }
        merged.push(*range);
    }
    merged
}

/// Simple RMS energy VAD with hysteresis. Deterministic and allocation-light.
#[must_use]
pub fn detect_speech_ranges(
    samples: &[f32],
    sample_rate: Option<f64>,
    options: &VadOptions,
) -> Vec<SpeechRange> {
    let rate = sample_rate.unwrap_or(48_000.0).max(1.0);
    if samples.is_empty() {
        return Vec::new();
    }
    let window = options.window.max(0.01);
    let threshold = options.threshold.max(1e-5);
    let low = threshold * 0.6;
    let min_speech = options.min_speech.max(0.0);
    let min_silence = options.min_silence.max(0.05);
    let merge_gap = options.merge_gap.max(0.0);
    let padding = options.padding.max(0.0);

    let window_samples = ((window * rate).round() as usize).max(1);
    let hop_samples = ((0.02 * rate).round() as usize).max(1);
    let hop = hop_samples as f64 / rate;
    let duration = samples.len() as f64 / rate;

    let mut ranges: Vec<SpeechRange> = Vec::new();
    let mut speaking = false;
    let mut start = 0.0_f64;
    let mut quiet_run = 0_usize;
    let mut quiet_start = 0.0_f64;

    let mut offset = 0_usize;
    while offset + window_samples <= samples.len() {
        let mut sum = 0.0_f64;
        for value in &samples[offset..offset + window_samples] {
            let value = f64::from(*value);
            sum += value * value;
        }
        let rms = (sum / window_samples as f64).sqrt();
        let t = offset as f64 / rate;

        if !speaking {
            if rms >= threshold {
                speaking = true;
                start = t;
                quiet_run = 0;
            }
            offset += hop_samples;
            continue;
        }

        if rms >= low {
            quiet_run = 0;
            offset += hop_samples;
            continue;
        }
        if quiet_run == 0 {
            quiet_start = t;
        }
        quiet_run += 1;
        if quiet_run as f64 * hop >= min_silence {
            let end = quiet_start;
            if end - start >= min_speech {
                ranges.push(SpeechRange { start, end });
            }
            speaking = false;
            quiet_run = 0;
        }
        offset += hop_samples;
    }

    if speaking {
        let end = duration;
        if end - start >= min_speech {
            ranges.push(SpeechRange { start, end });
        }
    }

    let mut padded: Vec<SpeechRange> = ranges
        .into_iter()
        .map(|range| SpeechRange {
            start: (range.start - padding).max(0.0),
            end: (range.end + padding).min(duration),
        })
        .collect();
    merge_ranges(&mut padded, merge_gap)
}

fn is_activity_event(event: &TelemetryEvent) -> bool {
    matches!(
        event,
        TelemetryEvent::Move { .. }
            | TelemetryEvent::Down { .. }
            | TelemetryEvent::Up { .. }
            | TelemetryEvent::Wheel { .. }
            | TelemetryEvent::Key { .. }
    )
}

fn collect_activity_times(track: &TelemetryTrack) -> Vec<f64> {
    let mut times: Vec<f64> = track
        .events
        .iter()
        .filter(|event| is_activity_event(event))
        .map(TelemetryEvent::time)
        .filter(|t| t.is_finite())
        .collect();
    times.sort_by(f64::total_cmp);
    times
}

fn activity_ranges(times: &[f64], join_gap: f64, duration: f64) -> Vec<SpeechRange> {
    let mut ranges = Vec::new();
    let mut start = -1.0_f64;
    let mut end = -1.0_f64;
    for &time in times {
        if time < 0.0 || time > duration {
            continue;
        }
        if start < 0.0 {
            start = time;
            end = time;
        } else if time - end <= join_gap {
            end = time;
        } else {
            ranges.push(SpeechRange { start, end });
            start = time;
            end = time;
        }
    }
    if start >= 0.0 {
        ranges.push(SpeechRange { start, end });
    }
    ranges
}

fn pick_speed(duration: f64, min_speed: f64, max_speed: f64) -> f64 {
    let low = min_speed.min(max_speed).max(1.0);
    let high = max_speed.max(low);
    if high <= low {
        return low;
    }
    let middle = high.min(6.0_f64.max(low));
    if duration >= 7.0 {
        high
    } else if duration >= 3.5 {
        middle
    } else {
        low
    }
}

/// Plans speed segments from a telemetry track and known speech ranges.
///
/// Activity is the union of pointer/click/key events and speech; the complement becomes
/// candidates, which are padded, filtered by `min_inactive` and given a speed based on length.
#[must_use]
pub fn plan_speed_segments(track: &TelemetryTrack, options: &SpeedupOptions) -> Vec<SpeedSegment> {
    let duration = crate::track_duration(track, options.end_time);
    if duration <= 0.0 {
        return Vec::new();
    }
    let activity_gap = options.activity_gap.max(0.0);
    let min_inactive = options.min_inactive.max(0.1);
    let padding = options.padding.max(0.0);
    let edge_guard = options.edge_guard.max(0.0);
    let min_speed = options.min_speed.max(1.0);
    let max_speed = options.max_speed.max(min_speed);
    let ramp = options.ramp.max(0.0);

    let times = collect_activity_times(track);
    let mut active = activity_ranges(&times, activity_gap, duration);
    active.extend(normalize_spans(&options.speech));
    active.sort_by(|a, b| a.start.total_cmp(&b.start));
    let active = merge_ranges(&mut active, 0.0);

    let limit_start = duration.min(edge_guard);
    let limit_end = (duration - edge_guard).max(limit_start);
    let mut gaps: Vec<SpeechRange> = Vec::new();
    let mut cursor = limit_start;
    for range in &active {
        if range.start > cursor {
            gaps.push(SpeechRange {
                start: cursor,
                end: range.start.min(limit_end),
            });
        }
        cursor = cursor.max(range.end);
        if cursor >= limit_end {
            break;
        }
    }
    if cursor < limit_end {
        gaps.push(SpeechRange {
            start: cursor,
            end: limit_end,
        });
    }

    let mut segments = Vec::new();
    for gap in gaps {
        let start = gap.start + padding;
        let end = gap.end - padding;
        if end - start < min_inactive {
            continue;
        }
        let length = end - start;
        let ramp_in = ramp.min(length * 0.25);
        let ramp_out = ramp.min(length * 0.25);
        segments.push(SpeedSegment {
            id: format!("speed-{}", segments.len()),
            start,
            end,
            speed: pick_speed(length, min_speed, max_speed),
            ramp_in,
            ramp_out,
        });
    }
    segments
}

// 8-point Gauss–Legendre nodes/weights on [-1, 1]. Integrating 1/speed is smooth, so eight
// points give far more accuracy than a linear ramp needs without any allocation per call.
const GAUSS_NODES: [f64; 8] = [
    -0.960_289_856_5,
    -0.796_666_477_4,
    -0.525_532_409_9,
    -0.183_434_642_5,
    0.183_434_642_5,
    0.525_532_409_9,
    0.796_666_477_4,
    0.960_289_856_5,
];
const GAUSS_WEIGHTS: [f64; 8] = [
    0.101_228_536,
    0.222_381_034_5,
    0.313_706_645_9,
    0.362_683_783_4,
    0.362_683_783_4,
    0.313_706_645_9,
    0.222_381_034_5,
    0.101_228_536,
];

fn speed_inside(segment: &SpeedSegment, t: f64) -> f64 {
    let length = segment.end - segment.start;
    if length <= 0.0 {
        return 1.0;
    }
    let local = t - segment.start;
    if segment.ramp_in > 0.0 && local < segment.ramp_in {
        return 1.0 + (segment.speed - 1.0) * smoothstep(local / segment.ramp_in);
    }
    if segment.ramp_out > 0.0 && local > length - segment.ramp_out {
        return 1.0 + (segment.speed - 1.0) * smoothstep((length - local) / segment.ramp_out);
    }
    segment.speed
}

fn integrate_inverse(segment: &SpeedSegment, from: f64, to: f64) -> f64 {
    if to <= from {
        return 0.0;
    }
    let half = (to - from) / 2.0;
    let middle = (from + to) / 2.0;
    let mut sum = 0.0;
    for (node, weight) in GAUSS_NODES.iter().zip(GAUSS_WEIGHTS.iter()) {
        sum += weight / speed_inside(segment, middle + half * node);
    }
    sum * half
}

fn output_length(segment: &SpeedSegment) -> f64 {
    integrate_inverse(segment, segment.start, segment.end)
}

fn partial_output(segment: &SpeedSegment, t: f64) -> f64 {
    let length = segment.end - segment.start;
    let speed = segment.speed.max(1.0);
    let local = clamp(t - segment.start, 0.0, length);
    let ramp_in = segment.ramp_in.min(length);
    let ramp_out = segment.ramp_out.min(length - ramp_in);
    let after_ramp_in = if ramp_in > 0.0 {
        integrate_inverse(segment, segment.start, segment.start + ramp_in)
    } else {
        0.0
    };
    if local <= ramp_in {
        return integrate_inverse(segment, segment.start, segment.start + local);
    }
    let flat_end = length - ramp_out;
    if local <= flat_end {
        return after_ramp_in + (local - ramp_in) / speed;
    }
    let after_flat = after_ramp_in + (flat_end - ramp_in).max(0.0) / speed;
    after_flat + integrate_inverse(segment, segment.start + flat_end, segment.start + local)
}

fn sanitize_segments(segments: &[SpeedSegment], total_duration: f64) -> Vec<SpeedSegment> {
    let mut sorted: Vec<&SpeedSegment> = segments.iter().collect();
    sorted.sort_by(|a, b| a.start.total_cmp(&b.start));
    let mut clean = Vec::with_capacity(sorted.len());
    let mut previous_end = 0.0_f64;
    for segment in sorted {
        if !segment.start.is_finite() || !segment.end.is_finite() {
            continue;
        }
        let start = clamp(segment.start.max(previous_end), 0.0, total_duration);
        let end = clamp(segment.end, 0.0, total_duration);
        if end - start <= 0.01 {
            continue;
        }
        let length = end - start;
        let mut ramp_in = if segment.ramp_in.is_finite() {
            segment.ramp_in.max(0.0)
        } else {
            0.0
        };
        let mut ramp_out = if segment.ramp_out.is_finite() {
            segment.ramp_out.max(0.0)
        } else {
            0.0
        };
        if ramp_in + ramp_out > length {
            let factor = length / (ramp_in + ramp_out);
            ramp_in *= factor;
            ramp_out *= factor;
        }
        clean.push(SpeedSegment {
            id: if segment.id.is_empty() {
                format!("speed-{}", clean.len())
            } else {
                segment.id.clone()
            },
            start,
            end,
            speed: if segment.speed.is_finite() {
                segment.speed.max(1.0)
            } else {
                1.0
            },
            ramp_in,
            ramp_out,
        });
        previous_end = end;
    }
    clean
}

/// Builds the pure time map. Segments are sanitized, overlap is clipped, ramps are fitted inside
/// each segment and every query is answered without allocating.
#[must_use]
pub fn create_speed_map(segments: &[SpeedSegment], total_duration: f64) -> SpeedMap {
    let total = if total_duration.is_finite() {
        total_duration.max(0.0)
    } else {
        0.0
    };
    let clean = sanitize_segments(segments, total);
    let mut output_cursor = 0.0_f64;
    let mut source_cursor = 0.0_f64;
    for segment in &clean {
        output_cursor += (segment.start - source_cursor).max(0.0);
        output_cursor += output_length(segment);
        source_cursor = segment.end;
    }
    let output_duration = output_cursor + (total - source_cursor);
    SpeedMap {
        segments: clean,
        total_duration: total,
        output_duration: output_duration.max(0.0),
    }
}

/// Convenience: plans idle speed-up from known speech spans and a duration.
#[must_use]
pub fn plan_speed_map(spans: &[SpeechSpan], duration: f64) -> SpeedMap {
    let options = SpeedupOptions {
        speech: spans.to_vec(),
        end_time: Some(duration),
        ..SpeedupOptions::default()
    };
    let track = TelemetryTrack::new(ezdit_core::TelemetrySource::Companion, 1920, 1080);
    let segments = plan_speed_segments(&track, &options);
    create_speed_map(&segments, duration.max(0.0))
}

impl crate::SpeedMap {
    /// Playback rate at a source time.
    #[must_use]
    pub fn speed_at(&self, time: f64) -> f64 {
        let total = self.total_duration;
        if time.is_nan() || time < 0.0 || time > total {
            return 1.0;
        }
        for segment in &self.segments {
            if time < segment.start {
                return 1.0;
            }
            if time <= segment.end {
                return speed_inside(segment, time);
            }
        }
        1.0
    }

    /// Maps source seconds to output seconds.
    #[must_use]
    pub fn source_to_output(&self, time: f64) -> f64 {
        if time.is_nan() || time <= 0.0 {
            return 0.0;
        }
        let mut output_cursor = 0.0_f64;
        let mut source_cursor = 0.0_f64;
        for segment in &self.segments {
            if time < segment.start {
                return output_cursor + (time - source_cursor);
            }
            output_cursor += (segment.start - source_cursor).max(0.0);
            if time <= segment.end {
                return output_cursor + partial_output(segment, time);
            }
            output_cursor += output_length(segment);
            source_cursor = segment.end;
        }
        output_cursor + (time - source_cursor).max(0.0)
    }

    /// Maps output seconds back to source seconds.
    #[must_use]
    pub fn output_to_source(&self, time: f64) -> f64 {
        if time.is_nan() || time <= 0.0 {
            return 0.0;
        }
        let total = self.total_duration;
        if time >= self.output_duration {
            return total;
        }
        let mut low = 0.0_f64;
        let mut high = total;
        for _ in 0..48 {
            let middle = (low + high) / 2.0;
            if self.source_to_output(middle) < time {
                low = middle;
            } else {
                high = middle;
            }
        }
        (low + high) / 2.0
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use ezdit_core::{KeyModifiers, MouseButton, TelemetrySource};
    use serde_json::{Value, json};
    use std::fs;

    fn fixtures() -> Vec<Value> {
        let path = format!(
            "{}/../../fixtures/golden/autoedit-idleSpeedup.json",
            env!("CARGO_MANIFEST_DIR")
        );
        let text = fs::read_to_string(path).expect("fixture is readable");
        serde_json::from_str(&text).expect("fixture parses")
    }

    fn assert_close(actual: f64, expected: f64, path: &str) {
        assert!(
            (actual - expected).abs() <= 1e-6,
            "number changed at `{path}`: {actual} != {expected}"
        );
    }

    fn assert_json_close(actual: &Value, expected: &Value, path: &str) {
        match (actual, expected) {
            (Value::Number(left), Value::Number(right)) => {
                let (Some(left), Some(right)) = (left.as_f64(), right.as_f64()) else {
                    assert_eq!(actual, expected, "number changed at `{path}`");
                    return;
                };
                assert_close(left, right, path);
            }
            (Value::Array(left), Value::Array(right)) => {
                assert_eq!(left.len(), right.len(), "array length changed at `{path}`");
                for (index, (left, right)) in left.iter().zip(right).enumerate() {
                    assert_json_close(left, right, &format!("{path}[{index}]"));
                }
            }
            (Value::Object(left), Value::Object(right)) => {
                let mut keys: Vec<&String> = left.keys().chain(right.keys()).collect();
                keys.sort();
                keys.dedup();
                for key in keys {
                    let left = left.get(key).unwrap_or(&Value::Null);
                    let right = right.get(key).unwrap_or(&Value::Null);
                    assert_json_close(left, right, &format!("{path}.{key}"));
                }
            }
            _ => assert_eq!(actual, expected, "value changed at `{path}`"),
        }
    }

    fn json_of<T: serde::Serialize>(value: &T) -> Value {
        serde_json::to_value(value).expect("serialises")
    }

    fn sweep(from_x: f64, to_x: f64, from: f64, to: f64, count: u32) -> Vec<TelemetryEvent> {
        (0..=count)
            .map(|index| {
                let progress = f64::from(index) / f64::from(count);
                TelemetryEvent::Move {
                    t: from + (to - from) * progress,
                    x: from_x + (to_x - from_x) * progress,
                    y: 0.5,
                }
            })
            .collect()
    }

    fn track(events: Vec<TelemetryEvent>) -> TelemetryTrack {
        let mut events = events;
        events.sort_by(|a, b| a.time().total_cmp(&b.time()));
        TelemetryTrack {
            version: 1,
            source: TelemetrySource::Companion,
            width: 1920,
            height: 1080,
            events,
            hud_rects: None,
        }
    }

    fn audio_of(bursts: &[(f64, f64)], duration: f64) -> Vec<f32> {
        let sample_rate = 1000.0_f64;
        let mut samples = vec![0.0_f32; (duration * sample_rate).round() as usize];
        for &(start, end) in bursts {
            let from = (start * sample_rate).round() as usize;
            let to = ((end * sample_rate).round() as usize).min(samples.len());
            for sample in &mut samples[from..to] {
                *sample = 0.5;
            }
        }
        samples
    }

    #[test]
    fn golden_speech_detection() {
        let cases = fixtures();
        let case = cases
            .iter()
            .find(|case| case["name"] == "detectSpeechRanges")
            .expect("detectSpeechRanges case");
        let expected = &case["output"];

        let burst = detect_speech_ranges(
            &audio_of(&[(1.0, 1.5)], 3.0),
            Some(1000.0),
            &VadOptions {
                min_speech: 0.2,
                min_silence: 0.2,
                ..VadOptions::default()
            },
        );
        let silence =
            detect_speech_ranges(&vec![0.0_f32; 3000], Some(1000.0), &VadOptions::default());
        let merged = detect_speech_ranges(
            &audio_of(&[(1.0, 1.3), (1.5, 1.8)], 3.0),
            Some(1000.0),
            &VadOptions {
                min_speech: 0.2,
                min_silence: 0.15,
                merge_gap: 0.3,
                ..VadOptions::default()
            },
        );

        let ranges_json = |ranges: &[SpeechRange]| -> Value {
            json!(
                ranges
                    .iter()
                    .map(|range| json!({ "start": range.start, "end": range.end }))
                    .collect::<Vec<_>>()
            )
        };
        assert_json_close(&ranges_json(&burst), &expected["burst"], "burst");
        assert_json_close(&ranges_json(&silence), &expected["silence"], "silence");
        assert_json_close(&ranges_json(&merged), &expected["merged"], "merged");
    }

    #[test]
    fn golden_segments_and_map() {
        let cases = fixtures();
        let case = cases
            .iter()
            .find(|case| case["name"] == "segments")
            .expect("segments case");
        let expected = &case["output"];

        let sweep_track = track(sweep(0.1, 0.9, 0.0, 3.0, 60));
        let options = SpeedupOptions {
            end_time: Some(10.0),
            ..SpeedupOptions::default()
        };
        let segments = plan_speed_segments(&sweep_track, &options);
        let map = create_speed_map(&segments, 10.0);
        assert_json_close(&json_of(&segments), &expected["segments"], "segments");
        assert_json_close(&json_of(&map), &expected["map"], "map");

        let mut idle_events = sweep(0.3, 0.3, 0.0, 1.0, 60);
        idle_events.extend(sweep(0.5, 0.5, 6.0, 7.0, 60));
        idle_events.push(TelemetryEvent::Key {
            t: 6.2,
            key: "a".to_owned(),
            code: "KeyA".to_owned(),
            modifiers: KeyModifiers::default(),
            down: true,
        });
        let idle_map = {
            let idle_track = track(idle_events);
            let idle_segments = plan_speed_segments(&idle_track, &options);
            create_speed_map(&idle_segments, 10.0)
        };
        assert_json_close(&json_of(&idle_map), &expected["idle"], "idle");
    }

    #[test]
    fn output_to_source_inverts_source_to_output() {
        let map = create_speed_map(
            &[SpeedSegment {
                id: "speed-0".to_owned(),
                start: 1.0,
                end: 5.0,
                speed: 4.0,
                ramp_in: 0.35,
                ramp_out: 0.35,
            }],
            6.0,
        );
        for step in 0..=20 {
            let source = f64::from(step) * 0.3;
            let output = map.source_to_output(source);
            let round_trip = map.output_to_source(output);
            assert!(
                (round_trip - source).abs() <= 1e-6,
                "round trip drift at {source}: {round_trip}"
            );
        }
        assert_close(map.speed_at(3.0), 4.0, "speed_at");
        assert_close(map.speed_at(0.0), 1.0, "speed_at start");
    }

    #[test]
    fn speed_map_is_monotonic() {
        let map = create_speed_map(
            &[
                SpeedSegment {
                    id: "a".to_owned(),
                    start: 1.0,
                    end: 4.0,
                    speed: 6.0,
                    ramp_in: 0.3,
                    ramp_out: 0.3,
                },
                SpeedSegment {
                    id: "b".to_owned(),
                    start: 2.0,
                    end: 8.0,
                    speed: 3.0,
                    ramp_in: 0.2,
                    ramp_out: 0.2,
                },
            ],
            8.0,
        );
        assert_eq!(map.segments.len(), 2, "overlapping segment is clipped");
        let mut previous = 0.0_f64;
        for step in 0..=80 {
            let output = map.source_to_output(f64::from(step) * 0.1);
            assert!(output >= previous - 1e-9, "not monotonic at {step}");
            previous = output;
        }
        let _ = MouseButton::Left;
    }
}
