//! Feeds compositor frames into Rune's preview surface.
//!
//! `ezdit-render` owns the GPU; Rune owns the window swapchain. One [`PreviewRenderer`] per
//! app builds a [`Scene`] from the project, renders it offscreen at the stage's real pixel size
//! and hands the BGRA bytes to [`crate::app::present_bgra`]. The renderer lives only on the UI
//! thread and is created lazily, so a project with no preview work never pays for a device.
//!
//! Frames come from the shared [`ezdit_media::MediaEngine`] through
//! [`CombinedSource`]: registered media (imports, recordings, opened bundles)
//! decodes through FFmpeg, while clips that carry no `mediaId` fall back to
//! `ezdit-media`'s procedural demo frames.

use std::collections::HashMap;
use std::hash::{Hash, Hasher};
use std::sync::Arc;
use std::time::Instant;

use ezdit_autoedit::{CameraState, CursorPath, ZoomPlan, camera_at};
use ezdit_core::{AssetId, Viewport};
use ezdit_media::demo::DemoFrameSource;
use ezdit_media::{FramePixels, MediaEngine};
use ezdit_model::Project;
use ezdit_render::{
    CaptionTheme, Compositor, FrameRef, FrameSource, GpuContext, OffscreenTarget, Overlays,
    RenderError, RenderOptions,
};
use ezdit_scene::{BuildSceneOptions, Camera, SceneBuilder, ZoomSpotlightSample};
use rune::NativeSurface;

/// A lazily created preview compositor.
#[derive(Default)]
pub struct PreviewRenderer {
    gpu: Option<GpuContext>,
    compositor: Option<Compositor>,
    target: Option<OffscreenTarget>,
    builder: Option<SceneBuilder>,
    source: CombinedSource,
    project_epoch: usize,
    zoom_plan: ZoomPlan,
    camera_state: CameraState,
    size: (u32, u32),
    frame_id: u64,
    /// Last render error, already phrased for a status line.
    pub error: Option<String>,
    /// Compositor plus readback cost of the last frame, in milliseconds.
    pub last_frame_ms: f64,
    /// Frames presented since start.
    pub frames: u64,
}

impl PreviewRenderer {
    /// Returns a renderer with no GPU resources until the first frame.
    #[must_use]
    pub fn new() -> Self {
        Self::default()
    }

    /// True once a device and compositor were created.
    #[cfg(test)]
    #[must_use]
    pub fn ready(&self) -> bool {
        self.compositor.is_some()
    }

    /// Wires the shared media engine as the real frame source.
    ///
    /// Demo clips keep their procedural frames; anything the engine has
    /// registered (imported, recorded or opened from a bundle) decodes
    /// through FFmpeg.
    pub fn set_media_engine(&mut self, engine: Arc<MediaEngine>) {
        self.source.engine = Some(engine);
        self.source.frames.clear();
    }

    /// Whether a real media engine is wired in.
    #[must_use]
    pub fn has_media_engine(&self) -> bool {
        self.source.engine.is_some()
    }

    fn ensure(&mut self) -> Result<(), RenderError> {
        if self.compositor.is_some() {
            return Ok(());
        }
        let gpu = match GpuContext::new() {
            Ok(gpu) => gpu,
            Err(primary) => GpuContext::new_software().map_err(|_| primary)?,
        };
        tracing::info!(adapter = %gpu.summary, "preview compositor ready");
        let (device, queue) = gpu.parts();
        self.compositor = Some(Compositor::new(device, queue));
        self.gpu = Some(gpu);
        Ok(())
    }

    fn resize(&mut self, width: u32, height: u32) -> Result<(), RenderError> {
        if self.size == (width, height) && self.target.is_some() {
            return Ok(());
        }
        let Some(compositor) = self.compositor.as_mut() else {
            return Err(RenderError::DeviceLost);
        };
        compositor.resize(width, height)?;
        let Some(gpu) = self.gpu.as_ref() else {
            return Err(RenderError::DeviceLost);
        };
        self.target = Some(OffscreenTarget::new(
            &gpu.device,
            width,
            height,
            rune_image_format(),
        )?);
        self.size = (width, height);
        Ok(())
    }

