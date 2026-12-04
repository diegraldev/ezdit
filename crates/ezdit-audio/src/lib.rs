//! Envelope and schedule planning, cpal playback and offline mixdown.
//!
//! The pure planning half ([`plan`]) computes clip placement, fades, crossfades and playback
//! windows. The realtime half feeds a cpal stream from a lock-free ring buffer and never
//! allocates in the audio callback.

#![forbid(unsafe_code)]

pub mod plan;

use ezdit_core::AssetId;
use ezdit_model::Project;
use thiserror::Error;

pub use ezdit_media::AudioBuffer;

/// Audio engine errors.
#[derive(Debug, Error)]
pub enum AudioError {
    /// No output device is available.
    #[error("No audio output device is available; connect speakers or headphones.")]
    NoOutputDevice,

    /// The output stream could not start.
    #[error("Could not start audio playback: {message}")]
    Start {
        /// Underlying reason.
        message: String,
    },

    /// A decode failed.
    #[error("Could not decode audio: {message}")]
    Decode {
        /// Underlying reason.
        message: String,
    },
}

/// The audio ← media seam: decoded interleaved f32 for a clip range.
pub trait AudioSource: Send + Sync {
    /// Decodes `[start, end)` source seconds.
    fn decode(&self, asset: &AssetId, start: f64, end: f64) -> Result<AudioBuffer, AudioError>;
}

/// One gain point on the automation curve.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct EnvelopePoint {
    /// Seconds on the timeline.
    pub time: f64,
    /// Linear gain.
    pub gain: f64,
}

/// Evaluates a piecewise-linear gain envelope at a time.
#[must_use]
pub fn envelope_at(points: &[EnvelopePoint], time: f64) -> f64 {
    let Some(first) = points.first() else {
        return 1.0;
    };
    if time <= first.time {
        return first.gain;
    }
    let Some(last) = points.last() else {
        return 1.0;
    };
    if time >= last.time {
        return last.gain;
    }
    for pair in points.windows(2) {
        let (left, right) = (pair[0], pair[1]);
        if time >= left.time && time <= right.time {
            let span = right.time - left.time;
            if span.abs() < f64::EPSILON {
                return right.gain;
            }
            let t = (time - left.time) / span;
            return left.gain + (right.gain - left.gain) * t;
        }
    }
    last.gain
}

/// One decoded clip as the mixer sees it.
#[allow(missing_docs)]
#[derive(Clone, Debug, PartialEq)]
pub struct AudioSegment {
    pub asset_id: AssetId,
    pub timeline_start: f64,
    pub timeline_end: f64,
    pub source_start: f64,
    pub source_end: f64,
    pub gain: f64,
    pub fade_in: f64,
    pub fade_out: f64,
    pub muted: bool,
}

/// The set of segments audible inside a playback window.
#[allow(missing_docs)]
#[derive(Clone, Debug, Default, PartialEq)]
pub struct PlaybackWindow {
    pub start: f64,
    pub end: f64,
    pub segments: Vec<AudioSegment>,
    pub master_gain: f64,
}

/// Plans the audible segments for a timeline window.
#[must_use]
pub fn plan_window(project: &Project, start: f64, end: f64) -> PlaybackWindow {
    let placements = plan::collect_audio_placements(project, Some(plan::AudioRange { start, end }));
    let segments = placements
        .iter()
        .filter_map(|placement| {
            let (source_start, source_end) = plan::placement_source_range(placement, start, end)?;
            Some(AudioSegment {
                asset_id: placement.asset_id.clone(),
                timeline_start: placement.start.max(start),
                timeline_end: placement.end.min(end),
                source_start,
                source_end,
                gain: placement.volume,
                fade_in: placement.fade_in,
                fade_out: placement.fade_out,
                muted: placement.muted,
            })
        })
        .collect();
    PlaybackWindow {
        start,
        end,
        segments,
        master_gain: 1.0,
    }
}

/// Plans the whole timeline for offline export mixdown.
#[must_use]
pub fn plan_mixdown(project: &Project) -> PlaybackWindow {
    plan_window(project, 0.0, project.duration())
}

/// Returns the crossfade overlap between two adjacent clips, or `0`.
#[must_use]
pub fn crossfade_seconds(left: &ezdit_model::Clip, right: &ezdit_model::Clip) -> f64 {
    match right.crossfade {
        Some(value) if value > 0.0 => value.min(left.duration).min(right.duration),
        _ => 0.0,
    }
}

/// The realtime audio engine (cpal output, realtime mixer, audio clock).
pub struct AudioEngine {
    sample_rate: u32,
    channels: u16,
}

impl AudioEngine {
    /// Creates an engine. The output stream opens lazily on the first [`AudioEngine::play`].
    #[must_use]
    pub fn new(sample_rate: u32, channels: u16) -> Self {
        Self {
            sample_rate,
            channels,
        }
    }

    /// Returns `(sample_rate, channels)`.
    #[must_use]
    pub fn format(&self) -> (u32, u16) {
        (self.sample_rate, self.channels)
    }

    /// Starts or resumes the output stream with a prepared window.
    pub fn play(&mut self, window: &PlaybackWindow) -> Result<(), AudioError> {
        let _ = window;
        unimplemented!("T2.3 implements cpal playback")
    }

    /// Pauses output.
    pub fn pause(&mut self) {
        unimplemented!("T2.3 implements cpal playback")
    }

    /// Seeks the mixer to a timeline time.
    pub fn seek(&mut self, time: f64) {
        let _ = time;
        unimplemented!("T2.3 implements cpal playback")
    }

    /// Renders the whole project to 48 kHz stereo f32.
    pub fn mixdown(&mut self, project: &Project) -> Result<AudioBuffer, AudioError> {
        let _ = project;
        unimplemented!("T2.3 implements offline mixdown")
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn envelope_interpolates_and_clamps() {
        let points = [
            EnvelopePoint {
                time: 0.0,
                gain: 0.0,
            },
            EnvelopePoint {
                time: 2.0,
                gain: 1.0,
            },
        ];
        assert_eq!(envelope_at(&points, -1.0), 0.0);
        assert_eq!(envelope_at(&points, 1.0), 0.5);
        assert_eq!(envelope_at(&points, 5.0), 1.0);
        assert_eq!(envelope_at(&[], 3.0), 1.0);
    }
}
