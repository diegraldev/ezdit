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

use ezdit_core::{ClipId, TelemetryTrack};
use ezdit_model::{Clip, CursorStyle, KeystrokeChip, Project, ZoomSegment};
use serde::{Deserialize, Serialize};

pub use ezdit_model::{
    CursorStyle as CursorTheme, KeystrokeChip as Keystroke, KeystrokeKind, KeystrokeOverlayStyle,
    KeystrokePosition, ZoomEase as ZoomEasing, ZoomFocus as ZoomFocusPoint,
    ZoomFocusMode as FocusMode, ZoomSegment as ZoomBlock, ZoomSpotlight as SpotlightStyle,
};

/// A normalized 2D point.
#[derive(Clone, Copy, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Point {
    /// Horizontal normalized position.
    pub x: f64,
    /// Vertical normalized position.
    pub y: f64,
}

/// A normalized axis-aligned rectangle.
#[derive(Clone, Copy, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Bounds {
    /// Left edge.
    pub x: f64,
    /// Top edge.
    pub y: f64,
    /// Width.
    pub w: f64,
    /// Height.
    pub h: f64,
}

/// A camera pose: zoom factor and normalized viewport centre.
#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CameraPose {
    /// Zoom factor, `1` shows the whole frame.
    pub scale: f64,
    /// Normalized horizontal centre.
    pub cx: f64,
    /// Normalized vertical centre.
    pub cy: f64,
}

impl Default for CameraPose {
    fn default() -> Self {
        Self {
            scale: 1.0,
            cx: 0.5,
            cy: 0.5,
        }
    }
}

/// A sampled camera keyframe in source seconds.
#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CameraKeyframe {
    /// Source time in seconds.
    pub t: f64,
    /// Zoom factor.
    pub scale: f64,
    /// Normalized horizontal centre.
    pub cx: f64,
    /// Normalized vertical centre.
    pub cy: f64,
}

/// The full result of auto-zoom planning.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ZoomPlan {
    /// Authoring regions, sorted and non-overlapping.
    pub segments: Vec<ZoomSegment>,
    /// Sampled camera, ready for preview and export.
    pub keyframes: Vec<CameraKeyframe>,
    /// Content duration the plan was built for.
    pub duration: f64,
}

/// Spotlight state sampled for one frame.
#[derive(Clone, Copy, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CameraSpotlightState {
    /// `0..1`, already multiplied by the zoom envelope.
    pub intensity: f64,
    /// Radius as a fraction of the viewport's short side.
    pub radius: f64,
    /// Edge softness, `0..1` of the radius.
    pub feather: f64,
}

/// Full camera sample, including pan velocity and spotlight, for one frame.
#[derive(Clone, Copy, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CameraState {
    /// Zoom factor.
    pub scale: f64,
    /// Normalized horizontal centre.
    pub cx: f64,
    /// Normalized vertical centre.
    pub cy: f64,
    /// Pan speed in normalized units per second.
    pub velocity: f64,
    /// Spotlight state.
    pub spotlight: CameraSpotlightState,
}

/// One sampled cursor position.
#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CursorSample {
    /// Normalized horizontal position.
    pub x: f64,
    /// Normalized vertical position.
    pub y: f64,
    /// Spring velocity in normalized units per second.
    pub vx: f64,
    /// Spring velocity in normalized units per second.
    pub vy: f64,
    /// Isotropic speed in normalized units per second.
    pub speed: f64,
    /// Whether the cursor should be drawn.
    pub visible: bool,
    /// Semantic cursor shape.
    pub shape: ezdit_core::CursorShape,
}

/// One click effect on the cursor path.
#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ClickEffect {
    /// Press time in source seconds.
    pub t: f64,
    /// Normalized horizontal position.
    pub x: f64,
    /// Normalized vertical position.
    pub y: f64,
    /// Button involved.
    pub button: ezdit_core::MouseButton,
    /// Squash amplitude, `0..1`.
    pub squash: f64,
    /// Squash duration in seconds.
    pub squash_duration: f64,
    /// Ring duration in seconds.
    pub ring_duration: f64,
    /// Release time when a matching `up` event exists.
    pub release_t: Option<f64>,
}

/// One frame of resolved cursor overlay data.
#[allow(missing_docs)]
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CursorOverlaySample {
    pub x: f64,
    pub y: f64,
    pub clip_id: Option<ClipId>,
    pub visible: bool,
    pub opacity: f64,
    pub style: CursorStyle,
    pub shape: ezdit_core::CursorShape,
    pub size: f64,
    pub blur_active: bool,
    pub blur_angle: f64,
    pub blur_strength: f64,
    pub blur_length: f64,
    pub ripple_active: bool,
    pub ripple_x: f64,
    pub ripple_y: f64,
    pub ripple_progress: f64,
    pub ripple_opacity: f64,
}

impl Default for CursorOverlaySample {
    fn default() -> Self {
        Self {
            x: 0.0,
            y: 0.0,
            clip_id: None,
            visible: true,
            opacity: 1.0,
            style: CursorStyle::Precise,
            shape: ezdit_core::CursorShape::Arrow,
            size: 1.0,
            blur_active: false,
            blur_angle: 0.0,
            blur_strength: 0.0,
            blur_length: 0.0,
            ripple_active: false,
            ripple_x: 0.0,
            ripple_y: 0.0,
            ripple_progress: 0.0,
            ripple_opacity: 0.0,
        }
    }
}

