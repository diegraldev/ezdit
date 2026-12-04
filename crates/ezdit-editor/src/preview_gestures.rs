//! Pure geometry for direct manipulation in the preview.
//!
//! Coordinates are project pixels (1920x1080 by default) unless a viewport conversion is done
//! by the caller. Nothing here touches the DOM or the GPU.

use ezdit_core::{Point, Rect, Size};
use ezdit_model::{Clip, ClipKind, Project, TrackKind, Transform, ZoomFocusMode, ZoomSegment};
use serde::{Deserialize, Serialize};

const DEG: f64 = std::f64::consts::PI / 180.0;
/// Values below this are treated as floating-point noise.
const EPSILON: f64 = 1e-4;
/// Smallest effective (rendered) edge length during a free resize.
pub const MIN_SIZE: f64 = 32.0;
/// Minimum zoom factor.
pub const MIN_ZOOM: f64 = 1.0;
/// Maximum zoom factor.
pub const MAX_ZOOM: f64 = 4.0;
/// Default inset for webcam bubble presets.
pub const BUBBLE_MARGIN: f64 = 48.0;

/// One of the eight resize handles.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum ResizeHandle {
    /// North-west.
    Nw,
    /// North.
    N,
    /// North-east.
    Ne,
    /// East.
    E,
    /// South-east.
    Se,
    /// South.
    S,
    /// South-west.
    Sw,
    /// West.
    W,
}

/// Handles in clockwise order.
pub const RESIZE_HANDLES: [ResizeHandle; 8] = [
    ResizeHandle::Nw,
    ResizeHandle::N,
    ResizeHandle::Ne,
    ResizeHandle::E,
    ResizeHandle::Se,
    ResizeHandle::S,
    ResizeHandle::Sw,
    ResizeHandle::W,
];

/// A clip the overlay can hit-test and draw.
#[allow(missing_docs)]
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SelectableClip {
    pub id: String,
    pub transform: Transform,
}

/// Options for [`resize_transform`].
#[allow(missing_docs)]
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct ResizeOptions {
    pub keep_aspect: bool,
    pub from_center: bool,
    pub min_size: Option<f64>,
}

/// Options for [`rotate_transform`].
#[allow(missing_docs)]
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct RotateOptions {
    pub snap: bool,
    pub snap_step: Option<f64>,
}

/// A snap guide to draw.
#[allow(missing_docs)]
#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SnapGuide {
    pub axis: SnapAxis,
    pub position: f64,
}

/// Guide axis.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum SnapAxis {
    /// Vertical line.
    X,
    /// Horizontal line.
    Y,
}

/// Snapping constraints.
#[allow(missing_docs)]
#[derive(Clone, Debug, PartialEq)]
pub struct SnapOptions {
    pub canvas: Size,
    pub targets: Vec<Rect>,
    pub safe_area: Option<Rect>,
    pub threshold: f64,
}

/// Snap correction plus guides to draw.
#[allow(missing_docs)]
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SnapOutcome {
    pub dx: f64,
    pub dy: f64,
    pub guides: Vec<SnapGuide>,
}

/// Resize plus the guides it produced.
#[allow(missing_docs)]
#[derive(Clone, Debug, PartialEq)]
pub struct SnappedResize {
    pub transform: Transform,
    pub guides: Vec<SnapGuide>,
}

/// The preview camera, serialised with the same field names as the TS renderer.
#[allow(missing_docs)]
#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Camera {
    pub scale: f64,
    pub center_x: f64,
    pub center_y: f64,
    pub velocity_x: f64,
    pub velocity_y: f64,
    pub velocity_scale: f64,
}

impl Camera {
    /// Neutral 1× camera centred on the canvas.
    #[must_use]
    pub fn centered(width: f64, height: f64) -> Self {
        Self {
            scale: 1.0,
            center_x: width / 2.0,
            center_y: height / 2.0,
            velocity_x: 0.0,
            velocity_y: 0.0,
            velocity_scale: 0.0,
        }
    }
}

/// Corner used by webcam bubble presets.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum BubbleCorner {
    /// Top-left.
    Nw,
    /// Top-right.
    Ne,
    /// Bottom-left.
    Sw,
    /// Bottom-right.
    Se,
}

/// Bubble corners in a stable order.
pub const BUBBLE_CORNERS: [BubbleCorner; 4] = [
    BubbleCorner::Nw,
    BubbleCorner::Ne,
    BubbleCorner::Sw,
    BubbleCorner::Se,
];

fn clamp(value: f64, min: f64, max: f64) -> f64 {
    value.max(min).min(max)
}

fn finite(value: f64, fallback: f64) -> f64 {
    if value.is_finite() { value } else { fallback }
}

