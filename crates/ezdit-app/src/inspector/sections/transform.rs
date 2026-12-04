//! Transform card: placement, size, scale, opacity and rotation.

use ezdit_model::{Clip, TransformPatch};
use rune::{El, col};

use super::super::{Host, Section, widgets};

/// Builds the transform card for one clip.
pub fn view<S: Host>(state: &S, clip: &Clip) -> El {
    let transform = clip.transform;
    let canvas = state.project().canvas;
    let target = clip.id.clone();

    let field = |label: &'static str,
                 id: &'static str,
                 value: f64,
                 min: f64,
                 max: f64,
                 step: f64,
                 suffix: &'static str,
                 build: fn(f64) -> TransformPatch|
     -> El {
        let clip_id = target.clone();
        widgets::scrub(
            state,
            id,
            label,
            value,
            min,
            max,
            step,
            suffix,
            move |s, next| {
                s.edit_transform("Transform", &clip_id, build(next));
            },
        )
    };

    let x = field(
        "X",
        "transform/x",
        transform.x,
        -4000.0,
        4000.0,
        1.0,
        "px",
        |v| TransformPatch {
            x: Some(v),
            ..Default::default()
        },
    );
    let y = field(
        "Y",
        "transform/y",
        transform.y,
        -4000.0,
        4000.0,
        1.0,
        "px",
        |v| TransformPatch {
            y: Some(v),
            ..Default::default()
        },
    );
    let width = field(
        "Width",
        "transform/width",
        transform.width,
        16.0,
        8000.0,
        1.0,
        "px",
        |v| TransformPatch {
            width: Some(v),
            ..Default::default()
        },
    );
    let height = field(
        "Height",
        "transform/height",
        transform.height,
        16.0,
        8000.0,
        1.0,
        "px",
        |v| TransformPatch {
            height: Some(v),
            ..Default::default()
        },
    );

    let scale_id = target.clone();
    let scale = widgets::slider(
        state,
        "transform/scale",
        "Scale",
        (transform.scale * 100.0) as f32,
        10.0,
        400.0,
        "%",
        false,
        move |s, value| {
            s.edit_transform(
                "Scale",
                &scale_id,
                TransformPatch {
                    scale: Some(value as f64 / 100.0),
                    ..Default::default()
                },
            );
        },
    );
    let opacity_id = target.clone();
    let opacity = widgets::slider(
        state,
        "transform/opacity",
        "Opacity",
        (transform.opacity * 100.0) as f32,
        0.0,
        100.0,
        "%",
        false,
        move |s, value| {
            s.edit_transform(
                "Opacity",
                &opacity_id,
                TransformPatch {
                    opacity: Some(value as f64 / 100.0),
                    ..Default::default()
                },
            );
        },
    );
    let rotation_id = target.clone();
    let rotation = widgets::scrub(
        state,
        "transform/rotation",
        "Rotate",
        transform.rotation,
        -180.0,
        180.0,
        1.0,
        "°",
        move |s, value| {
            s.edit_transform(
                "Rotate",
                &rotation_id,
                TransformPatch {
                    rotation: Some(value),
                    ..Default::default()
                },
            );
        },
    );

    let restore = TransformPatch {
        x: Some(((canvas.width as f64 - transform.width.min(canvas.width as f64)) / 2.0).round()),
        y: Some(
            ((canvas.height as f64 - transform.height.min(canvas.height as f64)) / 2.0).round(),
        ),
        width: Some(transform.width.min(canvas.width as f64)),
        height: Some(transform.height.min(canvas.height as f64)),
        scale: Some(1.0),
        rotation: Some(0.0),
        opacity: Some(1.0),
        radius: None,
    };
    let reset_id = target;
    let reset = Box::new(move |s: &mut S| {
        s.edit_transform("Reset transform", &reset_id, restore);
    });

    widgets::section(
        state,
        Section::Transform,
        None,
        Some(("Reset transform", reset)),
        move || {
            col()
                .gap(6.0)
                .child(widgets::pair(x, y))
                .child(widgets::pair(width, height))
                .child(scale)
                .child(widgets::pair(opacity, rotation))
        },
    )
}
