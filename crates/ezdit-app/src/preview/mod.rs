//! The preview workstream: stage viewport, selection overlay and compositor feed.
//!
//! [`overlay::stage`] is the element tree the shell embeds in the centre column. It draws the
//! Rune [`NativeSurface`](rune::NativeSurface) at the project aspect and layers direct
//! manipulation on top: crisp resize/rotate handles, snapping guides, marquee selection, inline
//! crop handles and blur-block editing.
//!
//! Gestures mutate the document through [`Store`] transactions: one pointer drag is exactly one
//! undo entry. All geometry is pure (`gesture`, `viewport`) and covered by headless tests; the
//! GPU path lives in `render`.

pub mod gesture;
pub mod overlay;
pub mod render;
pub mod viewport;

pub use overlay::stage;
pub use viewport::{FitMode, ViewportState};

use std::sync::Arc;

use ezdit_core::{Point, Rect, Viewport};
use ezdit_editor::preview_gestures::{self, SnapGuide};
use ezdit_model::{BlurBlockId, ClipId, CropRect, Project, Store, Transform};
use rune::{Key, KeyEvent, NativeSurface};

use crate::preview::render::PreviewRenderer;

/// Everything the preview owns between frames.
pub struct Preview {
    /// Fit, zoom, pan and adaptive quality.
    pub view: ViewportState,
    /// Selected clip ids, in selection order.
    pub selection: Vec<ClipId>,
    /// The live gesture, if the pointer is down.
    pub gesture: Option<gesture::Gesture>,
    /// Draw the inline crop frame for the single selection.
    pub crop_edit: bool,
    /// Aspect lock for clip resize.
    pub aspect_lock: bool,
    /// Draw and hit-test blur blocks.
    pub blur_edit: bool,
    /// The blur block being edited.
    pub selected_blur: Option<BlurBlockId>,
    /// Guides reported by the last gesture sample.
    pub guides: Vec<SnapGuide>,
    /// Marquee rectangle in project space.
    pub marquee: Option<Rect>,
    /// Human-readable renderer status, shown over the stage.
    pub status: Option<String>,
    /// The compositor feed.
    pub renderer: PreviewRenderer,
    dirty: bool,
    last_time: f64,
    /// Project snapshot rendered last, compared by pointer so any store edit (inspector,
    /// background, timeline, undo) marks the preview dirty on the very next poll.
    last_project: Option<Arc<Project>>,
    frame_avg_ms: f64,
    quality_frames: u32,
}

impl Preview {
    /// Creates the preview for a project canvas.
    #[must_use]
    pub fn new(canvas_width: f64, canvas_height: f64) -> Self {
        Self {
            view: ViewportState::new(canvas_width, canvas_height),
            selection: Vec::new(),
            gesture: None,
            crop_edit: false,
            aspect_lock: false,
            blur_edit: false,
            selected_blur: None,
            guides: Vec::new(),
            marquee: None,
            status: None,
            renderer: PreviewRenderer::new(),
            dirty: true,
            last_time: f64::NAN,
            last_project: None,
            frame_avg_ms: 0.0,
            quality_frames: 0,
        }
    }

    /// Records the laid-out stage size.
    pub fn layout(&mut self, width: f32, height: f32) {
        if self.view.layout(width, height) {
            self.dirty = true;
        }
    }

    /// Switches Fit/Fill from the shell's segmented control.
    pub fn set_fit(&mut self, index: usize) {
        self.view.set_fit(FitMode::from_index(index));
        self.dirty = true;
    }

    /// Marks the preview for a new compositor frame.
    pub fn request_render(&mut self) {
        self.dirty = true;
    }

    /// Converts the stage-space viewport into the compositor target's pixels.
    fn pixel_viewport(&self, pixels: [u32; 2]) -> Option<Viewport> {
        let stage_width = self.view.stage.width.max(1.0);
        let ratio = f64::from(pixels[0]) / stage_width;
        if !ratio.is_finite() || ratio <= 0.0 {
            return None;
        }
        let view = self.view.effective();
        Some(Viewport {
            offset_x: view.offset_x * ratio,
            offset_y: view.offset_y * ratio,
            scale: view.scale * ratio,
        })
    }