fn safe_scale(transform: &Transform) -> f64 {
    if transform.scale.is_finite() && transform.scale > 0.0 {
        transform.scale
    } else {
        1.0
    }
}

/// The transform's centre point.
#[must_use]
pub fn clip_center(transform: &Transform) -> Point {
    Point::new(
        transform.x + transform.width / 2.0,
        transform.y + transform.height / 2.0,
    )
}

/// Rendered rectangle before rotation.
#[must_use]
pub fn effective_rect(transform: &Transform) -> Rect {
    let center = clip_center(transform);
    let scale = safe_scale(transform);
    let width = transform.width * scale;
    let height = transform.height * scale;
    Rect::new(
        center.x - width / 2.0,
        center.y - height / 2.0,
        width,
        height,
    )
}

/// Corners in world space: top-left, top-right, bottom-right, bottom-left.
#[must_use]
pub fn clip_corners(transform: &Transform) -> [Point; 4] {
    let center = clip_center(transform);
    let rect = effective_rect(transform);
    let half_width = rect.width / 2.0;
    let half_height = rect.height / 2.0;
    let rad = transform.rotation * DEG;
    let cos = rad.cos();
    let sin = rad.sin();
    let corner =
        |x: f64, y: f64| Point::new(center.x + x * cos - y * sin, center.y + x * sin + y * cos);
    [
        corner(-half_width, -half_height),
        corner(half_width, -half_height),
        corner(half_width, half_height),
        corner(-half_width, half_height),
    ]
}

/// Axis-aligned bounding box of a rotated, scaled clip.
#[must_use]
pub fn bounds_of(transform: &Transform) -> Rect {
    if transform.rotation == 0.0 {
        return effective_rect(transform);
    }
    let corners = clip_corners(transform);
    let mut min_x = f64::INFINITY;
    let mut min_y = f64::INFINITY;
    let mut max_x = f64::NEG_INFINITY;
    let mut max_y = f64::NEG_INFINITY;
    for corner in corners {
        min_x = min_x.min(corner.x);
        min_y = min_y.min(corner.y);
        max_x = max_x.max(corner.x);
        max_y = max_y.max(corner.y);
    }
    Rect::new(min_x, min_y, max_x - min_x, max_y - min_y)
}

/// Union of every transform's bounds, or `None` for an empty slice.
#[must_use]
pub fn union_bounds(transforms: &[Transform]) -> Option<Rect> {
    let mut min_x = f64::INFINITY;
    let mut min_y = f64::INFINITY;
    let mut max_x = f64::NEG_INFINITY;
    let mut max_y = f64::NEG_INFINITY;
    for transform in transforms {
        let bounds = bounds_of(transform);
        min_x = min_x.min(bounds.x);
        min_y = min_y.min(bounds.y);
        max_x = max_x.max(bounds.x + bounds.width);
        max_y = max_y.max(bounds.y + bounds.height);
    }
    if !min_x.is_finite() {
        return None;
    }
    Some(Rect::new(min_x, min_y, max_x - min_x, max_y - min_y))
}

/// Hit test against a rotated clip.
#[must_use]
pub fn point_in_clip(transform: &Transform, point: Point) -> bool {
    let center = clip_center(transform);
    let rad = -transform.rotation * DEG;
    let cos = rad.cos();
    let sin = rad.sin();
    let dx = point.x - center.x;
    let dy = point.y - center.y;
    let local_x = dx * cos - dy * sin;
    let local_y = dx * sin + dy * cos;
    let rect = effective_rect(transform);
    local_x.abs() <= rect.width / 2.0 && local_y.abs() <= rect.height / 2.0
}

/// First clip under the point. Callers pass clips in top-most-first order.
#[must_use]
pub fn hit_test_clips(clips: &[SelectableClip], point: Point) -> Option<&SelectableClip> {
    clips
        .iter()
        .find(|clip| point_in_clip(&clip.transform, point))
}

fn normalize_rotation(rotation: f64) -> f64 {
    let wrapped = ((rotation + 180.0) % 360.0 + 360.0) % 360.0;
    wrapped - 180.0
}

/// Drops NaN/Infinity and clamps a transform into renderable values.
#[must_use]
pub fn sanitize_transform(transform: &Transform) -> Transform {
    Transform {
        x: finite(transform.x, 0.0),
        y: finite(transform.y, 0.0),
        width: finite(transform.width, 1.0).max(1.0),
        height: finite(transform.height, 1.0).max(1.0),
        scale: finite(transform.scale, 1.0).max(0.01),
        rotation: normalize_rotation(finite(transform.rotation, 0.0)),
        opacity: clamp(finite(transform.opacity, 1.0), 0.0, 1.0),
        radius: finite(transform.radius, 0.0).max(0.0),
    }
}

