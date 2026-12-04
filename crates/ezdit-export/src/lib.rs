//! Offscreen render → NV12 → hardware encoder → MP4 mux.
//!
//! Export reads the same [`ezdit_scene::Scene`] as preview, iterates frames at exactly
//! `index / fps`, pipelines render/convert/readback/encode and muxes the offline audio mixdown.
//! Nothing here reads live playback state.

#![forbid(unsafe_code)]

use ezdit_autoedit::ReframeKeyframe;
use ezdit_media::{AudioBuffer, AudioDecodeOptions, FrameLease};
use ezdit_scene::RenderCursor;
use serde::{Deserialize, Serialize};
use std::path::PathBuf;
use thiserror::Error;

/// Container the shell asks for.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum ExportFormat {
    /// Prefer MP4, fall back to a container the platform supports.
    #[default]
    Auto,
    /// MP4.
    Mp4,
    /// WebM.
    Webm,
}

/// The container actually written.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum ExportContainer {
    /// MP4.
    Mp4,
    /// WebM.
    Webm,
}

/// Output shape.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum ExportAspect {
    /// Keep the project canvas aspect.
    #[default]
    Source,
    /// 16:9.
    #[serde(rename = "16:9")]
    Wide,
    /// 9:16.
    #[serde(rename = "9:16")]
    Vertical,
    /// 1:1.
    #[serde(rename = "1:1")]
    Square,
}

/// Named delivery resolution.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum ExportResolution {
    /// 1280×720.
    #[serde(rename = "720p")]
    P720,
    /// 1920×1080.
    #[serde(rename = "1080p")]
    P1080,
    /// 3840×2160.
    #[serde(rename = "4k")]
    P4k,
}

impl ExportResolution {
    /// Returns the short side and long side in pixels.
    #[must_use]
    pub fn dimensions(self) -> (u32, u32) {
        match self {
            Self::P720 => (1280, 720),
            Self::P1080 => (1920, 1080),
            Self::P4k => (3840, 2160),
        }
    }
}

/// Delivery quality preset.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum ExportQuality {
    /// Low bitrate.
    Low,
    /// Medium bitrate.
    Medium,
    /// High bitrate.
    #[default]
    High,
    /// Very high bitrate.
    #[serde(rename = "very-high")]
    VeryHigh,
    /// Draft alias.
    Draft,
    /// Balanced alias.
    Balanced,
    /// Best alias.
    Best,
}

/// Hardware encoder preference.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum ExportHardwarePreference {
    /// Let the encoder choose.
    #[default]
    Auto,
    /// Require hardware.
    PreferHardware,
    /// Require software.
    PreferSoftware,
    /// No preference.
    NoPreference,
}

/// Time range on the project timeline in seconds.
#[allow(missing_docs)]
#[derive(Clone, Copy, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExportRange {
    pub start: Option<f64>,
    pub end: Option<f64>,
}

/// Audio encoder settings.
#[allow(missing_docs)]
#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExportAudioSettings {
    pub bitrate: Option<u64>,
    pub sample_rate: Option<u32>,
    pub channels: Option<u16>,
    pub master_volume: Option<f64>,
    pub chunk_seconds: Option<f64>,
    pub decode_seconds: Option<f64>,
}

impl Default for ExportAudioSettings {
    fn default() -> Self {
        Self {
            bitrate: Some(192_000),
            sample_rate: Some(48_000),
            channels: Some(2),
            master_volume: None,
            chunk_seconds: None,
            decode_seconds: None,
        }
    }
}

/// The shell's export settings.
#[allow(missing_docs)]
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExportSettings {
    pub width: Option<u32>,
    pub height: Option<u32>,
    pub resolution: Option<ExportResolution>,
    pub fps: Option<f64>,
    pub bitrate: Option<u64>,
    pub format: Option<ExportFormat>,
    pub aspect: Option<ExportAspect>,
    pub range: Option<ExportRange>,
    pub audio: Option<bool>,
    pub quality: Option<ExportQuality>,
    pub key_frame_interval: Option<f64>,
    pub prefetch_frames: Option<usize>,
    pub hardware_acceleration: Option<ExportHardwarePreference>,
    pub reframe: Option<ReframeChoice>,
    pub target: Option<ExportTarget>,
    pub filename: Option<String>,
}

