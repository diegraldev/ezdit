//! The preview's direct-manipulation state machine.
//!
//! Pure geometry and document deltas only: no Rune, no GPU. The overlay turns pointer samples
//! into project-space points, this module turns them into transforms, crops and blur rectangles,
//! and [`crate::preview`] commits them to the store inside one transaction per gesture.

use ezdit_core::{Point, Rect, Size, Viewport};
use ezdit_editor::preview_gestures::{
    self, Camera, ResizeHandle, ResizeOptions, RotateOptions, SelectableClip, SnapGuide,
    SnapOptions,
};
use ezdit_model::{BlurBlock, BlurBlockId, ClipId, CropRect, Transform};

/// Smallest normalized crop edge.
pub const MIN_CROP: f64 = 0.02;
/// Smallest blur block side in project pixels.
pub const MIN_BLUR: f64 = 12.0;
/// Snap distance in screen points, converted to project pixels per gesture.
pub const SNAP_SCREEN_PX: f64 = 8.0;

/// A live gesture. `start` is the project-space point where the pointer went down.
#[derive(Clone, Debug)]
pub struct Gesture {
    kind: Kind,
    start: Point,
    viewport: Viewport,
    camera: Camera,
    canvas: Size,
    safe_area: Option<Rect>,
    targets: Vec<Rect>,
}

#[derive(Clone, Debug)]
enum Kind {
    Move {
        origins: Vec<(ClipId, Transform)>,
        bubble: Option<ClipId>,
    },
    Resize {
        id: ClipId,
        origin: Transform,
        handle: ResizeHandle,
    },
    Rotate {
        id: ClipId,
        origin: Transform,
    },
    Marquee {
        base: Vec<ClipId>,
        clips: Vec<SelectableClip>,
    },
    Crop {
        id: ClipId,
        origin: CropRect,
        handle: ResizeHandle,
        frame: Size,
    },
    BlurMove {
        id: BlurBlockId,
        origin: BlurBlock,
    },
    BlurResize {
        id: BlurBlockId,
        origin: BlurBlock,
        handle: ResizeHandle,
    },
}

/// What one pointer sample produced.
#[derive(Clone, Debug, Default)]
pub struct Update {
    /// New transforms for moved/resized/rotated clips.
    pub transforms: Vec<(ClipId, Transform)>,
    /// New crop for a crop gesture.
    pub crop: Option<(ClipId, CropRect)>,
    /// New blur block for a blur gesture.
    pub blur: Option<BlurBlock>,
    /// Alignment guides to draw this frame.
    pub guides: Vec<SnapGuide>,
    /// Marquee rectangle in project space.
    pub marquee: Option<Rect>,
}

/// Inputs shared by every gesture.
#[derive(Clone, Debug)]
pub struct GestureContext {
    /// Project canvas in pixels.
    pub canvas: Size,
    /// Compositor camera at the press.
    pub camera: Camera,
    /// Preview mapping at the press.
    pub viewport: Viewport,
    /// Padded safe area for magnetic padding snaps.
    pub safe_area: Option<Rect>,
    /// Axis-aligned bounds of the other visible clips.
    pub targets: Vec<Rect>,
}

impl GestureContext {
    fn snap_threshold(&self) -> f64 {
        SNAP_SCREEN_PX / (self.viewport.scale * self.camera.scale).max(1e-4)
    }

    fn snap_options(&self) -> SnapOptions {
        SnapOptions {
            canvas: self.canvas,
            targets: self.targets.clone(),
            safe_area: self.safe_area,
            threshold: self.snap_threshold(),
        }
    }
}

impl Gesture {
    /// Starts moving clips. `origins` are the transforms at the press.
    #[must_use]
    pub fn move_clips(
        context: &GestureContext,
        start: Point,
        origins: Vec<(ClipId, Transform)>,
        bubble: Option<ClipId>,
    ) -> Self {
        Self::new(Kind::Move { origins, bubble }, context, start)
    }

    /// Starts resizing one clip from a handle.
    #[must_use]
    pub fn resize_clip(
        context: &GestureContext,
        start: Point,
        id: ClipId,
        origin: Transform,
        handle: ResizeHandle,
    ) -> Self {
        Self::new(Kind::Resize { id, origin, handle }, context, start)
    }

