//! Whisper captions, webcam matte, VAD and model management.
//!
//! ML runs on worker threads and is lazily initialised. Nothing here touches the preview path.

#![forbid(unsafe_code)]

use ezdit_model::CaptionWord;
use serde::{Deserialize, Serialize};
use thiserror::Error;

/// A person-confidence mask. Low resolution by design.
#[derive(Clone, Debug, PartialEq)]
pub struct Mask {
    /// Mask width in pixels.
    pub width: u32,
    /// Mask height in pixels.
    pub height: u32,
    /// Row-major alpha values in `0..1`.
    pub alpha: Vec<f32>,
    /// Timeline/source time the mask was produced for.
    pub timestamp: f64,
}

/// Temporal and edge smoothing for the matte.
#[allow(missing_docs)]
#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MatteSmoothingOptions {
    pub smoothing: f64,
    pub feather: f64,
    pub threshold: f64,
    pub softness: f64,
}

impl Default for MatteSmoothingOptions {
    fn default() -> Self {
        Self {
            smoothing: 0.6,
            feather: 3.0,
            threshold: 0.0,
            softness: 0.1,
        }
    }
}

/// Matte processor options.
#[allow(missing_docs)]
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MatteOptions {
    pub smoothing: Option<f64>,
    pub feather: Option<f64>,
    pub threshold: Option<f64>,
    pub softness: Option<f64>,
    pub model_path: Option<String>,
    pub max_input_width: Option<u32>,
    pub max_fps: Option<f64>,
    pub offline: bool,
}

impl Default for MatteOptions {
    fn default() -> Self {
        Self {
            smoothing: None,
            feather: None,
            threshold: None,
            softness: None,
            model_path: None,
            max_input_width: Some(512),
            max_fps: Some(30.0),
            offline: false,
        }
    }
}

/// A CPU frame accepted by the matte worker (RGBA8).
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct MatteInputFrame {
    /// Width in pixels.
    pub width: u32,
    /// Height in pixels.
    pub height: u32,
    /// Tightly packed RGBA8.
    pub rgba: Vec<u8>,
}

/// The matte worker seam.
pub trait MatteProcessor: Send {
    /// Processes one frame and returns a smoothed, feathered mask.
    fn process(&mut self, frame: &MatteInputFrame, time: f64) -> Result<Mask, MlError>;

    /// Releases the worker, model and GPU resources.
    fn dispose(&mut self);
}

/// A finished transcript.
#[allow(missing_docs)]
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Transcript {
    pub text: String,
    pub words: Vec<CaptionWord>,
    pub language: Option<String>,
    pub model: String,
    pub duration: f64,
}

/// Transcribe progress phases.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum TranscribePhase {
    /// Loading the model.
    Loading,
    /// Running inference.
    Transcribing,
}

/// Progress for the captions dialog.
#[allow(missing_docs)]
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TranscriptProgress {
    pub phase: TranscribePhase,
    pub progress: f64,
    pub message: Option<String>,
}

/// Transcribe options.
#[allow(missing_docs)]
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TranscribeOptions {
    pub model: Option<String>,
    pub language: Option<String>,
    pub device: Option<String>,
    pub allow_remote_models: bool,
    pub local_model_path: Option<String>,
}

impl Default for TranscribeOptions {
    fn default() -> Self {
        Self {
            model: None,
            language: None,
            device: Some("auto".to_owned()),
            allow_remote_models: true,
            local_model_path: None,
        }
    }
}

/// Voice-activity detection options.
#[allow(missing_docs)]
#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VadOptions {
    pub frame_ms: Option<f64>,
    pub hop_ms: Option<f64>,
    pub absolute_floor: Option<f64>,
    pub threshold_factor: Option<f64>,
    pub hangover_ms: Option<f64>,
    pub min_speech_ms: Option<f64>,
    pub min_gap_ms: Option<f64>,
    pub padding_ms: Option<f64>,
    pub max_zcr: Option<f64>,
}

impl Default for VadOptions {
    fn default() -> Self {
        Self {
            frame_ms: Some(30.0),
            hop_ms: Some(10.0),
            absolute_floor: None,
            threshold_factor: None,
            hangover_ms: None,
            min_speech_ms: None,
            min_gap_ms: None,
            padding_ms: None,
            max_zcr: None,
        }
    }
}

/// A speech range in seconds.
#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SpeechRange {
    /// Start in seconds.
    pub start: f64,
    /// End in seconds.
    pub end: f64,
}

/// Downloads and tracks whisper / matte models under `<app data>/models`.
pub struct ModelManager {
    root: std::path::PathBuf,
}

impl ModelManager {
    /// Creates a manager rooted at the app-data models folder.
    #[must_use]
    pub fn new(root: impl Into<std::path::PathBuf>) -> Self {
        Self { root: root.into() }
    }

    /// Returns the models folder.
    #[must_use]
    pub fn root(&self) -> &std::path::Path {
        &self.root
    }

    /// Returns the status of a model by file name.
    #[must_use]
    pub fn status(&self, name: &str) -> ModelStatus {
        let _ = name;
        unimplemented!("T2.6a implements the model manager")
    }
}

/// Model availability.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum ModelStatus {
    /// Fully downloaded and verified.
    Ready,
    /// Partially downloaded.
    Partial,
    /// Not present.
    Missing,
}

/// Detects speech ranges with energy + zero-crossing heuristics.
#[must_use]
pub fn vad_segments(samples: &[f32], sample_rate: u32, options: &VadOptions) -> Vec<SpeechRange> {
    let _ = (samples, sample_rate, options);
    unimplemented!("T2.6a implements VAD")
}

/// Groups words into caption blocks.
#[must_use]
pub fn group_captions(words: &[CaptionWord], max_chars: usize) -> Vec<(f64, f64, String)> {
    let _ = (words, max_chars);
    unimplemented!("T2.6a implements caption grouping")
}

/// ML errors.
#[derive(Debug, Error)]
pub enum MlError {
    /// The model file is missing or damaged.
    #[error("The {name} model is missing; download it again from Settings.")]
    ModelMissing {
        /// Model file name.
        name: String,
    },

    /// Inference failed.
    #[error("Transcription failed: {message}")]
    Inference {
        /// Underlying reason.
        message: String,
    },

    /// The request was cancelled.
    #[error("The ML operation was cancelled.")]
    Cancelled,
}