    /// Renders one frame and presents it on `surface`.
    ///
    /// `pixels` is the compositor target size from
    /// [`ViewportState::render_size`](super::viewport::ViewportState::render_size). Returns the
    /// frame time in milliseconds.
    pub fn render(
        &mut self,
        project: &Project,
        time: f64,
        pixels: [u32; 2],
        viewport: Option<Viewport>,
        surface: &NativeSurface,
    ) -> Result<f64, String> {
        let started = Instant::now();
        let width = pixels[0].max(1);
        let height = pixels[1].max(1);
        self.ensure().map_err(render_error)?;
        self.resize(width, height).map_err(render_error)?;

        let epoch = project as *const Project as usize;
        if !self.source.demo_ready {
            self.source.demo = Some(DemoFrameSource::new(project));
            self.source.demo_ready = true;
        } else if self.project_epoch != epoch {
            if let Some(demo) = self.source.demo.as_mut() {
                demo.update(project);
            }
            self.source.frames.clear();
        }
        if self.project_epoch != epoch {
            self.zoom_plan = ZoomPlan {
                segments: project.zooms.clone().unwrap_or_default(),
                keyframes: Vec::new(),
                duration: project.duration(),
                cursor: CursorPath::default(),
            };
        }
        self.project_epoch = epoch;

        if self.builder.is_none() {
            self.builder = Some(SceneBuilder::new(
                project.canvas.width.max(1),
                project.canvas.height.max(1),
            ));
        }
        // The preview passes its effective Fit/Fill/zoom viewport in target pixels; tests and
        // other callers get the plain "composition fills the target" default.
        let scale = f64::from(width) / f64::from(project.canvas.width.max(1));
        let viewport = viewport.unwrap_or(Viewport {
            offset_x: 0.0,
            offset_y: 0.0,
            scale,
        });

        let canvas_width = f64::from(project.canvas.width.max(1));
        let canvas_height = f64::from(project.canvas.height.max(1));
        // Same camera and spotlight resolution the exporter uses, so preview zooms match the
        // final render frame for frame.
        camera_at(&self.zoom_plan, time, &mut self.camera_state);
        let zoomed = self.camera_state.scale > 1.0001;
        let camera = zoomed.then_some(Camera {
            scale: self.camera_state.scale,
            center_x: self.camera_state.cx * canvas_width,
            center_y: self.camera_state.cy * canvas_height,
            velocity_x: 0.0,
            velocity_y: 0.0,
            velocity_scale: 0.0,
        });
        let spotlight =
            (self.camera_state.spotlight.intensity > 0.0).then_some(ZoomSpotlightSample {
                intensity: self.camera_state.spotlight.intensity,
                radius: self.camera_state.spotlight.radius,
                feather: self.camera_state.spotlight.feather,
            });
        let build_options = BuildSceneOptions {
            camera,
            use_keyframe_camera: !zoomed,
            spotlight,
        };
        let overlays = Overlays {
            captions: &project.captions,
            caption_theme: CaptionTheme::default(),
            keystrokes: project.keystrokes.as_deref().unwrap_or(&[]),
            keystroke_style: project.keystroke_style.as_ref(),
            blurs: project.blurs.as_deref().unwrap_or(&[]),
            canvas_width,
            canvas_height,
        };
        let options = RenderOptions {
            viewport: Some(viewport),
            captions: true,
            keystrokes: true,
            overlays: Some(&overlays),
            fps: project.canvas.fps.max(1.0),
            ..RenderOptions::default()
        };

        let size = self.size;
        let frame_id = self.frame_id;
        profiling::scope!("ezdit.scene_build");
        let scene = {
            let Some(builder) = self.builder.as_mut() else {
                return Err("The preview scene builder is not ready.".to_string());
            };
            builder.build(project, time, &build_options)
        };
        // Decode this frame's layers through the real engine first; demo
        // clips resolve to the procedural fixtures inside `prepare`.
        self.source.prepare_scene(scene);
        let Some(compositor) = self.compositor.as_mut() else {
            return Err("The preview compositor is not ready.".to_string());
        };
        let Some(target) = self.target.as_ref() else {
            return Err("The preview target is not ready.".to_string());
        };
        compositor
            .render(scene, &self.source, &options, &target.render_target())
            .map_err(render_error)?;

        let Some(gpu) = self.gpu.as_ref() else {
            return Err("The preview device is not ready.".to_string());
        };
        let bgra = target.read_rgba(&gpu.device, &gpu.queue);
        // `Bgra8Unorm` memory order is B, G, R, A on every backend, which is exactly what
        // Rune's `Format::Bgra` surface import expects: no channel swap and no shift.
        crate::app::present_bgra(surface, size.0, size.1, bgra, frame_id).map_err(|error| {
            self.error = Some(error.clone());
            tracing::error!(%error, "preview present failed");
            error
        })?;
        self.frame_id = frame_id.wrapping_add(1);
        self.frames = self.frames.saturating_add(1);
        let millis = started.elapsed().as_secs_f64() * 1000.0;
        self.last_frame_ms = millis;
        self.error = None;
        Ok(millis)
    }
}