/// Translates while ignoring non-finite deltas.
#[must_use]
pub fn translate_transform(transform: &Transform, dx: f64, dy: f64) -> Transform {
    Transform {
        x: finite(transform.x, 0.0) + finite(dx, 0.0),
        y: finite(transform.y, 0.0) + finite(dy, 0.0),
        ..*transform
    }
}

/// Keeps a moved clip reachable by limiting how far its centre may leave the canvas.
#[must_use]
pub fn clamp_transform_to_canvas(transform: &Transform, canvas: Size, overshoot: f64) -> Transform {
    let safe = sanitize_transform(transform);
    let limit_x = finite(overshoot, 0.2).max(0.0) * safe.width * safe.scale;
    let limit_y = finite(overshoot, 0.2).max(0.0) * safe.height * safe.scale;
    let center = clip_center(&safe);
    Transform {
        x: safe.x + clamp(center.x, -limit_x, canvas.width + limit_x) - center.x,
        y: safe.y + clamp(center.y, -limit_y, canvas.height + limit_y) - center.y,
        ..safe
    }
}

/// Correction that keeps a group's bounding box reachable.
#[must_use]
pub fn clamp_bounds_to_canvas(bounds: Rect, canvas: Size, overshoot: f64) -> Point {
    if !is_finite_rect(bounds) {
        return Point::new(0.0, 0.0);
    }
    let limit_x = finite(overshoot, 0.2).max(0.0) * bounds.width;
    let limit_y = finite(overshoot, 0.2).max(0.0) * bounds.height;
    let center_x = bounds.x + bounds.width / 2.0;
    let center_y = bounds.y + bounds.height / 2.0;
    Point::new(
        clamp(center_x, -limit_x, canvas.width + limit_x) - center_x,
        clamp(center_y, -limit_y, canvas.height + limit_y) - center_y,
    )
}

fn handle_axes(handle: ResizeHandle) -> (f64, f64) {
    let sx = match handle {
        ResizeHandle::E | ResizeHandle::Ne | ResizeHandle::Se => 1.0,
        ResizeHandle::W | ResizeHandle::Nw | ResizeHandle::Sw => -1.0,
        ResizeHandle::N | ResizeHandle::S => 0.0,
    };
    let sy = match handle {
        ResizeHandle::S | ResizeHandle::Se | ResizeHandle::Sw => 1.0,
        ResizeHandle::N | ResizeHandle::Ne | ResizeHandle::Nw => -1.0,
        ResizeHandle::E | ResizeHandle::W => 0.0,
    };
    (sx, sy)
}

/// Resizes from one of eight handles. `delta` is pointer movement in world pixels.
#[must_use]
pub fn resize_transform(
    original: &Transform,
    handle: ResizeHandle,
    delta: Point,
    options: ResizeOptions,
) -> Transform {
    let scale = safe_scale(original);
    let rad = original.rotation * DEG;
    let ux = rad.cos();
    let uy = rad.sin();
    let vx = -rad.sin();
    let vy = rad.cos();
    let du = delta.x * ux + delta.y * uy;
    let dv = delta.x * vx + delta.y * vy;

    let (sx, sy) = handle_axes(handle);
    let min = options.min_size.unwrap_or(MIN_SIZE);
    let factor = if options.from_center { 2.0 } else { 1.0 };
    let base_width = (original.width * scale).max(1.0);
    let base_height = (original.height * scale).max(1.0);
    let mut width = base_width + sx * du * factor;
    let mut height = base_height + sy * dv * factor;
    if sx == 0.0 {
        width = base_width;
    }
    if sy == 0.0 {
        height = base_height;
    }

    let ratio = base_height / base_width;
    if options.keep_aspect {
        if sx != 0.0 && sy != 0.0 {
            let kx = width / base_width;
            let ky = height / base_height;
            let k = if (kx - 1.0).abs() >= (ky - 1.0).abs() {
                kx
            } else {
                ky
            };
            width = base_width * k;
            height = base_height * k;
        } else if sx != 0.0 {
            height = width * ratio;
        } else if sy != 0.0 {
            width = height / ratio;
        }
        let k = (width / base_width)
            .max(height / base_height)
            .max(min / base_width)
            .max(min / base_height)
            .max(0.01);
        width = base_width * k;
        height = base_height * k;
    } else {
        width = width.max(min);
        height = height.max(min);
    }

    let shift_u = if options.from_center {
        0.0
    } else {
        sx * (width - base_width) / 2.0
    };
    let shift_v = if options.from_center {
        0.0
    } else {
        sy * (height - base_height) / 2.0
    };
    let center = clip_center(original);
    let center_x = center.x + shift_u * ux + shift_v * vx;
    let center_y = center.y + shift_u * uy + shift_v * vy;

    sanitize_transform(&Transform {
        x: center_x - width / 2.0 / scale,
        y: center_y - height / 2.0 / scale,
        width: width / scale,
        height: height / scale,
        ..*original
    })
}

