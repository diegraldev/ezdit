//! Streaming offline mixdown planning.
//!
//! Ported from `src/engine/audio/chunks.ts`. Audio is decoded in windows (8 s by default), mixed
//! into encoder-sized chunks (0.5 s), and emitted one chunk at a time. Only one decode window and
//! one output chunk are live at once, so a 30-minute narration never materializes as a single
//! buffer. The caller feeds each chunk to the encoder and applies backpressure before asking for
//! the next one.

use super::envelope::{
    AudioRange, collect_audio_placements, normalize_audio_range, placement_source_range,
};
use super::mix::{
    MixWindowOptions, PcmWindow, audio_frame_count, mix_audio_window, normalize_chunk_frames,
};
use ezdit_core::AssetId;
use ezdit_model::Project;
use serde::Serialize;
use std::collections::{HashMap, HashSet};
use thiserror::Error;

use super::is_greater;

/// The structural part of a decoded audio buffer the mixdown needs.
#[allow(missing_docs)]
#[derive(Clone, Debug, PartialEq)]
pub struct DecodedAudio {
    /// Sample rate in Hz.
    pub sample_rate: f64,
    /// Planar channel data.
    pub channels: Vec<Vec<f32>>,
}

/// Errors the mixdown planner can return.
#[derive(Debug, Error)]
pub enum MixdownError {
    /// The caller cancelled the mixdown.
    #[error("Audio mixdown was cancelled.")]
    Cancelled,
}

/// One bounded, resampled output chunk.
#[allow(missing_docs)]
#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AudioChunk {
    pub index: u32,
    pub start_frame: u64,
    /// Exclusive end frame.
    pub end_frame: u64,
    pub frames: u64,
    /// Seconds from the start of the export range.
    pub timestamp: f64,
    pub duration: f64,
    pub sample_rate: u32,
    /// Planar float PCM, one vector per channel.
    pub channels: Vec<Vec<f32>>,
}

/// Predicate deciding whether an asset is known to carry audio.
pub type HasAudio = Box<dyn Fn(&AssetId) -> bool>;

/// Cancellation probe polled between decode windows and chunks.
pub type Cancelled = Box<dyn Fn() -> bool>;

/// Decoder seam: returns planar PCM for `[start, end)` source seconds.
pub type MixdownLoader<'a> =
    dyn FnMut(&AssetId, f64, f64) -> Result<Option<DecodedAudio>, String> + 'a;

/// Mixdown settings. Unset fields use the export defaults.
#[allow(missing_docs)]
#[derive(Default)]
pub struct MixdownSettings {
    pub range: Option<AudioRange>,
    pub sample_rate: Option<f64>,
    pub channels: Option<u32>,
    /// Encoder chunk length. Defaults to 0.5 s.
    pub chunk_seconds: Option<f64>,
    /// Decode-window length. Defaults to 8 s so decoders are not restarted per chunk.
    pub decode_seconds: Option<f64>,
    pub master_volume: Option<f64>,
    /// Returns `false` for assets known to be silent (e.g. screen-only video).
    pub has_audio: Option<HasAudio>,
    /// Returns `true` once the caller wants to abort.
    pub cancelled: Option<Cancelled>,
}

/// What a completed mixdown planned, including deduplicated warnings.
#[allow(missing_docs)]
#[derive(Clone, Debug, Default, PartialEq)]
pub struct MixdownReport {
    pub chunks: u32,
    pub warnings: Vec<String>,
}

fn clamp(value: f64, min: f64, max: f64) -> f64 {
    value.max(min).min(max)
}

fn read_channels(decoded: &DecodedAudio, channels: u32) -> Vec<Vec<f32>> {
    let available = decoded.channels.len().max(1);
    let mut out = Vec::with_capacity(channels as usize);
    for channel in 0..channels as usize {
        let index = channel.min(available - 1);
        out.push(decoded.channels.get(index).cloned().unwrap_or_default());
    }
    out
}

fn describe_audio_error(clip_name: &str, error: &str) -> String {
    let detail = if error.is_empty() {
        String::new()
    } else {
        format!(" {error}")
    };
    format!("Could not mix audio from \"{clip_name}\".{detail}").replace("..", ".")
}