fn render_error(error: RenderError) -> String {
    error.to_string()
}

/// The target format Rune's surface imports on every platform.
///
/// The compositor works in display-encoded (sRGB-ish) values, so the target must stay
/// **non-sRGB**: an `*Srgb` target would gamma-encode the already-encoded scene, which is what
/// made previews look pale and washed out. `Bgra8Unorm` also matches Rune's `Format::Bgra`
/// bytes one-to-one.
fn rune_image_format() -> rune::wgpu::TextureFormat {
    rune::wgpu::TextureFormat::Bgra8Unorm
}

/// One prepared preview frame, owned by the renderer between prepare and draw.
///
/// Pixels are shared with the media engine's cache, so keeping a frame between ticks never
/// copies a 1080p buffer or blocks on a decode.
struct PreparedFrame {
    width: u32,
    height: u32,
    timestamp: f64,
    pixels: Arc<FramePixels>,
}

/// The preview's frame source: real media through the media engine, demo
/// fixtures for resume-clip placeholders.
///
/// [`CombinedSource::prepare_scene`] asks the engine for the current frame without blocking. The
/// engine returns the latest decoded RGBA frame (or `None` before the first one) and schedules
/// decoding on its own pump, so the UI thread never waits on FFmpeg.
#[derive(Default)]
struct CombinedSource {
    engine: Option<Arc<MediaEngine>>,
    demo: Option<DemoFrameSource>,
    demo_ready: bool,
    frames: HashMap<AssetId, PreparedFrame>,
}

impl CombinedSource {
    fn prepare_scene(&mut self, scene: &ezdit_scene::Scene) {
        // Keep the cache to the current frame's layers; a scrub session would otherwise grow it
        // without bound.
        let mut wanted = std::collections::HashSet::new();
        if let Some(asset) = scene.background.asset_id.as_ref() {
            wanted.insert(asset.clone());
        }
        for layer in scene.active_layers() {
            wanted.insert(layer.asset_id.clone());
        }
        self.frames.retain(|asset, _| wanted.contains(asset));

        if let Some(asset) = scene.background.asset_id.as_ref() {
            self.prepare(asset, scene.background.source_time);
        }
        for layer in scene.active_layers() {
            self.prepare(&layer.asset_id, layer.source_time);
        }
    }

    fn prepare(&mut self, asset: &AssetId, source_time: f64) {
        // Real media first: anything the engine has registered decodes in the background.
        if let Some(engine) = self.engine.as_ref()
            && engine.asset_metadata(asset).is_some()
        {
            if let Ok(Some(lease)) = engine.preview_frame(asset, source_time) {
                let (width, height) = lease.size();
                let replace = self.frames.get(asset).is_none_or(|existing| {
                    (existing.timestamp - lease.timestamp).abs() > 1e-6
                        || existing.width != width
                        || existing.height != height
                });
                if replace {
                    self.frames.insert(
                        asset.clone(),
                        PreparedFrame {
                            width,
                            height,
                            timestamp: lease.timestamp,
                            pixels: Arc::clone(&lease.pixels),
                        },
                    );
                }
            }
            return;
        }
        // Demo clips (no mediaId) keep their procedural fixtures.
        if self.frames.contains_key(asset) {
            return;
        }
        if let Some(demo) = self.demo.as_ref()
            && let Some(frame) = demo.get_frame(asset)
        {
            self.frames.insert(
                asset.clone(),
                PreparedFrame {
                    width: frame.width,
                    height: frame.height,
                    timestamp: 0.0,
                    pixels: Arc::new(FramePixels::Rgba8 {
                        width: frame.width,
                        height: frame.height,
                        pixels: frame.pixels.clone(),
                    }),
                },
            );
        }
    }
}

