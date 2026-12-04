#![forbid(unsafe_code)]

//! Pure scene description shared by the preview and the exporter.
//!
//! The compositor never reads the project or the wall clock: [`SceneBuilder`] resolves clips,
//! transforms, camera, mask morphs, fades and prepared backgrounds for one timeline time, and the
//! same [`Scene`] feeds preview and export. This guarantees the WYSIWYG invariant.
//!
//! The renderer consumes this crate; this crate never depends on `wgpu` or any platform API.

use ezdit_core::{AssetId, ClipId, CursorShape, Viewport};
use ezdit_model::{BackgroundType, Clip, CursorStyle, Project};

/// Screen-space camera driven by timeline keyframes or auto-edit zoom blocks.
#[allow(missing_docs)]
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Camera {
    pub scale: f64,
    pub center_x: f64,
    pub center_y: f64,
    pub velocity_x: f64,
    pub velocity_y: f64,
    pub velocity_scale: f64,
}

impl Default for Camera {
    fn default() -> Self {
        Self::identity()
    }
}

impl Camera {
    /// Returns the neutral 1× camera centred on a point.
    #[must_use]
    pub fn identity() -> Self {
        Self {
            scale: 1.0,
            center_x: 0.0,
            center_y: 0.0,
            velocity_x: 0.0,
            velocity_y: 0.0,
            velocity_scale: 0.0,
        }
    }

    /// Returns the neutral 1× camera centred on the canvas.
    #[must_use]
    pub fn centered(width: f64, height: f64) -> Self {
        Self {
            center_x: width * 0.5,
            center_y: height * 0.5,
            ..Self::identity()
        }
    }
}

/// Project-space placement of one visible clip after transform and camera.
#[allow(missing_docs)]
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct ClipPlacement {
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
    pub rotation: f64,
    pub radius: f64,
    pub opacity: f64,
}

/// One visible layer in the scene.
#[allow(missing_docs)]
#[derive(Clone, Debug, PartialEq)]
pub struct SceneLayer {
    pub id: ClipId,
    pub asset_id: AssetId,
    pub source_time: f64,
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
    pub rotation: f64,
    pub radius: f64,
    pub opacity: f64,
    pub crop_x: f64,
    pub crop_y: f64,
    pub crop_width: f64,
    pub crop_height: f64,
    pub shadow_opacity: f64,
    pub shadow_blur: f64,
    pub shadow_offset_y: f64,
    pub mask_kind: u8,
    pub mask_next_kind: u8,
    pub mask_morph: f64,
    pub mask_radius: f64,
    pub mask_feather: f64,
    pub border_width: f64,
    pub border_color: String,
    pub frame: u8,
    pub frame_pad: f64,
    pub frame_color: String,
    pub matte: bool,
    pub matte_softness: f64,
    pub cursor_style: CursorStyle,
    pub cursor_size: f64,
}

/// Background resolved for one frame.
#[allow(missing_docs)]
#[derive(Clone, Debug, PartialEq)]
pub struct SceneBackground {
    pub kind: BackgroundType,
    pub from: String,
    pub to: String,
    pub angle: f64,
    pub preset: i32,
    pub radial: bool,
    pub asset_id: Option<AssetId>,
    pub source_time: f64,
    pub blur: f64,
}

/// Dimmed surround while a zoom is active.
#[allow(missing_docs)]
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct SceneSpotlight {
    pub enabled: bool,
    pub center_x: f64,
    pub center_y: f64,
    pub radius: f64,
    pub feather: f64,
    pub dim: f64,
}

/// Everything the compositor needs for one frame.
#[allow(missing_docs)]
#[derive(Clone, Debug, PartialEq)]
pub struct Scene {
    pub width: u32,
    pub height: u32,
    pub time: f64,
    pub background: SceneBackground,
    pub layers: Vec<SceneLayer>,
    pub layer_count: usize,
    pub blackout: f64,
    pub motion_blur: f64,
    pub cursor_enabled: bool,
    pub camera: Camera,
    pub spotlight: SceneSpotlight,
}