/// Streams a bounded, resampled mixdown.
///
/// `load` decodes `[start, end)` source seconds for an asset; it must return a buffer whose first
/// sample sits at `floor(start * sample_rate) / sample_rate`. `emit` receives each finished chunk
/// and may apply backpressure by blocking. Decode failures are reported once per message in
/// [`MixdownReport::warnings`] rather than aborting the whole mixdown.
pub fn render_mixdown_chunks<F>(
    project: &Project,
    settings: &MixdownSettings,
    load: &mut MixdownLoader<'_>,
    emit: &mut F,
) -> Result<MixdownReport, MixdownError>
where
    F: FnMut(AudioChunk),
{
    let range = normalize_audio_range(project, settings.range);
    let sample_rate = clamp(settings.sample_rate.unwrap_or(48_000.0), 8_000.0, 192_000.0).round();
    let channels = clamp(settings.channels.unwrap_or(2) as f64, 1.0, 8.0).round() as u32;
    let duration = range.end - range.start;
    let total_frames = audio_frame_count(duration, sample_rate);
    let mut report = MixdownReport::default();
    if total_frames == 0 {
        return Ok(report);
    }

    let mut placements = collect_audio_placements(project, Some(range));
    if let Some(has_audio) = settings.has_audio.as_ref() {
        placements.retain(|placement| has_audio(&placement.asset_id));
    }
    if placements.is_empty() {
        return Ok(report);
    }

    let chunk_frames = total_frames.min(normalize_chunk_frames(
        settings.chunk_seconds.unwrap_or(0.5) * sample_rate,
        sample_rate,
    ));
    let decode_frames = chunk_frames.max(normalize_chunk_frames(
        settings.decode_seconds.unwrap_or(8.0) * sample_rate,
        sample_rate,
    ));
    let master_gain = settings.master_volume.unwrap_or(1.0);
    let mut warnings = HashSet::new();
    let mut output_index = 0_u32;

    let mut window_start = 0_u64;
    while window_start < total_frames {
        if settings
            .cancelled
            .as_ref()
            .is_some_and(|cancelled| cancelled())
        {
            return Err(MixdownError::Cancelled);
        }
        let window_end = total_frames.min(window_start.saturating_add(decode_frames));
        let timeline_start = range.start + window_start as f64 / sample_rate;
        let timeline_end = range.start + window_end as f64 / sample_rate;
        let mut sources: HashMap<String, PcmWindow> = HashMap::new();

        for placement in &placements {
            if placement.end <= timeline_start || placement.start >= timeline_end {
                continue;
            }
            let Some((span_start, span_end)) =
                placement_source_range(placement, timeline_start, timeline_end)
            else {
                continue;
            };
            match load(&placement.asset_id, span_start, span_end) {
                Ok(Some(decoded)) => {
                    let pcm_channels = read_channels(&decoded, channels);
                    let Some(first) = pcm_channels.first() else {
                        continue;
                    };
                    if first.is_empty() || !is_greater(decoded.sample_rate, 0.0) {
                        continue;
                    }
                    sources.insert(
                        placement.clip_id.as_str().to_owned(),
                        PcmWindow {
                            channels: pcm_channels,
                            sample_rate: decoded.sample_rate,
                            start: (span_start * decoded.sample_rate).floor() / decoded.sample_rate,
                        },
                    );
                }
                Ok(None) => {}
                Err(error) => {
                    let message = describe_audio_error(&placement.clip_name, &error);
                    if warnings.insert(message.clone()) {
                        report.warnings.push(message);
                    }
                }
            }
        }

        let mut chunk_start = window_start;
        while chunk_start < window_end {
            if settings
                .cancelled
                .as_ref()
                .is_some_and(|cancelled| cancelled())
            {
                return Err(MixdownError::Cancelled);
            }
            let frames = chunk_frames.min(total_frames - chunk_start);
            if frames == 0 {
                break;
            }
            let mut out = vec![vec![0.0_f32; frames as usize]; channels as usize];

            for placement in &placements {
                let Some(source) = sources.get(placement.clip_id.as_str()) else {
                    continue;
                };
                mix_audio_window(
                    &mut out,
                    &MixWindowOptions {
                        out_start_frame: chunk_start as f64,
                        sample_rate,
                        timeline_start: range.start,
                        placement,
                        source,
                        master_gain: Some(master_gain),
                    },
                );
            }

            emit(AudioChunk {
                index: output_index,
                start_frame: chunk_start,
                end_frame: chunk_start + frames,
                frames,
                timestamp: chunk_start as f64 / sample_rate,
                duration: frames as f64 / sample_rate,
                sample_rate: sample_rate as u32,
                channels: out,
            });
            output_index = output_index.saturating_add(1);
            report.chunks = output_index;
            chunk_start += chunk_frames;
        }

        window_start += decode_frames;
    }

    Ok(report)
}