impl FrameSource for CombinedSource {
    fn frame<'a>(&'a self, asset: &AssetId, source_time: f64) -> Option<FrameRef<'a>> {
        let _ = source_time;
        let prepared = self.frames.get(asset)?;
        match prepared.pixels.as_ref() {
            FramePixels::Rgba8 {
                width,
                height,
                pixels,
            } => Some(FrameRef::rgba(pixels, *width, *height)),
            FramePixels::Nv12 {
                width,
                height,
                y,
                uv,
            } => Some(FrameRef::nv12(y, uv, *width, *height)),
        }
    }

    fn frame_key(&self, asset: &AssetId, source_time: f64) -> Option<u64> {
        let _ = source_time;
        let prepared = self.frames.get(asset)?;
        let mut hasher = std::collections::hash_map::DefaultHasher::new();
        asset.hash(&mut hasher);
        #[allow(clippy::cast_possible_truncation)]
        let micros = (prepared.timestamp.max(0.0) * 1_000_000.0).round() as i64;
        micros.hash(&mut hasher);
        prepared.width.hash(&mut hasher);
        prepared.height.hash(&mut hasher);
        Some(hasher.finish())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use ezdit_model::{ClipId, ClipKind, ProjectId, Store};
    use rune::native_surface::Format;

    fn store() -> Store {
        let mut project = Project::blank(ProjectId::from("preview-test"), "Preview test");
        project.tracks = vec![ezdit_model::Track {
            id: ezdit_model::TrackId::from("track-screen"),
            kind: ezdit_model::TrackKind::Video,
            name: "Screen".to_string(),
            muted: false,
            locked: false,
            clips: vec![ezdit_model::Clip {
                id: ClipId::from("clip-screen"),
                name: "Screen".to_string(),
                kind: ClipKind::Screen,
                start: 0.0,
                duration: 4.0,
                source_in: 0.0,
                media_id: None,
                transform: ezdit_model::Transform {
                    x: 160.0,
                    y: 90.0,
                    width: 1600.0,
                    height: 900.0,
                    ..ezdit_model::Transform::default()
                },
                keyframes: Default::default(),
                volume: 1.0,
                fade_in: 0.0,
                fade_out: 0.0,
                video_fade_in: 0.0,
                video_fade_out: 0.0,
                crossfade: None,
                muted: false,
                effects: Default::default(),
                shadow: None,
                crop: None,
                mask: None,
                frame: None,
                extra: Default::default(),
            }],
            extra: Default::default(),
        }];
        Store::new(project)
    }

    #[test]
    fn renders_a_demo_frame_onto_the_surface() {
        let store = store();
        let surface = rune::NativeSurface::new();
        let mut renderer = PreviewRenderer::new();
        let millis = renderer
            .render(store.project(), 0.0, [640, 360], None, &surface)
            .expect("the demo scene renders");
        assert!(millis.is_finite());
        assert!(renderer.ready());
        assert!(renderer.error.is_none());
        let latest = surface.latest().expect("a frame was presented");
        assert_eq!(latest.format, Format::Bgra);
        assert!(latest.size[0] >= 640);
    }

    #[test]
    fn solid_background_keeps_exact_bgra_channels() {
        let mut project = Project::blank(ProjectId::from("colour"), "Colour");
        project.tracks.clear();
        project.background.kind = ezdit_model::BackgroundType::Color;
        project.background.from = "#336699".to_string();
        let store = Store::new(project);
        let surface = rune::NativeSurface::new();
        let mut renderer = PreviewRenderer::new();
        renderer
            .render(store.project(), 0.0, [64, 64], None, &surface)
            .expect("a solid background renders");

        let latest = surface.latest().expect("a frame was presented");
        assert_eq!(latest.format, Format::Bgra);
        let gpu = renderer.gpu.as_ref().expect("the device is ready");
        let target = renderer.target.as_ref().expect("the target is ready");
        let bytes = target.read_rgba(&gpu.device, &gpu.queue);
        let centre = (32 * 64 + 32) * 4;
        // #336699 is R=0x33 G=0x66 B=0x99. A non-sRGB target leaves the display-encoded
        // values untouched, so the byte order in memory is exactly BGRA.
        assert_eq!(&bytes[centre..centre + 4], [0x99, 0x66, 0x33, 0xff]);
    }

    #[test]
    fn demo_scene_renders_at_sixty_fps_on_average() {
        let store = store();
        let surface = rune::NativeSurface::new();
        let mut renderer = PreviewRenderer::new();
        // Warm up shader compilation and texture uploads.
        for step in 0..3 {
            renderer
                .render(
                    store.project(),
                    f64::from(step) * 0.016,
                    [960, 540],
                    None,
                    &surface,
                )
                .expect("warm-up frame");
        }
        let frames = 24;
        let started = Instant::now();
        for step in 0..frames {
            renderer
                .render(
                    store.project(),
                    f64::from(step) * 1.0 / 60.0,
                    [960, 540],
                    None,
                    &surface,
                )
                .expect("steady frame");
        }
        let average = started.elapsed().as_secs_f64() * 1000.0 / f64::from(frames);
        // Debug builds run the compositor unoptimised; the release budget is the card's 16.6 ms.
        let budget = if cfg!(debug_assertions) { 60.0 } else { 16.6 };
        assert!(
            average < budget,
            "average frame took {average:.2} ms, budget {budget:.1} ms"
        );
    }
}