/// Reframe choice: centre crop, auto zoom, or explicit keyframes.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(untagged)]
pub enum ReframeChoice {
    /// `center` or `auto`.
    Mode(String),
    /// Explicit keyframes.
    Keyframes(Vec<ReframeKeyframe>),
}

/// Where the encoded bytes go.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum ExportTarget {
    /// Prefer the bundle scratch folder, fall back to memory.
    Auto,
    /// In-memory buffer.
    Memory,
    /// Bundle cache folder.
    Bundle {
        /// Optional file name.
        filename: Option<String>,
        /// Keep the scratch file after export.
        keep_file: bool,
    },
    /// A path chosen by the user.
    File {
        /// Destination path.
        path: PathBuf,
    },
}

/// The media-engine seam export needs.
pub trait ExportMedia: Send + Sync {
    /// Returns a decoded frame at a source time.
    fn frame_lease(
        &self,
        asset: &ezdit_core::AssetId,
        source_time: f64,
    ) -> Result<FrameLease, ezdit_media::MediaError>;

    /// Decodes an audio range.
    fn decode_audio(
        &self,
        asset: &ezdit_core::AssetId,
        options: &AudioDecodeOptions,
    ) -> Result<AudioBuffer, ezdit_media::MediaError>;

    /// Warms frames ahead of the encoder.
    fn prefetch(
        &self,
        asset: &ezdit_core::AssetId,
        from: f64,
        frames: usize,
    ) -> Result<(), ezdit_media::MediaError>;
}

/// Everything one export call needs.
pub struct ExportOptions<'a> {
    /// Settings from the dialog.
    pub settings: ExportSettings,
    /// Media provider.
    pub media: &'a dyn ExportMedia,
    /// Optional webcam alpha masks.
    pub matte_source: Option<&'a dyn ezdit_scene::MatteSource>,
    /// Optional synthetic cursor, either fixed or sampled per output frame.
    pub cursor: Option<CursorProvider<'a>>,
}

/// Cursor source for export.
pub enum CursorProvider<'a> {
    /// One prebuilt cursor reused for every frame.
    Fixed(&'a RenderCursor),
    /// Called once per timeline time.
    Sampled(&'a dyn Fn(f64) -> Option<RenderCursor>),
}

/// Export phases reported to the UI.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum ExportPhase {
    /// Probing codecs and preparing the sink.
    Preparing,
    /// Decoding and mixing audio.
    Audio,
    /// Rendering and encoding video.
    Video,
    /// Muxing and moving the file into place.
    Finalizing,
    /// Finished.
    Done,
}

/// Progress for the export dialog.
#[allow(missing_docs)]
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExportProgress {
    pub phase: Option<ExportPhase>,
    pub frame: u64,
    pub frames: u64,
    pub percent: f64,
    pub elapsed_ms: u64,
    pub fps: f64,
    pub eta_seconds: Option<f64>,
    pub encoded_bytes: u64,
    pub audio_frames: u64,
    pub audio_total_frames: u64,
    pub width: u32,
    pub height: u32,
}

/// Callbacks the UI installs for an export.
#[derive(Default)]
pub struct ExportCallbacks<'a> {
    /// Progress updates.
    pub on_progress: Option<&'a dyn Fn(&ExportProgress)>,
    /// Phase changes.
    pub on_phase: Option<&'a dyn Fn(ExportPhase)>,
    /// Non-fatal warnings.
    pub on_warning: Option<&'a dyn Fn(&str)>,
}