fn moving_probe(bounds: Rect, handle: ResizeHandle) -> Rect {
    let (sx, sy) = handle_axes(handle);
    let x = if sx > 0.0 {
        bounds.x + bounds.width
    } else if sx < 0.0 {
        bounds.x
    } else {
        bounds.x + bounds.width / 2.0
    };
    let y = if sy > 0.0 {
        bounds.y + bounds.height
    } else if sy < 0.0 {
        bounds.y
    } else {
        bounds.y + bounds.height / 2.0
    };
    Rect::new(x, y, 0.0, 0.0)
}

/// Resizes and snaps the moving edge/corner to canvas or neighbour guides.
#[must_use]
pub fn resize_transform_snapped(
    original: &Transform,
    handle: ResizeHandle,
    delta: Point,
    options: ResizeOptions,
    snap: Option<&SnapOptions>,
) -> SnappedResize {
    let draft = resize_transform(original, handle, delta, options);
    let Some(snap) = snap.filter(|_| !options.from_center) else {
        return SnappedResize {
            transform: draft,
            guides: Vec::new(),
        };
    };
    let (sx, sy) = handle_axes(handle);
    let result = snap_bounds(moving_probe(bounds_of(&draft), handle), snap);
    let dx = if sx == 0.0 { 0.0 } else { result.dx };
    let dy = if sy == 0.0 { 0.0 } else { result.dy };
    if dx == 0.0 && dy == 0.0 {
        return SnappedResize {
            transform: draft,
            guides: Vec::new(),
        };
    }
    SnappedResize {
        transform: resize_transform(
            original,
            handle,
            Point::new(delta.x + dx, delta.y + dy),
            options,
        ),
        guides: result
            .guides
            .into_iter()
            .filter(|guide| match guide.axis {
                SnapAxis::X => sx != 0.0 && dx != 0.0,
                SnapAxis::Y => sy != 0.0 && dy != 0.0,
            })
            .collect(),
    }
}

/// Angle from `center` to `point`, in degrees.
#[must_use]
pub fn pointer_angle(center: Point, point: Point) -> f64 {
    (point.y - center.y).atan2(point.x - center.x) / DEG
}

/// Rotation follows the pointer around the clip centre; Shift snaps to 15° by default.
#[must_use]
pub fn rotate_transform(
    original: &Transform,
    start: Point,
    current: Point,
    options: RotateOptions,
) -> Transform {
    let center = clip_center(original);
    let delta = pointer_angle(center, current) - pointer_angle(center, start);
    let mut rotation = original.rotation + delta;
    if options.snap {
        let step = options.snap_step.unwrap_or(15.0);
        rotation = (rotation / step).round() * step;
    }
    sanitize_transform(&Transform {
        rotation: normalize_rotation(rotation),
        ..*original
    })
}

fn is_finite_rect(rect: Rect) -> bool {
    rect.x.is_finite() && rect.y.is_finite() && rect.width.is_finite() && rect.height.is_finite()
}

fn nearest_delta(values: &[f64], targets: &[f64], threshold: f64) -> Option<(f64, f64)> {
    let mut best: Option<(f64, f64)> = None;
    for &value in values {
        for &target in targets {
            let delta = target - value;
            if delta.abs() > threshold {
                continue;
            }
            if best.is_none_or(|(best_delta, _)| delta.abs() < best_delta.abs()) {
                best = Some((delta, target));
            }
        }
    }
    best
}

