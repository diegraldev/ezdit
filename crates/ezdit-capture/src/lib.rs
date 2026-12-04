//! Screen, webcam, mic and system audio capture plus the recording session.
//!
//! Platform backends implement [`CaptureBackend`]; the session state machine, telemetry recording
//! and file writing are shared. The session never blocks the UI thread: encoders write fragmented
//! MP4 files on worker threads.

#![forbid(unsafe_code)]

use ezdit_core::TelemetryTrack;
use serde::{Deserialize, Serialize};
use thiserror::Error;

/// What kind of surface the user picked.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum CaptureSurface {
    /// A monitor.
    Monitor,
    /// A window.
    Window,
    /// A browser tab (unused natively, kept for telemetry compatibility).
    Browser,
    /// Unknown.
    #[default]
    Unknown,
}

/// Explicit recorder lifecycle.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum RecorderPhase {
    /// Nothing is recording.
    #[default]
    Idle,
    /// Counting down.
    Countdown,
    /// Recording.
    Recording,
    /// Recording is paused.
    Paused,
    /// Flushing files.
    Stopping,
    /// Finished successfully.
    Stopped,
    /// Discarded.
    Cancelled,
}

/// Where the floating control HUD lives.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum PanelMode {
    /// Native picture-in-picture window.
    Pip,
    /// In-app overlay.
    Overlay,
    /// Hidden.
    #[default]
    None,
}

/// One independently editable recording source.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum AssetKind {
    /// Screen recording.
    Screen,
    /// Webcam recording.
    Webcam,
    /// Microphone.
    Mic,
    /// System audio.
    SystemAudio,
}

/// A finished source file in the project bundle.
#[allow(missing_docs)]
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RecordedAsset {
    pub id: String,
    pub kind: AssetKind,
    pub mime_type: String,
    pub file_name: String,
    pub bytes: u64,
    pub duration: f64,
    pub width: Option<u32>,
    pub height: Option<u32>,
}

/// Raw HUD position over time, in physical screen pixels.
#[allow(missing_docs)]
#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PipRectSample {
    pub t: f64,
    pub screen_x: f64,
    pub screen_y: f64,
    pub width: f64,
    pub height: f64,
    pub collapsed: bool,
}

/// Context handed to an external telemetry provider when a take starts.
#[allow(missing_docs)]
#[derive(Clone, Debug, PartialEq)]
pub struct TelemetryProviderContext {
    pub surface: CaptureSurface,
    pub started_at: u64,
    pub width: u32,
    pub height: u32,
}

/// A source of global input telemetry.
pub trait TelemetryProvider: Send {
    /// Starts collecting; the provider's `t = 0` must be this moment.
    fn start(&mut self, context: &TelemetryProviderContext) -> Result<(), CaptureError>;

    /// Stops collecting and returns the track, or `None` when nothing was captured.
    fn stop(&mut self) -> Result<Option<TelemetryTrack>, CaptureError>;
}

/// Recording options chosen in the recorder UI.
#[allow(missing_docs)]
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RecordingOptions {
    pub webcam: bool,
    pub mic: bool,
    pub system_audio: bool,
    pub prefer_surface: Option<CaptureSurface>,
    pub frame_rate: Option<f64>,
    pub countdown_seconds: Option<f64>,
    pub cam_device_id: Option<String>,
    pub mic_device_id: Option<String>,
    pub system_audio_device_id: Option<String>,
    pub video_bits_per_second: Option<u64>,
    pub audio_bits_per_second: Option<u64>,
    pub floating_panel: Option<bool>,
    pub shortcuts: Option<bool>,
    pub file_name_prefix: Option<String>,
}

/// A snapshot for the HUD and the recorder UI.
#[allow(missing_docs)]
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RecordingSnapshot {
    pub phase: RecorderPhase,
    pub elapsed: f64,
    pub countdown: u32,
    pub surface: CaptureSurface,
    pub panel_mode: PanelMode,
    pub mic_enabled: bool,
    pub cam_enabled: bool,
    pub has_mic: bool,
    pub has_webcam: bool,
    pub warnings: Vec<String>,
}

/// Everything a finished take produces.
#[allow(missing_docs)]
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RecordingResult {
    pub id: String,
    pub started_at: u64,
    pub duration: f64,
    pub surface: CaptureSurface,
    pub panel_mode: PanelMode,
    pub screen: RecordedAsset,
    pub webcam: Option<RecordedAsset>,
    pub mic: Option<RecordedAsset>,
    pub system_audio: Option<RecordedAsset>,
    pub telemetry: TelemetryTrack,
    pub telemetry_file: Option<String>,
    pub pip_rects: Vec<PipRectSample>,
    pub warnings: Vec<String>,
}