/// One frame of synthetic cursor data.
#[allow(missing_docs)]
#[derive(Clone, Debug, PartialEq)]
pub struct RenderCursor {
    pub x: f64,
    pub y: f64,
    pub clip_id: Option<ClipId>,
    pub force: bool,
    pub visible: bool,
    pub opacity: f64,
    pub style: CursorStyle,
    pub shape: CursorShape,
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

impl Default for RenderCursor {
    fn default() -> Self {
        Self {
            x: 0.0,
            y: 0.0,
            clip_id: None,
            force: false,
            visible: true,
            opacity: 1.0,
            style: CursorStyle::Precise,
            shape: CursorShape::Arrow,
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

/// A low-resolution person alpha mask produced by the matte pipeline.
#[derive(Clone, Debug, PartialEq)]
pub struct MatteFrame {
    /// Mask width in pixels.
    pub width: u32,
    /// Mask height in pixels.
    pub height: u32,
    /// Row-major alpha values in `0..255`.
    pub alpha: Vec<u8>,
}

/// Synchronous mask lookup used by the compositor.
///
/// `source_time` is already in source-media seconds. Return `None` while the mask is not ready;
/// the layer renders unmasked instead of stalling.
pub trait MatteSource: Send + Sync {
    /// Returns the prepared mask for a clip at a source time.
    fn matte(&self, clip_id: &ClipId, source_time: f64) -> Option<&MatteFrame>;
}

/// Options for one scene build.
#[derive(Clone, Debug)]
pub struct BuildSceneOptions {
    /// Explicit camera; overrides zooms and clip keyframes when present.
    pub camera: Option<Camera>,
    /// Set to `false` to ignore clip keyframe cameras.
    pub use_keyframe_camera: bool,
}

impl Default for BuildSceneOptions {
    fn default() -> Self {
        Self {
            camera: None,
            use_keyframe_camera: true,
        }
    }
}

/// Reusable, allocation-stable scene builder.
///
/// Keep one builder per preview and one per export run. [`SceneBuilder::build`] reuses the layer
/// pool, so steady-state frames do not allocate.
pub struct SceneBuilder {
    scene: Scene,
}

impl SceneBuilder {
    /// Creates a builder sized for a project canvas.
    #[must_use]
    pub fn new(width: u32, height: u32) -> Self {
        Self {
            scene: Scene {
                width,
                height,
                time: 0.0,
                background: SceneBackground {
                    kind: BackgroundType::Gradient,
                    from: String::new(),
                    to: String::new(),
                    angle: 135.0,
                    preset: -1,
                    radial: false,
                    asset_id: None,
                    source_time: 0.0,
                    blur: 0.0,
                },
                layers: Vec::with_capacity(8),
                layer_count: 0,
                blackout: 0.0,
                motion_blur: 0.0,
                cursor_enabled: false,
                camera: Camera::identity(),
                spotlight: SceneSpotlight::default(),
            },
        }
    }

    /// Resizes the canvas and clears the layer pool.
    pub fn resize(&mut self, width: u32, height: u32) {
        self.scene.width = width;
        self.scene.height = height;
        self.scene.layers.clear();
        self.scene.layer_count = 0;
    }

    /// Builds the scene for one timeline time.
    pub fn build(&mut self, project: &Project, time: f64, options: &BuildSceneOptions) -> &Scene {
        let _ = (project, time, options);
        unimplemented!("T1.4 implements the scene builder")
    }

    /// Borrows the last built scene.
    #[must_use]
    pub fn scene(&self) -> &Scene {
        &self.scene
    }
}

/// Builds a scene without keeping the builder around. Used by export and thumbnails.
pub fn build_scene(project: &Project, time: f64, options: &BuildSceneOptions) -> Scene {
    let mut builder = SceneBuilder::new(project.canvas.width, project.canvas.height);
    builder.build(project, time, options).clone()
}

/// Finds the scene layer for a clip id.
#[must_use]
pub fn find_scene_layer<'a>(scene: &'a Scene, clip_id: &ClipId) -> Option<&'a SceneLayer> {
    scene.layers.iter().find(|layer| &layer.id == clip_id)
}

/// Writes the placed rectangle for a clip into `out`, for selection handles and snapping.
pub fn write_clip_placement(
    clip: &Clip,
    time: f64,
    camera: &Camera,
    out: &mut ClipPlacement,
) -> bool {
    let _ = (clip, time, camera, out);
    unimplemented!("T1.4 implements clip placement")
}

/// Deterministic render math used by both the scene builder and the compositor.
pub mod math {
    use super::{Camera, Viewport};

    /// Clamps a normalized crop rectangle and returns `(x, y, width, height)`.
    #[must_use]
    pub fn clamp_crop(x: f64, y: f64, width: f64, height: f64) -> (f64, f64, f64, f64) {
        let x = x.clamp(0.0, 1.0);
        let y = y.clamp(0.0, 1.0);
        let width = width.clamp(0.0, 1.0 - x);
        let height = height.clamp(0.0, 1.0 - y);
        (x, y, width, height)
    }

    /// Returns `true` when a source time is covered by a clip.
    #[must_use]
    pub fn clip_is_visible(start: f64, duration: f64, time: f64) -> bool {
        time >= start && time < start + duration && duration > 0.0
    }

    /// Maps a project point through the camera into canvas pixels.
    #[must_use]
    pub fn project_to_screen(
        x: f64,
        y: f64,
        camera: &Camera,
        width: u32,
        height: u32,
        viewport: &Viewport,
    ) -> (f64, f64) {
        let half_width = f64::from(width) * 0.5;
        let half_height = f64::from(height) * 0.5;
        let scale = camera.scale.max(f64::EPSILON);
        let mapped_x = (x - camera.center_x) * scale + half_width;
        let mapped_y = (y - camera.center_y) * scale + half_height;
        let canvas_x = viewport.offset_x + mapped_x * viewport.scale;
        let canvas_y = viewport.offset_y + mapped_y * viewport.scale;
        (canvas_x, canvas_y)
    }

    /// Returns the inset applied by the background padding control, in project pixels.
    #[must_use]
    pub fn padding_inset(padding: f64, width: u32, height: u32) -> (f64, f64) {
        let padding = padding.clamp(0.0, 100.0) / 100.0 * 0.4;
        (f64::from(width) * padding, f64::from(height) * padding)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn crop_clamps_into_the_unit_square() {
        assert_eq!(math::clamp_crop(0.5, 0.5, 0.9, 0.9), (0.5, 0.5, 0.5, 0.5));
        assert_eq!(math::clamp_crop(-1.0, 2.0, 4.0, 4.0), (0.0, 1.0, 1.0, 0.0));
    }

    #[test]
    fn visibility_is_half_open() {
        assert!(math::clip_is_visible(1.0, 2.0, 1.0));
        assert!(math::clip_is_visible(1.0, 2.0, 2.999));
        assert!(!math::clip_is_visible(1.0, 2.0, 3.0));
        assert!(!math::clip_is_visible(1.0, 0.0, 1.0));
    }
}
