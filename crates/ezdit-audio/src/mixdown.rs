//! Offline mixdown for export.
//!
//! Export renders the whole timeline through the same streaming planner the preview uses, so what
//! the editor hears is what the file contains. Output is interleaved 48 kHz stereo f32 by default,
//! which is what the MP4 encoder wants. Decoding is bounded: only an 8 s window of source PCM is
//! live at a time, and finished chunks are copied straight into the destination buffer.
//!
//! Ported from `src/engine/audio/mixdown.ts` and the chunk planner in `src/engine/audio/chunks.ts`.

use ezdit_core::AssetId;
use ezdit_model::Project;
use tracing::warn;

use crate::plan::{
    AudioRange, DecodedAudio, MixdownSettings, audio_frame_count, render_mixdown_chunks,
};
use crate::{AudioBuffer, AudioError, AudioSource};

/// Sample rate every export uses.
pub const MIXDOWN_SAMPLE_RATE: u32 = 48_000;
/// Channel count every export uses.
pub const MIXDOWN_CHANNELS: u16 = 2;

/// Options for [`render_mixdown`].
#[allow(missing_docs)]
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct MixdownOptions {
    /// Output sample rate in Hz. Defaults to 48 kHz.
    pub sample_rate: u32,
    /// Output channel count. Defaults to stereo.
    pub channels: u16,
    /// Master gain applied on top of clip and track levels. Defaults to unity.
    pub master_volume: f64,
    /// Optional timeline range; `None` renders the whole project.
    pub range: Option<(f64, f64)>,
}

impl Default for MixdownOptions {
    fn default() -> Self {
        Self {
            sample_rate: MIXDOWN_SAMPLE_RATE,
            channels: MIXDOWN_CHANNELS,
            master_volume: 1.0,
            range: None,
        }
    }
}

/// Renders a project to interleaved f32 PCM.
///
/// Decode failures become warnings (with the clip name in the message) and a silent hole rather
/// than aborting the export, matching the preview's behaviour. Cancellation is not exposed yet;
/// export cancellation will arrive with the encoder in T3.
pub fn render_mixdown(
    project: &Project,
    source: &dyn AudioSource,
    options: &MixdownOptions,
) -> Result<AudioBuffer, AudioError> {
    let sample_rate = options
        .sample_rate
        .clamp(crate::clock::MIN_SAMPLE_RATE, crate::clock::MAX_SAMPLE_RATE);
    let channels = options.channels.clamp(1, 8);
    let range = options.range.map(|(start, end)| AudioRange {
        start: start.max(0.0),
        end: end.max(start.max(0.0)),
    });
    let start = range.map_or(0.0, |range| range.start);
    let end = range.map_or_else(|| project.duration(), |range| range.end);
    let duration = (end - start).max(0.0);
    let total_frames = audio_frame_count(duration, f64::from(sample_rate));
    let mut samples = vec![0.0_f32; total_frames as usize * usize::from(channels)];

    let settings = MixdownSettings {
        range,
        sample_rate: Some(f64::from(sample_rate)),
        channels: Some(u32::from(channels)),
        master_volume: Some(options.master_volume),
        ..MixdownSettings::default()
    };

    let mut loader =
        |asset: &AssetId, from: f64, to: f64| -> Result<Option<DecodedAudio>, String> {
            let buffer = source
                .decode(asset, from, to)
                .map_err(|error| error.to_string())?;
            Ok(Some(to_planar(buffer)))
        };

    let mut write_chunk = |chunk: crate::plan::AudioChunk| {
        let frames = chunk.frames as usize;
        let channels = usize::from(channels);
        let offset = chunk.start_frame as usize * channels;
        let available = samples.len().saturating_sub(offset);
        let frames = frames.min(available / channels.max(1));
        for frame in 0..frames {
            for channel in 0..channels {
                let value = chunk
                    .channels
                    .get(channel)
                    .and_then(|row| row.get(frame))
                    .copied()
                    .unwrap_or(0.0);
                if let Some(destination) = samples.get_mut(offset + frame * channels + channel) {
                    *destination = value;
                }
            }
        }
    };

    let report = render_mixdown_chunks(project, &settings, &mut loader, &mut write_chunk).map_err(
        |error| AudioError::Decode {
            message: error.to_string(),
        },
    )?;

    for warning in report.warnings {
        warn!(%warning, "audio mixdown warning");
    }

    Ok(AudioBuffer {
        sample_rate,
        channels,
        samples,
    })
}