/// A pickable surface.
#[allow(missing_docs)]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct CaptureSurfaceInfo {
    pub id: String,
    pub name: String,
    pub kind: CaptureSurface,
    pub width: u32,
    pub height: u32,
}

/// A capture request handed to a platform backend.
#[allow(missing_docs)]
#[derive(Clone, Debug, PartialEq)]
pub struct CaptureRequest {
    pub surface_id: Option<String>,
    pub include_webcam: bool,
    pub include_mic: bool,
    pub include_system_audio: bool,
    pub frame_rate: f64,
}

/// One captured RGBA frame before encoding.
#[allow(missing_docs)]
#[derive(Clone, Debug, PartialEq)]
pub struct CapturedFrame {
    pub timestamp: f64,
    pub width: u32,
    pub height: u32,
    pub rgba: Vec<u8>,
}

/// Receives captured frames on a worker thread.
pub type FrameSink = Box<dyn FnMut(CapturedFrame) + Send>;

/// The platform seam for screen / webcam / audio capture.
pub trait CaptureBackend: Send {
    /// Lists surfaces the user may pick.
    fn surfaces(&self) -> Result<Vec<CaptureSurfaceInfo>, CaptureError>;

    /// Starts capturing into the sink.
    fn start(&mut self, request: &CaptureRequest, sink: FrameSink) -> Result<(), CaptureError>;

    /// Stops capture and flushes the current file.
    fn stop(&mut self) -> Result<(), CaptureError>;
}

/// Capture errors, each with a user-readable fix.
#[derive(Debug, Error)]
pub enum CaptureError {
    /// A permission is missing.
    #[error("Permission needed: {message}")]
    Permission {
        /// The permission and the shortest path to grant it.
        message: String,
    },

    /// No surface matches the request.
    #[error("That screen or window is no longer available; pick another one.")]
    SurfaceGone,

    /// The encoder could not start.
    #[error("Could not start recording: {message}")]
    Start {
        /// Underlying reason.
        message: String,
    },

    /// Writing the take failed.
    #[error("Could not write the recording: {message}")]
    Write {
        /// Underlying reason.
        message: String,
    },
}

/// The shared recording state machine and file writer.
pub struct RecordingSession {
    snapshot: RecordingSnapshot,
}

impl RecordingSession {
    /// Creates an idle session.
    #[must_use]
    pub fn new() -> Self {
        Self {
            snapshot: RecordingSnapshot::default(),
        }
    }

    /// Arms the session, runs the countdown and starts the backends.
    pub fn start(&mut self, options: &RecordingOptions) -> Result<(), CaptureError> {
        let _ = options;
        unimplemented!("T2.5C implements the recording session")
    }

    /// Pauses active recording, freezing the elapsed clock.
    pub fn pause(&mut self) {
        unimplemented!("T2.5C implements the recording session")
    }

    /// Resumes a paused recording.
    pub fn resume(&mut self) {
        unimplemented!("T2.5C implements the recording session")
    }

    /// Finalises files and returns the take.
    pub fn stop(&mut self) -> Result<Option<RecordingResult>, CaptureError> {
        unimplemented!("T2.5C implements the recording session")
    }

    /// Discards files and returns to idle.
    pub fn cancel(&mut self) -> Result<(), CaptureError> {
        unimplemented!("T2.5C implements the recording session")
    }

    /// Returns the current snapshot.
    #[must_use]
    pub fn snapshot(&self) -> &RecordingSnapshot {
        &self.snapshot
    }
}

impl Default for RecordingSession {
    fn default() -> Self {
        Self::new()
    }
}

/// The controller surface the HUD and shortcuts drive.
pub trait RecordingController {
    /// Returns the latest snapshot.
    fn snapshot(&self) -> RecordingSnapshot;

    /// Pauses recording.
    fn pause(&mut self);
    /// Resumes recording.
    fn resume(&mut self);
    /// Toggles pause and returns the new paused state.
    fn toggle_pause(&mut self) -> bool;
    /// Finalises the take.
    fn stop(&mut self) -> Result<Option<RecordingResult>, CaptureError>;
    /// Discards the take.
    fn cancel(&mut self) -> Result<(), CaptureError>;
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn session_starts_idle() {
        let session = RecordingSession::new();
        assert_eq!(session.snapshot().phase, RecorderPhase::Idle);
    }
}