/// Snaps a moving box to canvas edges/centres and to other clips'.
#[must_use]
pub fn snap_bounds(bounds: Rect, options: &SnapOptions) -> SnapOutcome {
    if !is_finite_rect(bounds) {
        return SnapOutcome {
            dx: 0.0,
            dy: 0.0,
            guides: Vec::new(),
        };
    }
    let xs = [
        bounds.x,
        bounds.x + bounds.width / 2.0,
        bounds.x + bounds.width,
    ];
    let ys = [
        bounds.y,
        bounds.y + bounds.height / 2.0,
        bounds.y + bounds.height,
    ];
    let mut target_xs = vec![0.0, options.canvas.width / 2.0, options.canvas.width];
    let mut target_ys = vec![0.0, options.canvas.height / 2.0, options.canvas.height];
    if let Some(safe_area) = options.safe_area.filter(|rect| is_finite_rect(*rect)) {
        target_xs.extend([
            safe_area.x,
            safe_area.x + safe_area.width / 2.0,
            safe_area.x + safe_area.width,
        ]);
        target_ys.extend([
            safe_area.y,
            safe_area.y + safe_area.height / 2.0,
            safe_area.y + safe_area.height,
        ]);
    }
    for target in &options.targets {
        target_xs.extend([
            target.x,
            target.x + target.width / 2.0,
            target.x + target.width,
        ]);
        target_ys.extend([
            target.y,
            target.y + target.height / 2.0,
            target.y + target.height,
        ]);
    }

    let x = nearest_delta(&xs, &target_xs, options.threshold);
    let y = nearest_delta(&ys, &target_ys, options.threshold);
    let mut guides = Vec::new();
    if let Some((_, line)) = x {
        guides.push(SnapGuide {
            axis: SnapAxis::X,
            position: line,
        });
    }
    if let Some((_, line)) = y {
        guides.push(SnapGuide {
            axis: SnapAxis::Y,
            position: line,
        });
    }
    SnapOutcome {
        dx: x.map_or(0.0, |(delta, _)| delta),
        dy: y.map_or(0.0, |(delta, _)| delta),
        guides,
    }
}

/// Rectangle spanned by two points.
#[must_use]
pub fn rect_from_points(a: Point, b: Point) -> Rect {
    Rect::new(
        a.x.min(b.x),
        a.y.min(b.y),
        (a.x - b.x).abs(),
        (a.y - b.y).abs(),
    )
}

/// The four corners of a rectangle.
#[must_use]
pub fn rect_corners(rect: Rect) -> [Point; 4] {
    [
        Point::new(rect.x, rect.y),
        Point::new(rect.x + rect.width, rect.y),
        Point::new(rect.x + rect.width, rect.y + rect.height),
        Point::new(rect.x, rect.y + rect.height),
    ]
}

fn polygon_axes(polygon: &[Point]) -> Vec<Point> {
    let mut axes = Vec::with_capacity(polygon.len());
    for index in 0..polygon.len() {
        let current = polygon[index];
        let next = polygon[(index + 1) % polygon.len()];
        let edge_x = next.x - current.x;
        let edge_y = next.y - current.y;
        let length = edge_x.hypot(edge_y);
        if length < 1e-6 {
            continue;
        }
        axes.push(Point::new(-edge_y / length, edge_x / length));
    }
    axes
}

fn project_polygon(polygon: &[Point], axis: Point) -> (f64, f64) {
    let mut min = f64::INFINITY;
    let mut max = f64::NEG_INFINITY;
    for point in polygon {
        let value = point.x * axis.x + point.y * axis.y;
        min = min.min(value);
        max = max.max(value);
    }
    (min, max)
}

/// Separating-axis test for two convex polygons.
#[must_use]
pub fn polygons_intersect(a: &[Point], b: &[Point]) -> bool {
    let mut axes = polygon_axes(a);
    axes.extend(polygon_axes(b));
    for axis in axes {
        let (min_a, max_a) = project_polygon(a, axis);
        let (min_b, max_b) = project_polygon(b, axis);
        if max_a < min_b || max_b < min_a {
            return false;
        }
    }
    true
}

/// Clip ids whose rotated footprint overlaps the marquee.
#[must_use]
pub fn marquee_selection(clips: &[SelectableClip], marquee: Rect) -> Vec<String> {
    if marquee.width < 0.5 && marquee.height < 0.5 {
        return Vec::new();
    }
    let frame = rect_corners(marquee);
    clips
        .iter()
        .filter(|clip| polygons_intersect(&clip_corners(&clip.transform), &frame))
        .map(|clip| clip.id.clone())
        .collect()
}

/// Visible, editable video clips at `time`, top-most first.
#[must_use]
pub fn visible_clips(project: &Project, time: f64) -> Vec<Clip> {
    let mut clips = Vec::new();
    for track in &project.tracks {
        if track.kind != TrackKind::Video || track.locked || track.muted {
            continue;
        }
        for clip in &track.clips {
            if time >= clip.start && time < clip.start + clip.duration {
                clips.push(clip.clone());
            }
        }
    }
    clips
}

fn clamp_scale(scale: f64) -> f64 {
    clamp(scale, MIN_ZOOM, MAX_ZOOM)
}