    /// Wires the shared media engine into the compositor feed.
    pub fn set_media_engine(&mut self, engine: std::sync::Arc<ezdit_media::MediaEngine>) {
        self.renderer.set_media_engine(engine);
        self.dirty = true;
    }

    /// Keeps the local selection in sync with the document store.
    pub fn sync_selection(&mut self, store: &Store) {
        if self.gesture.is_some() {
            return;
        }
        let stored = store.selected_clip().cloned();
        match stored {
            None => {
                if !self.selection.is_empty() {
                    self.selection.clear();
                }
            }
            Some(id) => {
                if !self.selection.contains(&id) {
                    self.selection = vec![id];
                }
            }
        }
    }

    /// Renders when the clock moved or the view changed.
    ///
    /// Returns `true` when the preview is animating, so the shell keeps polling.
    pub fn tick(&mut self, time: f64, store: &Store, surface: &NativeSurface, dpr: f64) -> bool {
        self.sync_selection(store);
        // Every store edit swaps the project `Arc`; identity is a cheap, exact revision check,
        // so background/inspector/timeline changes redraw in this same poll cycle.
        let project = store.project_arc();
        let project_changed = self
            .last_project
            .as_ref()
            .is_none_or(|last| !Arc::ptr_eq(last, &project));
        if project_changed {
            self.last_project = Some(project);
            self.dirty = true;
        }
        let time_changed = (time - self.last_time).abs() >= 1e-9;
        if !self.dirty && !time_changed {
            return false;
        }
        self.last_time = time;
        self.dirty = false;
        let pixels = self.view.render_size(dpr);
        let viewport = self.pixel_viewport(pixels);
        match self
            .renderer
            .render(store.project(), time, pixels, viewport, surface)
        {
            Ok(millis) => {
                self.status = None;
                self.frame_avg_ms = if self.frame_avg_ms > 0.0 {
                    self.frame_avg_ms * 0.9 + millis * 0.1
                } else {
                    millis
                };
                self.quality_frames = self.quality_frames.saturating_add(1);
                if self.quality_frames >= 90 {
                    if self.view.sample_frame(self.frame_avg_ms) {
                        self.dirty = true;
                    }
                    self.quality_frames = 0;
                }
            }
            Err(error) => {
                if self.status.as_deref() != Some(error.as_str()) {
                    tracing::error!(%error, "preview render failed");
                }
                self.status = Some(error);
            }
        }
        true
    }

    /// Handles preview-owned keys: Escape deselects, Delete removes, arrows nudge.
    ///
    /// Returns `true` when the key was consumed.
    pub fn handle_key(&mut self, event: &KeyEvent, store: &mut Store) -> bool {
        if event.mods.cmd || event.mods.ctrl || event.mods.alt || event.mods.logo {
            return false;
        }
        match &event.key {
            Key::Text(text) => {
                let center = Point::new(self.view.stage.width / 2.0, self.view.stage.height / 2.0);
                let changed = match text.as_str() {
                    "0" => {
                        self.view.reset();
                        true
                    }
                    "+" | "=" => self.view.zoom_at(center, 1.2),
                    "-" | "_" => self.view.zoom_at(center, 1.0 / 1.2),
                    _ => false,
                };
                if changed {
                    self.request_render();
                }
                changed
            }
            Key::Escape => {
                if self.selection.is_empty() {
                    return false;
                }
                self.selection.clear();
                self.crop_edit = false;
                self.selected_blur = None;
                store.select_clip(None);
                self.request_render();
                true
            }
            Key::Delete | Key::Backspace => {
                let ids = self.selection.clone();
                if ids.is_empty() {
                    return false;
                }
                let changed = store.execute(
                    "Delete clips",
                    Box::new(move |project| {
                        let mut changed = false;
                        for track in &mut project.tracks {
                            let before = track.clips.len();
                            track.clips.retain(|clip| !ids.contains(&clip.id));
                            changed |= track.clips.len() != before;
                        }
                        changed
                    }),
                );
                if changed {
                    self.selection.clear();
                    self.selected_blur = None;
                    store.select_clip(None);
                    self.request_render();
                }
                true
            }
            Key::Left | Key::Right | Key::Up | Key::Down => {
                if self.selection.is_empty() {
                    return false;
                }
                let step = if event.mods.shift { 10.0 } else { 1.0 };
                let (dx, dy) = match &event.key {
                    Key::Left => (-step, 0.0),
                    Key::Right => (step, 0.0),
                    Key::Up => (0.0, -step),
                    Key::Down => (0.0, step),
                    _ => (0.0, 0.0),
                };
                let drafts: Vec<(ClipId, Transform)> = self
                    .selection
                    .iter()
                    .filter_map(|id| store.project().find_clip(id))
                    .map(|clip| {
                        (
                            clip.id.clone(),
                            preview_gestures::sanitize_transform(
                                &preview_gestures::translate_transform(&clip.transform, dx, dy),
                            ),
                        )
                    })
                    .collect();
                if drafts.is_empty() {
                    return false;
                }
                store.begin_transaction("Nudge clips");
                apply_transforms(store, &drafts);
                store.commit_transaction();
                self.request_render();
                true
            }
            _ => false,
        }
    }
}

