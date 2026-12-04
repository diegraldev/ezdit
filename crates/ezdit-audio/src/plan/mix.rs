//! Encoder chunk planning, linear resampling and per-window mixing.
//!
//! Ported from `src/engine/audio/mix.ts`. The mixdown streams one bounded output window at a time
//! so a long narration never materializes as a single buffer.

use super::envelope::{AudioPlacement, clip_gain_at};
use super::{is_at_least, is_greater};
use serde::Serialize;

/// Decoded PCM window. `start` is the exact source time of frame 0.
#[allow(missing_docs)]
#[derive(Clone, Debug, PartialEq)]
pub struct PcmWindow {
    /// Planar samples, one vector per channel.
    pub channels: Vec<Vec<f32>>,
    /// Source sample rate in Hz.
    pub sample_rate: f64,
    /// Source time of frame 0.
    pub start: f64,
}

/// One bounded slice of the mixdown that can be handed to the encoder.
#[allow(missing_docs)]
#[derive(Clone, Copy, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AudioWindow {
    pub index: u32,
    pub start_frame: u64,
    /// Exclusive end frame.
    pub end_frame: u64,
    pub frames: u64,
    /// Output timestamp in seconds, relative to the export range.
    pub timestamp: f64,
    pub duration: f64,
}

/// Splits a total frame count into encoder-friendly chunks.
#[must_use]
pub fn plan_audio_windows(
    total_frames: f64,
    sample_rate: f64,
    chunk_frames: f64,
) -> Vec<AudioWindow> {
    let frames = if total_frames.is_finite() {
        total_frames.max(0.0).floor() as u64
    } else {
        0
    };
    let size = if chunk_frames.is_finite() && chunk_frames > 0.0 {
        (chunk_frames.floor() as u64).max(1)
    } else {
        1
    };
    let rate = if sample_rate.is_finite() && sample_rate > 0.0 {
        sample_rate
    } else {
        48_000.0
    };

    let mut windows = Vec::new();
    let mut index = 0_u32;
    let mut start_frame = 0_u64;
    while start_frame < frames {
        let end_frame = frames.min(start_frame.saturating_add(size));
        let count = end_frame - start_frame;
        windows.push(AudioWindow {
            index,
            start_frame,
            end_frame,
            frames: count,
            timestamp: start_frame as f64 / rate,
            duration: count as f64 / rate,
        });
        index = index.saturating_add(1);
        start_frame = end_frame;
    }
    windows
}

/// Options for mixing one placement into one output window.
#[allow(missing_docs)]
#[derive(Clone, Debug)]
pub struct MixWindowOptions<'a> {
    /// First output frame represented by `out[0]`.
    pub out_start_frame: f64,
    /// Output sample rate in Hz.
    pub sample_rate: f64,
    /// Timeline time that maps to output frame 0 (the export range start).
    pub timeline_start: f64,
    pub placement: &'a AudioPlacement,
    pub source: &'a PcmWindow,
    /// Applied on top of the placement volume (project master). Defaults to 1.
    pub master_gain: Option<f64>,
}

/// Adds one placement into a planar output window, resampling linearly when the decoded rate
/// differs from the encoder rate.
///
/// The destination is expected to be zeroed by the caller, and only the frames covered by the
/// placement are touched, so a mixdown can accumulate several placements with no scratch buffer
/// and no per-window allocation beyond the output itself.
pub fn mix_audio_window(out: &mut [Vec<f32>], options: &MixWindowOptions<'_>) {
    let Some(out_frames) = out.first().map(Vec::len) else {
        return;
    };
    if out_frames == 0 {
        return;
    }
    let Some(source_frames) = options.source.channels.first().map(Vec::len) else {
        return;
    };
    let source_rate = options.source.sample_rate;
    if source_frames == 0 || !is_greater(source_rate, 0.0) || !is_greater(options.sample_rate, 0.0)
    {
        return;
    }

    let master = options.master_gain.unwrap_or(1.0);
    if !is_greater(master, 0.0) {
        return;
    }

    let placement = options.placement;
    let dest_channels = out.len();
    let destination_start = options.out_start_frame.max(0.0).floor();
    let timeline_start = options.timeline_start;

    for frame in 0..out_frames {
        let output_frame = destination_start + frame as f64;
        let t = timeline_start + output_frame / options.sample_rate;
        if t < placement.start || t >= placement.end {
            continue;
        }
        let gain = clip_gain_at(placement, t) * master;
        if !is_greater(gain, 0.0) {
            continue;
        }

        let source_time = placement.source_in + (t - placement.start);
        let position = (source_time - options.source.start) * source_rate;
        if !is_at_least(position, 0.0) || position >= source_frames as f64 {
            continue;
        }

        let index0 = position.floor() as usize;
        let index1 = (index0 + 1).min(source_frames - 1);
        let fraction = position - index0 as f64;
        let has_next = index1 != index0;

        for channel in 0..dest_channels {
            let source_channel =
                &options.source.channels[channel.min(options.source.channels.len() - 1)];
            let Some(a) = source_channel.get(index0).copied() else {
                continue;
            };
            let b = if has_next {
                source_channel.get(index1).copied().unwrap_or(a)
            } else {
                a
            };
            if let Some(destination) = out.get_mut(channel).and_then(|row| row.get_mut(frame)) {
                *destination += (a + (b - a) * fraction as f32) * gain as f32;
            }
        }
    }
}

/// Number of output frames for a time range.
///
/// Ceil keeps the tail sample of a 0.73 s range rather than dropping it to the previous frame
/// boundary.
#[must_use]
pub fn audio_frame_count(duration: f64, sample_rate: f64) -> u64 {
    if !is_greater(duration, 0.0) || !is_greater(sample_rate, 0.0) {
        return 0;
    }
    ((duration * sample_rate - 1e-9).ceil() as u64).max(1)
}

/// Frames a decoder must return for a source window, aligned to its own rate.
#[must_use]
pub fn source_window_frames(start: f64, end: f64, sample_rate: f64) -> u64 {
    if !is_greater(end, start) || !is_greater(sample_rate, 0.0) {
        return 0;
    }
    let first = (start * sample_rate).floor();
    let last = (end * sample_rate).ceil();
    if !first.is_finite() || !last.is_finite() {
        return 0;
    }
    (last - first).max(0.0) as u64
}

/// Clamps a chunk size to something an encoder can consume without huge spikes.
#[must_use]
pub fn normalize_chunk_frames(frames: f64, sample_rate: f64) -> u64 {
    let fallback = (sample_rate * 0.5).round();
    if !frames.is_finite() || frames <= 0.0 {
        if !fallback.is_finite() {
            return 128;
        }
        return (fallback as u64).max(128);
    }
    (frames.floor() as u64).max(128)
}
