#![forbid(unsafe_code)]

//! Pure auto-edit planning: zoom, camera, cursor path, speed map, keystroke chips, SFX and reframe.
//!
//! Everything here is plain data and deterministic math. A plan can be serialized, diffed and
//! re-sampled without touching the UI or the project store. All coordinates are normalized to the
//! captured surface: `(0, 0)` top-left, `(1, 1)` bottom-right.
//!
//! The editable document types ([`ZoomSegment`], [`KeystrokeChip`], [`CursorStyle`]) live in
//! `ezdit-model` because they are persisted in the project; this crate re-exports them and adds
//! the runtime sampling types.

use ezdit_core::TelemetryTrack;
use ezdit_model::{KeystrokeChip, Project};
use serde::{Deserialize, Serialize};

mod auto_zoom;
mod camera;
mod click_effects;
mod cursor;
pub mod types;

pub use auto_zoom::{
    ApplyAutoZoomOptions, AutoZoomApplyResult, AutoZoomError, AutoZoomOptions, AutoZoomSpotlight,
    apply_auto_zoom_to_project, apply_auto_zoom_with_options, build_zoom_segments, plan_auto_zoom,
    zoom_segments_for_clip, zoom_segments_for_clip_with_options,
};
pub use camera::{
    build_camera_keyframes, camera_at, sample_camera_at, sample_camera_into, track_duration,
};
pub use click_effects::{ClickEffectOptions, build_click_effects};
pub use cursor::{
    CursorBlurOptions, CursorOptions, CursorOverlay, CursorOverlayOptions, build_cursor_path,
    cursor_appearance, cursor_appearance_size, cursor_motion_blur, cursor_motion_blur_into,
    cursor_shape_at, sample_cursor, sample_cursor_value,
};
pub use types::{
    Bounds, CAMERA_SPRING, CameraKeyframe, CameraPose, CameraSpotlightState, CameraState,
    ClickEffect, CursorAppearance, CursorBlur, CursorOverlaySample, CursorPath, CursorSample,
    PAN_SPRING, Point, REFRAME_SPRING, ShapeSample, ZoomPlan,
};

pub use ezdit_model::{
    CursorStyle as CursorTheme, KeystrokeChip as Keystroke, KeystrokeKind, KeystrokeOverlayStyle,
    KeystrokePosition, ZoomEase as ZoomEasing, ZoomFocus as ZoomFocusPoint,
    ZoomFocusMode as FocusMode, ZoomSegment as ZoomBlock, ZoomSpotlight as SpotlightStyle,
};

/// A speech range, either a `[start, end]` tuple or a `{ start, end }` object.
#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
#[serde(untagged)]
pub enum SpeechSpan {
    /// Tuple form.
    Tuple(f64, f64),
    /// Object form.
    Object {
        /// Speech start in seconds.
        start: f64,
        /// Speech end in seconds.
        end: f64,
    },
}

impl SpeechSpan {
    /// Returns `(start, end)`.
    #[must_use]
    pub fn range(self) -> (f64, f64) {
        match self {
            Self::Tuple(start, end) | Self::Object { start, end } => (start, end),
        }
    }
}

/// One constant-speed segment of the output timeline.
#[allow(missing_docs)]
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SpeedSegment {
    pub id: String,
    pub start: f64,
    pub end: f64,
    pub speed: f64,
    pub ramp_in: f64,
    pub ramp_out: f64,
}

/// Pure source-time ↔ output-time mapping.
///
/// `source_to_output` is monotonic; `output_to_source` inverts it. Preview, export and audio all
/// use the same map so they never drift.
#[allow(missing_docs)]
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SpeedMap {
    pub segments: Vec<SpeedSegment>,
    pub total_duration: f64,
    pub output_duration: f64,
}

impl SpeedMap {
    /// Playback rate at a source time.
    #[must_use]
    pub fn speed_at(&self, time: f64) -> f64 {
        let _ = time;
        unimplemented!("T1.2b implements the speed map")
    }

    /// Maps source seconds to output seconds.
    #[must_use]
    pub fn source_to_output(&self, time: f64) -> f64 {
        let _ = time;
        unimplemented!("T1.2b implements the speed map")
    }

    /// Maps output seconds back to source seconds.
    #[must_use]
    pub fn output_to_source(&self, time: f64) -> f64 {
        let _ = time;
        unimplemented!("T1.2b implements the speed map")
    }
}

/// A reframe crop keyframe.
#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ReframeKeyframe {
    /// Source time in seconds.
    pub t: f64,
    /// Crop centre, normalized.
    pub cx: f64,
    /// Crop centre, normalized.
    pub cy: f64,
    /// Crop size, normalized.
    pub w: f64,
    /// Crop size, normalized.
    pub h: f64,
}

/// Plans speed segments from detected speech spans.
#[must_use]
pub fn plan_speed_map(spans: &[SpeechSpan], duration: f64) -> SpeedMap {
    let _ = (spans, duration);
    unimplemented!("T1.2b implements idle speed-up")
}

/// Generates keystroke chips from a telemetry track.
#[must_use]
pub fn generate_keystrokes(track: &TelemetryTrack) -> Vec<KeystrokeChip> {
    let _ = track;
    unimplemented!("T1.2b implements keystroke generation")
}

/// Plans click and typing SFX cues from a telemetry track.
#[must_use]
pub fn plan_sfx(track: &TelemetryTrack) -> Vec<f64> {
    let _ = track;
    unimplemented!("T1.2b implements SFX planning")
}

/// Builds reframe keyframes for a 9:16 or 1:1 crop.
#[must_use]
pub fn reframe_keyframes(project: &Project, aspect: f64, duration: f64) -> Vec<ReframeKeyframe> {
    let _ = (project, aspect, duration);
    unimplemented!("T1.2b implements reframe planning")
}