/// Reads `project.zooms` defensively and normalises the editable fields.
#[must_use]
pub fn read_zooms(project: &Project) -> Vec<ZoomSegment> {
    project
        .zooms
        .as_deref()
        .unwrap_or_default()
        .iter()
        .map(|zoom| ZoomSegment {
            scale: clamp_scale(finite(zoom.scale, 1.0)),
            focus: ezdit_model::ZoomFocus {
                mode: zoom.focus.mode,
                x: clamp(finite(zoom.focus.x, 0.5), 0.0, 1.0),
                y: clamp(finite(zoom.focus.y, 0.5), 0.0, 1.0),
            },
            ..zoom.clone()
        })
        .collect()
}

fn sample_keyframes(frames: &[ezdit_model::Keyframe], time: f64) -> Option<f64> {
    let first = frames.first()?;
    let mut previous = first;
    for frame in frames {
        if frame.time == time {
            return Some(frame.value);
        }
        if frame.time > time {
            let span = frame.time - previous.time;
            if span <= 0.0 {
                return Some(frame.value);
            }
            let progress = (time - previous.time) / span;
            return Some(previous.value + (frame.value - previous.value) * progress);
        }
        previous = frame;
    }
    Some(previous.value)
}

/// The camera the compositor renders with at `time`: zoom segments win, otherwise the
/// top-most active clip with transform keyframes.
#[must_use]
pub fn preview_camera(project: &Project, time: f64) -> Camera {
    let width = project.canvas.width.max(1) as f64;
    let height = project.canvas.height.max(1) as f64;
    let zooms = read_zooms(project);
    if let Some(zoom) = zooms
        .iter()
        .find(|zoom| time >= zoom.start && time < zoom.end)
    {
        return Camera {
            scale: clamp_scale(zoom.scale),
            center_x: zoom.focus.x * width,
            center_y: zoom.focus.y * height,
            velocity_x: 0.0,
            velocity_y: 0.0,
            velocity_scale: 0.0,
        };
    }
    let camera_clip = project.tracks.iter().find_map(|track| {
        if track.kind != TrackKind::Video {
            return None;
        }
        track.clips.iter().find(|clip| {
            matches!(
                clip.kind,
                ClipKind::Screen | ClipKind::Webcam | ClipKind::Video
            ) && time >= clip.start
                && time < clip.start + clip.duration
                && (!clip
                    .keyframes
                    .scale
                    .as_deref()
                    .unwrap_or_default()
                    .is_empty()
                    || !clip.keyframes.x.as_deref().unwrap_or_default().is_empty()
                    || !clip.keyframes.y.as_deref().unwrap_or_default().is_empty())
        })
    });
    let mut camera = Camera::centered(width, height);
    if let Some(clip) = camera_clip {
        if let Some(frames) = clip.keyframes.scale.as_deref() {
            camera.scale = clamp_scale(sample_keyframes(frames, time).unwrap_or(1.0));
        }
        if let Some(frames) = clip.keyframes.x.as_deref() {
            camera.center_x = sample_keyframes(frames, time).unwrap_or(width / 2.0);
        }
        if let Some(frames) = clip.keyframes.y.as_deref() {
            camera.center_y = sample_keyframes(frames, time).unwrap_or(height / 2.0);
        }
    }
    camera
}

fn camera_scale(camera: &Camera) -> f64 {
    finite(camera.scale, 1.0).max(1e-4)
}

/// Project pixels → camera-space pixels.
#[must_use]
pub fn project_point_to_camera(point: Point, camera: &Camera, canvas: Size) -> Point {
    let scale = camera_scale(camera);
    Point::new(
        canvas.width.max(1.0) / 2.0 + (point.x - camera.center_x) * scale,
        canvas.height.max(1.0) / 2.0 + (point.y - camera.center_y) * scale,
    )
}

/// Camera-space pixels → project pixels.
#[must_use]
pub fn camera_point_to_project(point: Point, camera: &Camera, canvas: Size) -> Point {
    let scale = camera_scale(camera);
    Point::new(
        finite(camera.center_x, 0.0) + (point.x - canvas.width.max(1.0) / 2.0) / scale,
        finite(camera.center_y, 0.0) + (point.y - canvas.height.max(1.0) / 2.0) / scale,
    )
}

/// Transforms a project rectangle into camera space.
#[must_use]
pub fn camera_rect(rect: Rect, camera: &Camera, canvas: Size) -> Rect {
    let scale = camera_scale(camera);
    let center = project_point_to_camera(
        Point::new(rect.x + rect.width / 2.0, rect.y + rect.height / 2.0),
        camera,
        canvas,
    );
    Rect::new(
        center.x - rect.width * scale / 2.0,
        center.y - rect.height * scale / 2.0,
        rect.width * scale,
        rect.height * scale,
    )
}