impl Default for Preview {
    fn default() -> Self {
        Self::new(1920.0, 1080.0)
    }
}

/// Applies a batch of transforms as one edit.
pub fn apply_transforms(store: &mut Store, drafts: &[(ClipId, Transform)]) -> bool {
    if drafts.is_empty() {
        return false;
    }
    let drafts = drafts.to_vec();
    store.execute(
        "Transform clips",
        Box::new(move |project| {
            let mut changed = false;
            for track in &mut project.tracks {
                for clip in &mut track.clips {
                    if let Some((_, transform)) = drafts.iter().find(|(id, _)| id == &clip.id)
                        && clip.transform != *transform
                    {
                        clip.transform = *transform;
                        changed = true;
                    }
                }
            }
            changed
        }),
    )
}

/// Applies one crop as an edit.
pub fn apply_crop(store: &mut Store, clip_id: &ClipId, crop: CropRect) -> bool {
    let clip_id = clip_id.clone();
    store.execute(
        "Crop clip",
        Box::new(move |project| {
            for track in &mut project.tracks {
                for clip in &mut track.clips {
                    if clip.id == clip_id && clip.crop != Some(crop) {
                        clip.crop = Some(crop);
                        return true;
                    }
                }
            }
            false
        }),
    )
}

/// Applies one blur-block edit.
pub fn apply_blur(store: &mut Store, block: ezdit_model::BlurBlock) -> bool {
    store.execute(
        "Edit blur",
        Box::new(move |project| {
            let Some(blocks) = project.blurs.as_mut() else {
                return false;
            };
            let Some(existing) = blocks.iter_mut().find(|candidate| candidate.id == block.id)
            else {
                return false;
            };
            if *existing == block {
                return false;
            }
            *existing = block;
            true
        }),
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    use ezdit_model::{Clip, ClipId, ClipKind, Project, ProjectId, Track, TrackId, TrackKind};

    fn store() -> Store {
        let mut project = Project::blank(ProjectId::from("preview-ops"), "Preview ops");
        project.tracks = vec![Track {
            id: TrackId::from("track"),
            kind: TrackKind::Video,
            name: "Screen".to_string(),
            muted: false,
            locked: false,
            clips: vec![Clip {
                id: ClipId::from("clip"),
                name: "Screen".to_string(),
                kind: ClipKind::Screen,
                start: 0.0,
                duration: 2.0,
                source_in: 0.0,
                media_id: None,
                transform: Transform {
                    x: 10.0,
                    y: 10.0,
                    width: 100.0,
                    height: 80.0,
                    ..Transform::default()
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
    fn transform_batches_are_one_undo_entry() {
        let mut store = store();
        let moved = Transform {
            x: 200.0,
            ..store
                .project()
                .find_clip(&ClipId::from("clip"))
                .unwrap()
                .transform
        };
        store.begin_transaction("Move clip");
        assert!(apply_transforms(
            &mut store,
            &[(ClipId::from("clip"), moved)]
        ));
        store.commit_transaction();
        assert_eq!(
            store
                .project()
                .find_clip(&ClipId::from("clip"))
                .unwrap()
                .transform
                .x,
            200.0
        );
        assert!(store.undo());
        assert_eq!(
            store
                .project()
                .find_clip(&ClipId::from("clip"))
                .unwrap()
                .transform
                .x,
            10.0
        );
    }

    #[test]
    fn idle_ticks_do_not_render() {
        let store = store();
        let surface = rune::NativeSurface::new();
        let mut preview = Preview::new(1920.0, 1080.0);
        preview.layout(960.0, 540.0);
        assert!(
            preview.tick(0.0, &store, &surface, 1.0),
            "the first tick renders the preview"
        );
        assert!(
            !preview.tick(0.0, &store, &surface, 1.0),
            "a tick with no clock or view change must not render"
        );
        assert!(
            !preview.tick(0.0, &store, &surface, 1.0),
            "idle preview stays idle frame after frame"
        );
        assert_eq!(preview.renderer.frames, 1, "idle frames cost no GPU work");
    }

    #[test]
    fn fit_and_fill_change_the_rendered_viewport_and_request_a_frame() {
        let mut preview = Preview::new(1920.0, 1080.0);
        preview.layout(800.0, 800.0);
        let fit = preview
            .pixel_viewport([800, 800])
            .expect("the stage has a viewport");
        assert!((fit.scale - 800.0 / 1920.0).abs() < 1e-9);
        assert!(fit.offset_y > 0.0, "Fit letterboxes a square stage");

        preview.dirty = false;
        preview.set_fit(1);
        assert!(preview.dirty, "switching Fit/Fill redraws immediately");
        let fill = preview
            .pixel_viewport([800, 800])
            .expect("the stage has a viewport");
        assert!(fill.scale > fit.scale, "Fill covers the stage");
        assert!(fill.offset_x < 0.0, "Fill crops the horizontal overflow");
    }

    #[test]
    fn store_edits_re_render_the_preview_immediately() {
        let mut store = store();
        let surface = rune::NativeSurface::new();
        let mut preview = Preview::new(1920.0, 1080.0);
        preview.layout(960.0, 540.0);
        assert!(preview.tick(0.0, &store, &surface, 1.0));
        assert!(!preview.tick(0.0, &store, &surface, 1.0));
        let frames = preview.renderer.frames;

        assert!(store.execute(
            "Rename project",
            Box::new(|project| {
                project.name = "Renamed".to_string();
                true
            }),
        ));
        assert!(
            preview.tick(0.0, &store, &surface, 1.0),
            "any store edit must request a new preview frame in the same poll"
        );
        assert_eq!(
            preview.renderer.frames,
            frames + 1,
            "the new frame is rendered, not just scheduled"
        );
    }

    #[test]
    fn crop_and_delete_edit_the_document() {
        let mut store = store();
        let crop = CropRect {
            x: 0.1,
            y: 0.1,
            width: 0.8,
            height: 0.8,
        };
        assert!(apply_crop(&mut store, &ClipId::from("clip"), crop));
        assert_eq!(
            store
                .project()
                .find_clip(&ClipId::from("clip"))
                .unwrap()
                .crop,
            Some(crop)
        );

        let mut preview = Preview::new(1920.0, 1080.0);
        preview.selection = vec![ClipId::from("clip")];
        assert!(preview.handle_key(
            &KeyEvent {
                key: Key::Delete,
                mods: rune::Mods::default(),
            },
            &mut store,
        ));
        assert!(
            store.project().find_clip(&ClipId::from("clip")).is_none(),
            "the clip is deleted"
        );
        assert!(store.undo(), "delete is one undo entry");
        assert!(store.project().find_clip(&ClipId::from("clip")).is_some());
    }
}