    /// Starts rotating one clip.
    #[must_use]
    pub fn rotate_clip(
        context: &GestureContext,
        start: Point,
        id: ClipId,
        origin: Transform,
    ) -> Self {
        Self::new(Kind::Rotate { id, origin }, context, start)
    }

    /// Starts a marquee selection.
    #[must_use]
    pub fn marquee(
        context: &GestureContext,
        start: Point,
        base: Vec<ClipId>,
        clips: Vec<SelectableClip>,
    ) -> Self {
        Self::new(Kind::Marquee { base, clips }, context, start)
    }

    /// Starts resizing a clip's normalized crop.
    #[must_use]
    pub fn crop_clip(
        context: &GestureContext,
        start: Point,
        id: ClipId,
        origin: CropRect,
        handle: ResizeHandle,
        frame: Size,
    ) -> Self {
        Self::new(
            Kind::Crop {
                id,
                origin,
                handle,
                frame,
            },
            context,
            start,
        )
    }

    /// Starts moving a blur block.
    #[must_use]
    pub fn move_blur(context: &GestureContext, start: Point, origin: BlurBlock) -> Self {
        let id = origin.id.clone();
        Self::new(Kind::BlurMove { id, origin }, context, start)
    }

    /// Starts resizing a blur block.
    #[must_use]
    pub fn resize_blur(
        context: &GestureContext,
        start: Point,
        origin: BlurBlock,
        handle: ResizeHandle,
    ) -> Self {
        let id = origin.id.clone();
        Self::new(Kind::BlurResize { id, origin, handle }, context, start)
    }

    fn new(kind: Kind, context: &GestureContext, start: Point) -> Self {
        Self {
            kind,
            start,
            viewport: context.viewport,
            camera: context.camera,
            canvas: context.canvas,
            safe_area: context.safe_area,
            targets: context.targets.clone(),
        }
    }

    fn context(&self) -> GestureContext {
        GestureContext {
            canvas: self.canvas,
            camera: self.camera,
            viewport: self.viewport,
            safe_area: self.safe_area,
            targets: self.targets.clone(),
        }
    }

