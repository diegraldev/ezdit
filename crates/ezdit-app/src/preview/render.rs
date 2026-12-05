//! Feeds compositor frames into Rune's preview surface.
//!
//! `ezdit-render` owns the GPU; Rune owns the window swapchain. One [`PreviewRenderer`] per
//! app builds a [`Scene`] from the project, renders it offscreen at the stage's real pixel size
//! and hands the BGRA bytes to [`crate::app::present_bgra`]. The renderer lives only on the UI
//! thread and is created lazily, so a project with no preview work never pays for a device.
//!
//! Real media frames arrive through the same [`FrameSource`] seam; until the media engine is
//! wired into the shell this module adapts `ezdit-media`'s procedural demo frames.

use std::hash::{Hash, Hasher};
use std::time::Instant;

use ezdit_core::{AssetId, Viewport};
use ezdit_media::demo::DemoFrameSource;
use ezdit_model::Project;
use ezdit_render::{
    Compositor, FrameRef, FrameSource, GpuContext, OffscreenTarget, RenderError, RenderOptions,
};
use ezdit_scene::{BuildSceneOptions, SceneBuilder};
use rune::NativeSurface;

/// A lazily created preview compositor.
#[derive(Default)]
pub struct PreviewRenderer {
    gpu: Option<GpuContext>,
    compositor: Option<Compositor>,
    target: Option<OffscreenTarget>,
    builder: Option<SceneBuilder>,
    demo: Option<DemoSource>,
    project_epoch: usize,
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
        surface: &NativeSurface,
    ) -> Result<f64, String> {
        let started = Instant::now();
        let width = pixels[0].max(1);
        let height = pixels[1].max(1);
        self.ensure().map_err(render_error)?;
        self.resize(width, height).map_err(render_error)?;

        let epoch = project as *const Project as usize;
        if self.demo.is_none() {
            self.demo = Some(DemoSource(DemoFrameSource::new(project)));
        } else if self.project_epoch != epoch
            && let Some(demo) = self.demo.as_mut()
        {
            demo.0.update(project);
        }
        self.project_epoch = epoch;

        if self.builder.is_none() {
            self.builder = Some(SceneBuilder::new(
                project.canvas.width.max(1),
                project.canvas.height.max(1),
            ));
        }
        let scale = f64::from(width) / f64::from(project.canvas.width.max(1));
        let options = RenderOptions {
            viewport: Some(Viewport {
                offset_x: 0.0,
                offset_y: 0.0,
                scale,
            }),
            captions: false,
            keystrokes: false,
            ..RenderOptions::default()
        };

        let size = self.size;
        let frame_id = self.frame_id;
        let Some(compositor) = self.compositor.as_mut() else {
            return Err("The preview compositor is not ready.".to_string());
        };
        let Some(builder) = self.builder.as_mut() else {
            return Err("The preview scene builder is not ready.".to_string());
        };
        let Some(demo) = self.demo.as_ref() else {
            return Err("The preview frame source is not ready.".to_string());
        };
        let Some(target) = self.target.as_ref() else {
            return Err("The preview target is not ready.".to_string());
        };
        profiling::scope!("ezdit.scene_build");
        let scene = builder.build(project, time, &BuildSceneOptions::default());
        compositor
            .render(scene, demo, &options, &target.render_target())
            .map_err(render_error)?;

        let Some(gpu) = self.gpu.as_ref() else {
            return Err("The preview device is not ready.".to_string());
        };
        let bgra = target.read_rgba(&gpu.device, &gpu.queue);
        // The compositor target is BGRA; Rune's surface expects BGRA too, so no channel swap.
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
fn rune_image_format() -> rune::wgpu::TextureFormat {
    rune::wgpu::TextureFormat::Bgra8UnormSrgb
}

/// Adapts the procedural media fixtures to the renderer's [`FrameSource`] seam.
struct DemoSource(DemoFrameSource);

impl FrameSource for DemoSource {
    fn frame<'a>(&'a self, asset: &AssetId, _source_time: f64) -> Option<FrameRef<'a>> {
        self.0
            .get_frame(asset)
            .map(|frame| FrameRef::rgba(&frame.pixels, frame.width, frame.height))
    }

    fn frame_key(&self, asset: &AssetId, _source_time: f64) -> Option<u64> {
        let key = self.0.frame_key(asset)?;
        let mut hasher = std::collections::hash_map::DefaultHasher::new();
        key.hash(&mut hasher);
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
            .render(store.project(), 0.0, [640, 360], &surface)
            .expect("the demo scene renders");
        assert!(millis.is_finite());
        assert!(renderer.ready());
        assert!(renderer.error.is_none());
        let latest = surface.latest().expect("a frame was presented");
        assert_eq!(latest.format, Format::Bgra);
        assert!(latest.size[0] >= 640);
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
