//! Preview fitting and coordinate mapping.

use ezdit_core::{Point, Rect, Size, Viewport};

fn finite(value: f64, fallback: f64) -> f64 {
    if value.is_finite() { value } else { fallback }
}

fn is_finite_rect(rect: Rect) -> bool {
    rect.x.is_finite() && rect.y.is_finite() && rect.width.is_finite() && rect.height.is_finite()
}

/// Writes the preview viewport for a project frame, reusing `out`.
///
/// The composition is fitted inside the padded stage. `content` may carry the main clip's
/// project-space bounds; when it overflows the canvas the fit target grows to the union.
pub fn write_fit_viewport(
    out: &mut Viewport,
    canvas_width: f64,
    canvas_height: f64,
    box_width: f64,
    box_height: f64,
    padding: f64,
    content: Option<Rect>,
) -> &mut Viewport {
    let safe_canvas_width = finite(canvas_width, 1.0).max(1.0);
    let safe_canvas_height = finite(canvas_height, 1.0).max(1.0);
    let safe_box_width = finite(box_width, 1.0).max(1.0);
    let safe_box_height = finite(box_height, 1.0).max(1.0);
    let safe_padding = finite(padding, 0.0).max(0.0);
    let available_width = (safe_box_width - safe_padding * 2.0).max(1.0);
    let available_height = (safe_box_height - safe_padding * 2.0).max(1.0);

    let mut min_x = 0.0_f64;
    let mut min_y = 0.0_f64;
    let mut max_x = safe_canvas_width;
    let mut max_y = safe_canvas_height;
    if let Some(content) = content.filter(|rect| is_finite_rect(*rect)) {
        min_x = min_x.min(content.x);
        min_y = min_y.min(content.y);
        max_x = max_x.max(content.x + content.width);
        max_y = max_y.max(content.y + content.height);
    }
    let target_width = (max_x - min_x).max(1.0);
    let target_height = (max_y - min_y).max(1.0);
    let scale = (available_width / target_width)
        .min(available_height / target_height)
        .max(1e-6);

    out.scale = scale;
    out.offset_x = (safe_box_width - target_width * scale) / 2.0 - min_x * scale;
    out.offset_y = (safe_box_height - target_height * scale) / 2.0 - min_y * scale;
    out
}

/// Convenience allocation for one-off layout and tests.
#[must_use]
pub fn fit_viewport(canvas: Size, box_size: Size, padding: f64, content: Option<Rect>) -> Viewport {
    let mut out = Viewport::default();
    write_fit_viewport(
        &mut out,
        canvas.width,
        canvas.height,
        box_size.width,
        box_size.height,
        padding,
        content,
    );
    out
}

/// Fits a project frame inside a preview box, letterboxing as needed.
#[must_use]
pub fn fit_project(
    project_width: f64,
    project_height: f64,
    box_width: f64,
    box_height: f64,
    padding: f64,
) -> Viewport {
    fit_viewport(
        Size::new(project_width, project_height),
        Size::new(box_width, box_height),
        padding,
        None,
    )
}

/// Largest axis-aligned box by area; the main clip in the preview.
#[must_use]
pub fn largest_rect(rects: &[Rect]) -> Option<Rect> {
    let mut best: Option<Rect> = None;
    let mut best_area = 0.0;
    for rect in rects {
        if !is_finite_rect(*rect) {
            continue;
        }
        let area = rect.width.max(0.0) * rect.height.max(0.0);
        if area > best_area {
            best_area = area;
            best = Some(*rect);
        }
    }
    best
}

/// Maps a world-space point to preview pixels.
#[must_use]
pub fn world_to_viewport(viewport: Viewport, x: f64, y: f64) -> Point {
    Point::new(
        viewport.offset_x + x * viewport.scale,
        viewport.offset_y + y * viewport.scale,
    )
}

/// Maps a preview-space point back to project pixels.
#[must_use]
pub fn viewport_to_world(viewport: Viewport, x: f64, y: f64) -> Point {
    let scale = if viewport.scale > 0.0 {
        viewport.scale
    } else {
        1.0
    };
    Point::new(
        (x - viewport.offset_x) / scale,
        (y - viewport.offset_y) / scale,
    )
}