/// Where time went during export.
#[allow(missing_docs)]
#[derive(Clone, Copy, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExportTimings {
    pub total_ms: u64,
    pub render_ms: u64,
    pub decode_wait_ms: u64,
    pub encode_wait_ms: u64,
    pub audio_ms: u64,
    pub finalize_ms: u64,
}

/// The finished file.
#[allow(missing_docs)]
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExportResult {
    pub path: PathBuf,
    pub filename: String,
    pub mime_type: String,
    pub container: ExportContainer,
    pub codec: String,
    pub audio_codec: Option<String>,
    pub width: u32,
    pub height: u32,
    pub fps: f64,
    pub frames: u64,
    pub duration_seconds: f64,
    pub bytes: u64,
    pub milliseconds: u64,
    pub timings: ExportTimings,
    pub warnings: Vec<String>,
}

impl ExportResult {
    /// Deletes any scratch file left behind. Safe to call more than once.
    pub fn cleanup(&self) -> Result<(), ExportError> {
        match std::fs::remove_file(&self.path) {
            Ok(()) => Ok(()),
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(()),
            Err(_) => Err(ExportError::Cleanup {
                path: self.path.display().to_string(),
            }),
        }
    }
}

/// One encoder candidate the platform accepted.
#[allow(missing_docs)]
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProbedCodecPlan {
    pub container: ExportContainer,
    pub video_codec: String,
    pub audio_codec: Option<String>,
    pub label: String,
    pub video_supported: bool,
    pub audio_supported: bool,
    pub hardware_acceleration: String,
}

/// Codec capabilities for the export dialog.
#[allow(missing_docs)]
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExportCapabilities {
    pub available: bool,
    pub chosen: Option<ProbedCodecPlan>,
    pub candidates: Vec<ProbedCodecPlan>,
    pub notes: Vec<String>,
}

/// Options for capability probing.
#[allow(missing_docs)]
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CapabilityOptions {
    pub width: Option<u32>,
    pub height: Option<u32>,
    pub fps: Option<f64>,
    pub format: Option<ExportFormat>,
    pub quality: Option<ExportQuality>,
    pub hardware_acceleration: Option<ExportHardwarePreference>,
}

/// Frame encoder implementations write to a muxer.
pub trait Encoder: Send {
    /// Encodes one decoded frame at a presentation timestamp.
    fn encode(&mut self, lease: &FrameLease, pts: f64) -> Result<(), ExportError>;

    /// Flushes the encoder and finalises the container.
    fn finish(self: Box<Self>) -> Result<(), ExportError>;
}

/// Export errors.
#[derive(Debug, Error)]
pub enum ExportError {
    /// No encoder can satisfy the requested settings.
    #[error("No video encoder can produce this export; choose 1080p H.264 and try again.")]
    NoEncoder,

    /// Encoding failed.
    #[error("Encoding failed at frame {frame}: {message}")]
    Encode {
        /// Output frame index.
        frame: u64,
        /// Underlying reason.
        message: String,
    },

    /// The output file could not be written.
    #[error("Could not write {path}: {message}")]
    Write {
        /// Destination path.
        path: String,
        /// Underlying reason.
        message: String,
    },

    /// Cancelled by the user.
    #[error("Export cancelled.")]
    Cancelled,

    /// A scratch file could not be removed.
    #[error("The temporary export file {path} could not be removed.")]
    Cleanup {
        /// Path involved.
        path: String,
    },
}

/// Probes available encoders for the requested settings.
pub fn probe_capabilities(options: &CapabilityOptions) -> ExportCapabilities {
    let _ = options;
    unimplemented!("T4.1 implements capability probing")
}

/// Runs a complete export.
pub fn export_project(
    project: &ezdit_model::Project,
    options: &ExportOptions<'_>,
    callbacks: &ExportCallbacks<'_>,
) -> Result<ExportResult, ExportError> {
    let _ = (project, options, callbacks);
    unimplemented!("T4.1 implements the export pipeline")
}