/// Reads a zoom focus, clamping normalized coordinates.
#[must_use]
pub fn read_focus(focus: &ezdit_model::ZoomFocus) -> ezdit_model::ZoomFocus {
    ezdit_model::ZoomFocus {
        mode: focus.mode,
        x: clamp(finite(focus.x, 0.5), 0.0, 1.0),
        y: clamp(finite(focus.y, 0.5), 0.0, 1.0),
    }
}

/// The active zoom block at `time`, if any.
#[must_use]
pub fn active_zoom(zooms: &[ZoomSegment], time: f64) -> Option<ZoomSegment> {
    zooms
        .iter()
        .find(|zoom| time >= zoom.start && time < zoom.end)
        .cloned()
}

/// World rectangle that the zoomed camera shows.
#[must_use]
pub fn zoomed_area(zoom: &ZoomSegment, canvas: Size) -> Rect {
    let width = canvas.width.max(1.0);
    let height = canvas.height.max(1.0);
    let scale = finite(zoom.scale, 1.0).max(MIN_ZOOM);
    let area_width = width / scale;
    let area_height = height / scale;
    Rect::new(
        zoom.focus.x * width - area_width / 2.0,
        zoom.focus.y * height - area_height / 2.0,
        area_width,
        area_height,
    )
}

/// Keeps the framed area inside the canvas.
#[must_use]
pub fn clamp_zoom_focus(focus: Point, scale: f64, canvas: Size) -> Point {
    let width = canvas.width.max(1.0);
    let height = canvas.height.max(1.0);
    let factor = finite(scale, 1.0).max(MIN_ZOOM);
    let half_width = width / factor / 2.0;
    let half_height = height / factor / 2.0;
    let min_x = half_width / width;
    let min_y = half_height / height;
    Point::new(
        clamp(finite(focus.x, 0.5), min_x, 1.0 - min_x),
        clamp(finite(focus.y, 0.5), min_y, 1.0 - min_y),
    )
}

/// Points the camera at a world position, switching the segment to `fixed` focus.
#[must_use]
pub fn set_zoom_focus(zoom: &ZoomSegment, focus: Point, canvas: Size) -> ZoomSegment {
    let point = clamp_zoom_focus(focus, zoom.scale, canvas);
    if zoom.focus.mode == ZoomFocusMode::Fixed
        && (zoom.focus.x - point.x).abs() < EPSILON
        && (zoom.focus.y - point.y).abs() < EPSILON
    {
        return zoom.clone();
    }
    ZoomSegment {
        focus: ezdit_model::ZoomFocus {
            mode: ZoomFocusMode::Fixed,
            x: point.x,
            y: point.y,
        },
        ..zoom.clone()
    }
}

/// Sets the zoom factor, keeping the framed area inside the canvas.
#[must_use]
pub fn set_zoom_scale(zoom: &ZoomSegment, scale: f64, canvas: Size) -> ZoomSegment {
    let next = clamp(finite(scale, zoom.scale), MIN_ZOOM, MAX_ZOOM);
    let point = clamp_zoom_focus(Point::new(zoom.focus.x, zoom.focus.y), next, canvas);
    if (zoom.scale - next).abs() < EPSILON && point.x == zoom.focus.x && point.y == zoom.focus.y {
        return zoom.clone();
    }
    ZoomSegment {
        scale: next,
        focus: ezdit_model::ZoomFocus {
            x: point.x,
            y: point.y,
            ..zoom.focus
        },
        ..zoom.clone()
    }
}

fn js_to_fixed(value: f64, digits: usize) -> f64 {
    let factor = 10_f64.powi(digits as i32);
    (value * factor).round() / factor
}

/// Wheel over the zoom rectangle: up (negative delta) zooms in, clamped to 1×–4×.
#[must_use]
pub fn zoom_scale_from_wheel(scale: f64, delta_y: f64) -> f64 {
    let next = finite(scale, 1.0) * (-finite(delta_y, 0.0) * 0.0015).exp();
    clamp(js_to_fixed(next, 2), MIN_ZOOM, MAX_ZOOM)
}

fn same_zoom(a: &ZoomSegment, b: &ZoomSegment) -> bool {
    (a.start - b.start).abs() < EPSILON
        && (a.end - b.end).abs() < EPSILON
        && (a.scale - b.scale).abs() < EPSILON
        && a.focus.mode == b.focus.mode
        && (a.focus.x - b.focus.x).abs() < EPSILON
        && (a.focus.y - b.focus.y).abs() < EPSILON
}