    /// Applies a pointer sample at a project-space point.
    ///
    /// `keep_aspect` is the overlay's aspect-lock toggle (Shift is not readable during a Rune
    /// drag, so it is a persistent control instead).
    pub fn update(&self, world: Point, keep_aspect: bool) -> Update {
        match &self.kind {
            Kind::Move { origins, bubble } => {
                let mut update = Update::default();
                let dx = world.x - self.start.x;
                let dy = world.y - self.start.y;
                let context = self.context();

                let place = |offset: Point| -> Vec<(ClipId, Transform)> {
                    origins
                        .iter()
                        .map(|(id, origin)| {
                            (
                                id.clone(),
                                preview_gestures::sanitize_transform(
                                    &preview_gestures::translate_transform(
                                        origin, offset.x, offset.y,
                                    ),
                                ),
                            )
                        })
                        .collect()
                };

                let mut drafts = place(Point::new(dx, dy));
                let mut guides = Vec::new();
                let mut snapped = false;

                if let Some(bubble_id) = bubble
                    && let Some((_, transform)) = drafts.iter().find(|(id, _)| id == bubble_id)
                    && let Some(corner) = preview_gestures::snap_bubble_corner(
                        preview_gestures::bounds_of(transform),
                        self.canvas,
                        context.snap_threshold(),
                        preview_gestures::BUBBLE_MARGIN,
                    )
                {
                    snapped = true;
                    drafts = place(Point::new(dx + corner.dx, dy + corner.dy));
                }

                if !snapped {
                    let transforms: Vec<Transform> =
                        drafts.iter().map(|(_, transform)| *transform).collect();
                    if let Some(bounds) = preview_gestures::union_bounds(&transforms) {
                        let outcome =
                            preview_gestures::snap_bounds(bounds, &context.snap_options());
                        guides = outcome.guides;
                        if outcome.dx != 0.0 || outcome.dy != 0.0 {
                            drafts = place(Point::new(dx + outcome.dx, dy + outcome.dy));
                        }
                    }
                }

                let transforms: Vec<Transform> =
                    drafts.iter().map(|(_, transform)| *transform).collect();
                if let Some(bounds) = preview_gestures::union_bounds(&transforms) {
                    let correction =
                        preview_gestures::clamp_bounds_to_canvas(bounds, self.canvas, 0.0);
                    if correction.x != 0.0 || correction.y != 0.0 {
                        for (_, transform) in &mut drafts {
                            *transform = preview_gestures::translate_transform(
                                transform,
                                correction.x,
                                correction.y,
                            );
                        }
                    }
                }

                update.transforms = drafts;
                update.guides = guides;
                update
            }
            Kind::Resize { id, origin, handle } => {
                let delta = Point::new(world.x - self.start.x, world.y - self.start.y);
                let context = self.context();
                let options = ResizeOptions {
                    keep_aspect,
                    from_center: false,
                    min_size: None,
                };
                let result = preview_gestures::resize_transform_snapped(
                    origin,
                    *handle,
                    delta,
                    options,
                    Some(&context.snap_options()),
                );
                let transform = preview_gestures::clamp_transform_to_canvas(
                    &result.transform,
                    self.canvas,
                    0.0,
                );
                Update {
                    transforms: vec![(id.clone(), transform)],
                    guides: result.guides,
                    ..Update::default()
                }
            }
            Kind::Rotate { id, origin } => {
                let transform = preview_gestures::rotate_transform(
                    origin,
                    self.start,
                    world,
                    RotateOptions {
                        snap: true,
                        snap_step: None,
                    },
                );
                Update {
                    transforms: vec![(id.clone(), transform)],
                    ..Update::default()
                }
            }
            Kind::Marquee { .. } => Update {
                marquee: Some(preview_gestures::rect_from_points(self.start, world)),
                ..Update::default()
            },
            Kind::Crop {
                id,
                origin,
                handle,
                frame,
            } => {
                let delta = Point::new(world.x - self.start.x, world.y - self.start.y);
                let next = resize_crop(origin, *handle, delta, *frame);
                Update {
                    crop: Some((id.clone(), next)),
                    ..Update::default()
                }
            }
            Kind::BlurMove { id, origin } => {
                let dx = world.x - self.start.x;
                let dy = world.y - self.start.y;
                let mut next = origin.clone();
                next.x += dx;
                next.y += dy;
                let correction = clamp_rect(
                    Rect::new(next.x, next.y, next.width, next.height),
                    self.canvas,
                );
                next.x += correction.x;
                next.y += correction.y;
                next.id = id.clone();
                Update {
                    blur: Some(next),
                    ..Update::default()
                }
            }
            Kind::BlurResize { id, origin, handle } => {
                let delta = Point::new(world.x - self.start.x, world.y - self.start.y);
                let mut next = origin.clone();
                let rect = resize_rect(
                    Rect::new(origin.x, origin.y, origin.width, origin.height),
                    *handle,
                    delta,
                    MIN_BLUR,
                );
                next.x = rect.x;
                next.y = rect.y;
                next.width = rect.width;
                next.height = rect.height;
                next.id = id.clone();
                Update {
                    blur: Some(next),
                    ..Update::default()
                }
            }
        }
    }

    /// Clips selected by a marquee at its final point.
    #[must_use]
    pub fn marquee_selection(&self, world: Point) -> Vec<ClipId> {
        let Kind::Marquee { base, clips } = &self.kind else {
            return Vec::new();
        };
        let rect = preview_gestures::rect_from_points(self.start, world);
        let hits = preview_gestures::marquee_selection(clips, rect);
        let mut merged: Vec<ClipId> = base.clone();
        for id in hits {
            let id = ClipId::from(id.as_str());
            if !merged.contains(&id) {
                merged.push(id);
            }
        }
        merged
    }

    /// Whether this gesture selects rather than edits.
    #[must_use]
    pub fn is_marquee(&self) -> bool {
        matches!(self.kind, Kind::Marquee { .. })
    }
}

fn handle_signs(handle: ResizeHandle) -> (f64, f64) {
    match handle {
        ResizeHandle::Nw => (-1.0, -1.0),
        ResizeHandle::N => (0.0, -1.0),
        ResizeHandle::Ne => (1.0, -1.0),
        ResizeHandle::E => (1.0, 0.0),
        ResizeHandle::Se => (1.0, 1.0),
        ResizeHandle::S => (0.0, 1.0),
        ResizeHandle::Sw => (-1.0, 1.0),
        ResizeHandle::W => (-1.0, 0.0),
    }
}