/// Directional blur values suggested by pointer speed.
#[derive(Clone, Copy, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CursorBlur {
    /// Whether blur is visible at all.
    pub active: bool,
    /// Direction of travel in radians, `0` = right, positive = down.
    pub angle: f64,
    /// Suggested blur length in normalized units.
    pub length: f64,
    /// `0..1` strength for the shader.
    pub strength: f64,
    /// Suggested number of shader taps.
    pub taps: u32,
}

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

/// A smoothed cursor path plus click effects.
#[derive(Clone, Debug, Default)]
pub struct CursorPath {
    /// Samples sorted by time.
    pub samples: Vec<CursorSample>,
    /// Click effects sorted by time.
    pub clicks: Vec<ClickEffect>,
}

/// Options for auto-zoom planning.
#[derive(Clone, Copy, Debug)]
pub struct AutoZoomOptions {
    /// Maximum zoom factor.
    pub max_scale: f64,
    /// Padding around a click cluster, normalized.
    pub padding: f64,
    /// Minimum gap between zoom blocks, seconds.
    pub min_gap: f64,
}

impl Default for AutoZoomOptions {
    fn default() -> Self {
        Self {
            max_scale: 2.4,
            padding: 0.12,
            min_gap: 2.0,
        }
    }
}

/// Options for cursor smoothing.
#[derive(Clone, Debug)]
pub struct CursorOptions {
    /// Spring stiffness.
    pub stiffness: f64,
    /// Spring damping.
    pub damping: f64,
    /// Seconds without input before the cursor fades out.
    pub idle_hide: f64,
    /// Clip the cursor is mapped through, when it belongs to a screen recording.
    pub clip_id: Option<ClipId>,
}

impl Default for CursorOptions {
    fn default() -> Self {
        Self {
            stiffness: 240.0,
            damping: 26.0,
            idle_hide: 2.0,
            clip_id: None,
        }
    }
}

/// Plans zoom blocks and a sampled camera from input telemetry.
#[must_use]
pub fn plan_auto_zoom(track: &TelemetryTrack, options: &AutoZoomOptions) -> ZoomPlan {
    let _ = (track, options);
    unimplemented!("T1.2a implements auto-zoom planning")
}

/// Maps zoom blocks authored in source time onto one timeline clip.
#[must_use]
pub fn zoom_segments_for_clip(segments: &[ZoomSegment], clip: &Clip) -> Vec<ZoomSegment> {
    let _ = (segments, clip);
    unimplemented!("T1.2a implements zoom remapping")
}

/// Applies a zoom plan to a project, returning the project unchanged when nothing moves.
#[must_use]
pub fn apply_auto_zoom_to_project(project: &Project, clip_id: &ClipId, plan: &ZoomPlan) -> Project {
    let _ = (project, clip_id, plan);
    unimplemented!("T1.2a implements zoom application")
}

/// Samples the camera at a source time into `out` without allocating.
pub fn camera_at(plan: &ZoomPlan, time: f64, out: &mut CameraState) {
    let _ = (plan, time, out);
    unimplemented!("T1.2a implements camera sampling")
}

/// Builds a smoothed cursor path from telemetry.
#[must_use]
pub fn build_cursor_path(track: &TelemetryTrack, options: &CursorOptions) -> CursorPath {
    let _ = (track, options);
    unimplemented!("T1.2a implements cursor smoothing")
}

/// Samples a cursor path into `out` without allocating.
pub fn sample_cursor(path: &CursorPath, time: f64, out: &mut CursorSample) {
    let _ = (path, time, out);
    unimplemented!("T1.2a implements cursor sampling")
}

/// Resolved cursor overlay ready for the compositor.
#[derive(Clone, Debug)]
pub struct CursorOverlay {
    path: CursorPath,
    options: CursorOptions,
    out: CursorOverlaySample,
}

impl CursorOverlay {
    /// Creates an overlay from a smoothed path.
    #[must_use]
    pub fn new(path: CursorPath, options: CursorOptions) -> Self {
        Self {
            path,
            options,
            out: CursorOverlaySample::default(),
        }
    }

    /// Samples the overlay for a timeline time, reusing the internal output buffer.
    pub fn sample(&mut self, time: f64) -> &CursorOverlaySample {
        let _ = time;
        unimplemented!("T1.2a implements cursor overlay sampling")
    }

    /// Returns the clip the normalized position belongs to.
    #[must_use]
    pub fn clip_id(&self) -> Option<&ClipId> {
        self.options.clip_id.as_ref()
    }

    /// Borrows the smoothed path this overlay samples.
    #[must_use]
    pub fn path(&self) -> &CursorPath {
        &self.path
    }

    /// Borrows the last sampled frame.
    #[must_use]
    pub fn output(&self) -> &CursorOverlaySample {
        &self.out
    }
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

/// Re-exported document types used by callers that only import this crate.
pub mod types {
    pub use crate::{
        Bounds, CameraKeyframe, CameraPose, CameraSpotlightState, CameraState, ClickEffect,
        CursorBlur, CursorOptions, CursorOverlaySample, CursorPath, CursorSample, Point,
        ReframeKeyframe, SpeechSpan, SpeedMap, SpeedSegment, ZoomPlan,
    };
    pub use ezdit_model::{
        CursorStyle, KeystrokeChip, KeystrokeKind, KeystrokeOverlayStyle, KeystrokePosition,
        ZoomEase, ZoomFocus, ZoomFocusMode, ZoomSegment, ZoomSpotlight,
    };
}