/// Replaces one zoom block's editable fields, keeping auto-edit data and returning the input
/// unchanged when nothing moved.
#[must_use]
pub fn replace_zoom(project: &Project, next: &ZoomSegment) -> Project {
    let zooms = read_zooms(project);
    let Some(index) = zooms.iter().position(|zoom| zoom.id == next.id) else {
        return project.clone();
    };
    let current = &zooms[index];
    let normalized = ZoomSegment {
        scale: clamp(finite(next.scale, current.scale), MIN_ZOOM, MAX_ZOOM),
        focus: ezdit_model::ZoomFocus {
            mode: if next.focus.mode == ZoomFocusMode::Auto {
                ZoomFocusMode::Auto
            } else {
                ZoomFocusMode::Fixed
            },
            x: clamp(finite(next.focus.x, current.focus.x), 0.0, 1.0),
            y: clamp(finite(next.focus.y, current.focus.y), 0.0, 1.0),
        },
        ..next.clone()
    };
    if same_zoom(current, &normalized) {
        return project.clone();
    }
    let mut result = project.clone();
    result.zooms = Some(
        zooms
            .into_iter()
            .enumerate()
            .map(|(position, zoom)| {
                if position == index {
                    normalized.clone()
                } else {
                    zoom
                }
            })
            .collect(),
    );
    result.updated_at = crate::util::now_iso8601();
    result
}

/// Rectangle for a webcam bubble corner preset.
#[must_use]
pub fn bubble_preset(canvas: Size, size: Size, corner: BubbleCorner, margin: f64) -> Rect {
    let x = match corner {
        BubbleCorner::Nw | BubbleCorner::Sw => margin,
        BubbleCorner::Ne | BubbleCorner::Se => canvas.width - size.width - margin,
    };
    let y = match corner {
        BubbleCorner::Nw | BubbleCorner::Ne => margin,
        BubbleCorner::Sw | BubbleCorner::Se => canvas.height - size.height - margin,
    };
    Rect::new(x, y, size.width, size.height)
}

/// A bubble corner snap.
#[allow(missing_docs)]
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct BubbleSnap {
    pub dx: f64,
    pub dy: f64,
    pub corner: BubbleCorner,
}

/// Snaps a dragged bubble to the nearest inset corner when it gets close.
#[must_use]
pub fn snap_bubble_corner(
    bounds: Rect,
    canvas: Size,
    threshold: f64,
    margin: f64,
) -> Option<BubbleSnap> {
    let mut best: Option<BubbleSnap> = None;
    for corner in BUBBLE_CORNERS {
        let preset = bubble_preset(
            canvas,
            Size::new(bounds.width, bounds.height),
            corner,
            margin,
        );
        let dx = preset.x - bounds.x;
        let dy = preset.y - bounds.y;
        if dx.abs() > threshold || dy.abs() > threshold {
            continue;
        }
        let distance = dx.abs() + dy.abs();
        let best_distance = best.map_or(f64::INFINITY, |snap| snap.dx.abs() + snap.dy.abs());
        if distance < best_distance {
            best = Some(BubbleSnap { dx, dy, corner });
        }
    }
    best
}

/// Moves a bubble to a corner preset, keeping its current size and rotation.
#[must_use]
pub fn place_bubble(
    transform: &Transform,
    canvas: Size,
    corner: BubbleCorner,
    margin: f64,
) -> Transform {
    let rect = effective_rect(transform);
    let preset = bubble_preset(canvas, Size::new(rect.width, rect.height), corner, margin);
    Transform {
        x: preset.x + preset.width / 2.0 - transform.width / 2.0,
        y: preset.y + preset.height / 2.0 - transform.height / 2.0,
        ..*transform
    }
}

/// Quick-resize a bubble around its centre.
#[must_use]
pub fn resize_bubble(transform: &Transform, factor: f64) -> Transform {
    let scale = safe_scale(transform);
    let center = clip_center(transform);
    let rect = effective_rect(transform);
    let width = (rect.width * factor).max(MIN_SIZE);
    let height = (rect.height * factor).max(MIN_SIZE);
    Transform {
        x: center.x - width / 2.0 / scale,
        y: center.y - height / 2.0 / scale,
        width: width / scale,
        height: height / scale,
        ..*transform
    }
}

/// Builds the padded content rectangle for a canvas.
#[must_use]
pub fn content_rect(canvas: Size, padding: f64) -> Rect {
    let width = finite(canvas.width, 1.0).max(1.0);
    let height = finite(canvas.height, 1.0).max(1.0);
    let factor = 1.0 - (clamp(finite(padding, 0.0), 0.0, 100.0) / 100.0) * 0.4;
    let inner_width = (width * factor).max(1.0);
    let inner_height = (height * factor).max(1.0);
    Rect::new(
        (width - inner_width) / 2.0,
        (height - inner_height) / 2.0,
        inner_width,
        inner_height,
    )
}