fn to_planar(buffer: AudioBuffer) -> DecodedAudio {
    let channels = usize::from(buffer.channels.max(1));
    let frames = buffer.samples.len() / channels;
    let mut planar = vec![Vec::with_capacity(frames); channels];
    for frame in 0..frames {
        for channel in 0..channels {
            let value = buffer
                .samples
                .get(frame * channels + channel)
                .copied()
                .unwrap_or(0.0);
            if let Some(row) = planar.get_mut(channel) {
                row.push(value);
            }
        }
    }
    DecodedAudio {
        sample_rate: f64::from(buffer.sample_rate),
        channels: planar,
    }
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used, clippy::expect_used)]

    use super::*;
    use crate::plan::{
        MixWindowOptions, PcmWindow, audio_crossfade_seconds, collect_audio_placements,
        mix_audio_window, placement_source_range,
    };
    use ezdit_core::{ClipId, ProjectId, TrackId};
    use ezdit_model::{
        Clip, ClipEffects, ClipKeyframes, ClipKind, Extra, Track, TrackKind, Transform,
    };
    use serde_json::Value;

    const TOLERANCE: f64 = 1e-4;

    struct StubSource {
        rate: u32,
        channels: u16,
        value: f32,
    }

    impl AudioSource for StubSource {
        fn decode(
            &self,
            _asset: &AssetId,
            start: f64,
            end: f64,
        ) -> Result<AudioBuffer, AudioError> {
            let frames = (((end - start) * f64::from(self.rate)).ceil() as usize).max(1);
            Ok(AudioBuffer {
                sample_rate: self.rate,
                channels: self.channels,
                samples: vec![self.value; frames * usize::from(self.channels)],
            })
        }
    }

    fn clip(id: &str, kind: ClipKind, start: f64, duration: f64) -> Clip {
        Clip {
            id: ClipId::from(id),
            name: id.to_owned(),
            kind,
            start,
            duration,
            source_in: 0.0,
            media_id: Some(AssetId::from(format!("asset-{id}"))),
            transform: Transform::default(),
            keyframes: ClipKeyframes {
                scale: None,
                x: None,
                y: None,
            },
            volume: 1.0,
            fade_in: 0.0,
            fade_out: 0.0,
            video_fade_in: 0.0,
            video_fade_out: 0.0,
            crossfade: None,
            muted: false,
            effects: ClipEffects::default(),
            shadow: None,
            crop: None,
            mask: None,
            frame: None,
            extra: Extra::new(),
        }
    }

    fn project_with(clips: Vec<Clip>) -> Project {
        let mut project = Project::blank(ProjectId::from("project"), "Project");
        project.tracks = vec![Track {
            id: TrackId::from("audio"),
            kind: TrackKind::Audio,
            name: "Audio".to_owned(),
            muted: false,
            locked: false,
            clips,
            extra: Extra::new(),
        }];
        project
    }

    #[test]
    fn mixdown_renders_48k_stereo() {
        let project = project_with(vec![clip("voice", ClipKind::Audio, 0.0, 2.0)]);
        let source = StubSource {
            rate: 48_000,
            channels: 2,
            value: 0.5,
        };
        let buffer =
            render_mixdown(&project, &source, &MixdownOptions::default()).expect("mixdown");
        assert_eq!(buffer.sample_rate, MIXDOWN_SAMPLE_RATE);
        assert_eq!(buffer.channels, MIXDOWN_CHANNELS);
        assert_eq!(buffer.samples.len(), 96_000 * 2);
        assert!(
            buffer
                .samples
                .iter()
                .all(|sample| (*sample - 0.5).abs() < 1e-6)
        );
    }

    #[test]
    fn mixdown_applies_clip_and_master_gain() {
        let mut voice = clip("voice", ClipKind::Audio, 0.0, 1.0);
        voice.volume = 0.5;
        let project = project_with(vec![voice]);
        let source = StubSource {
            rate: 48_000,
            channels: 1,
            value: 1.0,
        };
        let options = MixdownOptions {
            master_volume: 0.5,
            ..MixdownOptions::default()
        };
        let buffer = render_mixdown(&project, &source, &options).expect("mixdown");
        assert!(
            buffer
                .samples
                .iter()
                .all(|sample| (*sample - 0.25).abs() < 1e-5)
        );
    }

    #[test]
    fn mixdown_of_an_empty_timeline_is_silence() {
        let project = project_with(Vec::new());
        let source = StubSource {
            rate: 48_000,
            channels: 2,
            value: 1.0,
        };
        let buffer =
            render_mixdown(&project, &source, &MixdownOptions::default()).expect("mixdown");
        assert!(buffer.samples.iter().all(|sample| *sample == 0.0));
    }

    #[test]
    fn mixdown_matches_the_audio_mix_golden() {
        // The four `mixAudioWindow` cases from `fixtures/golden/audio-mix.json`, replayed through
        // the same window mixer the export path uses, at the fixture's 4 Hz rate.
        let path = format!(
            "{}/../../fixtures/golden/audio-mix.json",
            env!("CARGO_MANIFEST_DIR")
        );
        let text = std::fs::read_to_string(path).expect("read fixture");
        let fixture: Value = serde_json::from_str(&text).expect("parse fixture");
        let case = fixture
            .as_array()
            .and_then(|entries| {
                entries
                    .iter()
                    .find(|entry| entry["name"] == "mixAudioWindow")
            })
            .expect("mixAudioWindow case");
        let expected = &case["output"];

        let placement = |volume: f64| {
            let mut placement = collect_audio_placements(
                &project_with(vec![clip("voice", ClipKind::Audio, 0.0, 1.0)]),
                None,
            )
            .remove(0);
            placement.volume = volume;
            placement
        };

        let pcm = |channels: Vec<Vec<f32>>, rate: f64, start: f64| PcmWindow {
            channels,
            sample_rate: rate,
            start,
        };
        let render = |out: &mut [Vec<f32>], options: MixWindowOptions<'_>| {
            mix_audio_window(out, &options);
        };

        let mut mono = vec![vec![0.0_f32; 4], vec![0.0_f32; 4]];
        render(
            &mut mono,
            MixWindowOptions {
                out_start_frame: 0.0,
                sample_rate: 4.0,
                timeline_start: 0.0,
                placement: &placement(0.5),
                source: &pcm(vec![vec![1.0; 4]], 4.0, 0.0),
                master_gain: None,
            },
        );
        let mut resampled = vec![vec![0.0_f32; 4]];
        render(
            &mut resampled,
            MixWindowOptions {
                out_start_frame: 0.0,
                sample_rate: 4.0,
                timeline_start: 0.0,
                placement: &placement(1.0),
                source: &pcm(vec![vec![0.0, 1.0]], 2.0, 0.0),
                master_gain: None,
            },
        );
        let mut later_placement = placement(1.0);
        later_placement.start = 10.0;
        later_placement.end = 12.0;
        later_placement.source_in = 20.0;
        let mut later = vec![vec![0.0_f32; 2]];
        render(
            &mut later,
            MixWindowOptions {
                out_start_frame: 2.0,
                sample_rate: 2.0,
                timeline_start: 10.0,
                placement: &later_placement,
                source: &pcm(vec![vec![0.0, 0.0, 0.0, 1.0]], 2.0, 20.0),
                master_gain: None,
            },
        );
        let mut master = vec![vec![0.0_f32; 2]];
        render(
            &mut master,
            MixWindowOptions {
                out_start_frame: 0.0,
                sample_rate: 2.0,
                timeline_start: 0.0,
                placement: &placement(0.5),
                source: &pcm(vec![vec![1.0; 2]], 2.0, 0.0),
                master_gain: Some(0.5),
            },
        );

        let compare = |name: &str, rendered: &[Vec<f32>]| {
            let expected = expected[name].as_array().expect("case output");
            for (channel, row) in rendered.iter().enumerate() {
                let row_expected = expected[channel].as_array().expect("channel output");
                for (frame, sample) in row.iter().enumerate() {
                    let want = row_expected[frame].as_f64().expect("sample");
                    assert!(
                        (*sample as f64 - want).abs() <= TOLERANCE,
                        "{name}[{channel}][{frame}]: expected {want}, got {sample}"
                    );
                }
            }
        };
        compare("mono", &mono);
        compare("resampled", &resampled);
        compare("later", &later);
        compare("master", &master);
    }

    #[test]
    fn crossfade_and_source_ranges_share_the_planner() {
        let mut left = clip("left", ClipKind::Audio, 0.0, 2.0);
        left.crossfade = None;
        let mut right = clip("right", ClipKind::Audio, 1.5, 2.0);
        right.crossfade = Some(0.5);
        let project = project_with(vec![left, right]);
        let placements = collect_audio_placements(&project, None);
        assert_eq!(placements.len(), 2);
        assert_eq!(placements[1].crossfade_in, 0.5);
        assert_close(
            audio_crossfade_seconds(&project.tracks[0].clips[0], &project.tracks[0].clips[1]),
            0.5,
        );
        let (start, end) = placement_source_range(&placements[1], 1.6, 1.8).expect("range");
        assert!((start - 0.1).abs() < 1e-9);
        assert!((end - 0.3).abs() < 1e-9);
    }

    fn assert_close(actual: f64, expected: f64) {
        assert!(
            (actual - expected).abs() < 1e-9,
            "expected {expected}, got {actual}"
        );
    }
}