/// Resizes an axis-aligned rectangle from one of its handles.
#[must_use]
pub fn resize_rect(rect: Rect, handle: ResizeHandle, delta: Point, min_size: f64) -> Rect {
    let (sx, sy) = handle_signs(handle);
    let mut left = rect.x;
    let mut top = rect.y;
    let mut right = rect.x + rect.width;
    let mut bottom = rect.y + rect.height;
    if sx < 0.0 {
        left = (left + delta.x).min(right - min_size);
    } else if sx > 0.0 {
        right = (right + delta.x).max(left + min_size);
    }
    if sy < 0.0 {
        top = (top + delta.y).min(bottom - min_size);
    } else if sy > 0.0 {
        bottom = (bottom + delta.y).max(top + min_size);
    }
    Rect::new(left, top, right - left, bottom - top)
}

fn clamp_rect(rect: Rect, canvas: Size) -> Point {
    preview_gestures::clamp_bounds_to_canvas(rect, canvas, 0.0)
}

/// Resizes a normalized crop rect from a clip handle.
///
/// `frame` is the clip's on-screen size in project pixels, so the pointer delta maps uniformly
/// into normalized source coordinates.
#[must_use]
pub fn resize_crop(origin: &CropRect, handle: ResizeHandle, delta: Point, frame: Size) -> CropRect {
    let width = frame.width.max(1.0);
    let height = frame.height.max(1.0);
    let (sx, sy) = handle_signs(handle);
    let dx = delta.x / width;
    let dy = delta.y / height;

    let mut left = origin.x.clamp(0.0, 1.0);
    let mut top = origin.y.clamp(0.0, 1.0);
    let mut right = (origin.x + origin.width).clamp(left, 1.0);
    let mut bottom = (origin.y + origin.height).clamp(top, 1.0);

    if sx < 0.0 {
        left = (left + dx).clamp(0.0, right - MIN_CROP);
    } else if sx > 0.0 {
        right = (right + dx).clamp(left + MIN_CROP, 1.0);
    }
    if sy < 0.0 {
        top = (top + dy).clamp(0.0, bottom - MIN_CROP);
    } else if sy > 0.0 {
        bottom = (bottom + dy).clamp(top + MIN_CROP, 1.0);
    }

    CropRect {
        x: left,
        y: top,
        width: right - left,
        height: bottom - top,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn context() -> GestureContext {
        GestureContext {
            canvas: Size::new(1920.0, 1080.0),
            camera: Camera::centered(1920.0, 1080.0),
            viewport: Viewport::default(),
            safe_area: None,
            targets: Vec::new(),
        }
    }

    fn transform(x: f64, y: f64) -> Transform {
        Transform {
            x,
            y,
            width: 400.0,
            height: 300.0,
            ..Transform::default()
        }
    }

    #[test]
    fn moving_clamps_inside_the_canvas() {
        let gesture = Gesture::move_clips(
            &context(),
            Point::new(100.0, 100.0),
            vec![(ClipId::from("a"), transform(100.0, 100.0))],
            None,
        );
        let update = gesture.update(Point::new(-5000.0, -5000.0), false);
        let (_, moved) = &update.transforms[0];
        assert!(
            moved.x >= -moved.width / 2.0 && moved.y >= -moved.height / 2.0,
            "the clip centre stays reachable: {moved:?}"
        );
    }

    #[test]
    fn moving_snaps_to_a_neighbour_edge_and_reports_a_guide() {
        let mut context = context();
        context.targets = vec![Rect::new(800.0, 200.0, 400.0, 300.0)];
        let gesture = Gesture::move_clips(
            &context,
            Point::new(200.0, 200.0),
            vec![(ClipId::from("a"), transform(200.0, 200.0))],
            None,
        );
        // Drag so the right edge of `a` lands 3 px from the neighbour's left edge.
        let update = gesture.update(Point::new(397.0, 200.0), false);
        let (_, moved) = &update.transforms[0];
        assert!((moved.x + 400.0 - 800.0).abs() < 1e-6, "snapped to 800");
        assert!(
            update
                .guides
                .iter()
                .any(|guide| guide.axis == ezdit_editor::SnapAxis::X)
        );
    }

    #[test]
    fn resizing_with_aspect_lock_keeps_the_ratio() {
        let gesture = Gesture::resize_clip(
            &context(),
            Point::new(500.0, 400.0),
            ClipId::from("a"),
            transform(100.0, 100.0),
            ResizeHandle::Se,
        );
        let update = gesture.update(Point::new(700.0, 500.0), true);
        let (_, resized) = &update.transforms[0];
        let ratio = resized.height / resized.width;
        assert!((ratio - 300.0 / 400.0).abs() < 1e-6, "ratio held: {ratio}");
        assert!(resized.width > 400.0);
    }

    #[test]
    fn rotating_snaps_to_a_fifteen_degree_step() {
        let gesture = Gesture::rotate_clip(
            &context(),
            Point::new(300.0, 250.0),
            ClipId::from("a"),
            transform(100.0, 100.0),
        );
        // Start angle is 0° (right of centre); 7° is closer to 0° than to 15°.
        let centre = Point::new(300.0, 250.0);
        let point = Point::new(
            centre.x + 200.0 * (7.0_f64).to_radians().cos(),
            centre.y + 200.0 * (7.0_f64).to_radians().sin(),
        );
        let update = gesture.update(point, false);
        let (_, rotated) = &update.transforms[0];
        assert!(
            rotated.rotation.abs() < 1e-6,
            "snapped to 0°, got {}",
            rotated.rotation
        );
    }

    #[test]
    fn marquee_selects_intersecting_clips() {
        let clips = vec![
            SelectableClip {
                id: "a".to_string(),
                transform: transform(100.0, 100.0),
            },
            SelectableClip {
                id: "b".to_string(),
                transform: transform(1200.0, 700.0),
            },
        ];
        let gesture = Gesture::marquee(&context(), Point::new(50.0, 50.0), Vec::new(), clips);
        let hits = gesture.marquee_selection(Point::new(600.0, 500.0));
        assert_eq!(hits, vec![ClipId::from("a")]);
        assert!(gesture.is_marquee());
    }

    #[test]
    fn crop_edges_move_inward_and_clamp() {
        let origin = CropRect {
            x: 0.1,
            y: 0.1,
            width: 0.8,
            height: 0.8,
        };
        let next = resize_crop(
            &origin,
            ResizeHandle::W,
            Point::new(100.0, 0.0),
            Size::new(400.0, 400.0),
        );
        assert!((next.x - 0.35).abs() < 1e-9);
        assert!((next.width - 0.55).abs() < 1e-9);

        let clamped = resize_crop(
            &origin,
            ResizeHandle::W,
            Point::new(10_000.0, 0.0),
            Size::new(400.0, 400.0),
        );
        assert!((clamped.width - MIN_CROP).abs() < 1e-9, "never collapses");
        assert!((clamped.x + clamped.width - 0.9).abs() < 1e-9);
    }

    #[test]
    fn blur_blocks_move_and_resize_with_a_minimum() {
        let block = BlurBlock {
            id: BlurBlockId::from("blur-1"),
            start: 0.0,
            duration: 1.0,
            x: 100.0,
            y: 100.0,
            width: 300.0,
            height: 200.0,
            rotation: 0.0,
            strength: 1.0,
            feather: 0.1,
            radius: None,
            follow: Default::default(),
            fade: None,
            extra: Default::default(),
        };
        let gesture = Gesture::move_blur(&context(), Point::new(100.0, 100.0), block.clone());
        let update = gesture.update(Point::new(150.0, 130.0), false);
        let moved = update.blur.expect("blur moved");
        assert_eq!((moved.x, moved.y), (150.0, 130.0));

        let gesture = Gesture::resize_blur(
            &context(),
            Point::new(400.0, 300.0),
            block.clone(),
            ResizeHandle::Se,
        );
        let update = gesture.update(Point::new(-900.0, -900.0), false);
        let resized = update.blur.expect("blur resized");
        assert!(resized.width >= MIN_BLUR);
        assert!(resized.height >= MIN_BLUR);
    }
}
