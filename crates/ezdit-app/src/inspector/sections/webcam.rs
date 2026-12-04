//! Webcam card: mask shape, morphs, border, shadow and background removal.

use ezdit_model::{Clip, ClipEffects, ClipPatch, MaskShape, MaskStyle, Shadow};
use rune::{El, col, row};

use super::super::pure::{self, DEFAULT_MASK_BORDER, MAX_MASK_TRANSITION, MIN_MASK_TRANSITION};
use super::super::{Host, Section, Swatch, widgets};

const SHAPES: &[(&str, &str)] = &[
    ("circle", "Circle"),
    ("rounded", "Rounded"),
    ("square", "Square"),
    ("rect", "Rectangle"),
    ("full", "Full"),
];

const BORDERS: &[Swatch] = &[
    Swatch {
        hex: "#ffffff",
        name: "White",
    },
    Swatch {
        hex: "#141310",
        name: "Black",
    },
    Swatch {
        hex: "#a9bcc9",
        name: "Steel",
    },
    Swatch {
        hex: "#e9e4d8",
        name: "Bone",
    },
];

fn shape_at(index: usize) -> MaskShape {
    match index {
        1 => MaskShape::Rounded,
        2 => MaskShape::Square,
        3 => MaskShape::Rectangle,
        4 => MaskShape::Full,
        _ => MaskShape::Circle,
    }
}

fn shape_index(shape: MaskShape) -> usize {
    match shape {
        MaskShape::Circle => 0,
        MaskShape::Rounded => 1,
        MaskShape::Square => 2,
        MaskShape::Rectangle => 3,
        MaskShape::Full => 4,
    }
}

fn shape_label(shape: MaskShape) -> &'static str {
    SHAPES
        .get(shape_index(shape))
        .map(|(_, label)| *label)
        .unwrap_or("Shape")
}

fn clip_patch(mask: MaskStyle) -> ClipPatch {
    ClipPatch {
        mask: Some(Some(mask)),
        ..Default::default()
    }
}

/// Builds the webcam card.
pub fn view<S: Host>(state: &S, clip: &Clip) -> El {
    let mask = clip.mask.clone();
    let effects = clip.effects;
    let transitions = pure::mask_transitions(mask.as_ref());
    let animated = !transitions.is_empty();
    let shape = transitions
        .last()
        .map(|frame| frame.shape)
        .or_else(|| mask.as_ref().map(|mask| mask.shape))
        .unwrap_or(MaskShape::Rounded);
    let duration = pure::mask_transition_duration(mask.as_ref());
    let border_width = mask
        .as_ref()
        .and_then(|mask| mask.border_width)
        .unwrap_or(0.0);
    let border_color = mask
        .as_ref()
        .and_then(|mask| mask.border_color.clone())
        .unwrap_or_else(|| DEFAULT_MASK_BORDER.to_owned());
    let shadow_opacity = clip
        .shadow
        .as_ref()
        .and_then(|shadow| shadow.opacity)
        .unwrap_or(0.35);
    let matte = effects.matte.unwrap_or(false);
    let softness = effects.matte_softness.unwrap_or(0.35);
    let playhead = state.playhead();
    let target = clip.id.clone();
    let fps = state.project().canvas.fps;

    let shape_id = target.clone();
    let shape_mask = mask.clone();
    let shape_tabs = widgets::tabs(
        state,
        "webcam/shape",
        SHAPES,
        shape_index(shape),
        move |s, index| {
            let next = pure::with_mask_shape(
                shape_mask.as_ref(),
                shape_at(index),
                playhead,
                animated,
                duration,
            );
            s.edit_clip("Mask shape", &shape_id, clip_patch(next));
        },
    );

    let animate_id = target.clone();
    let animate_mask = mask.clone();
    let animate = crate::ui::toggle("Animate shape changes", animated, move |s: &mut S, on| {
        let next = if on {
            pure::add_mask_transition(animate_mask.as_ref(), playhead, shape, duration)
        } else {
            pure::clear_mask_transitions(animate_mask.as_ref(), playhead)
        };
        s.edit_clip("Animate mask", &animate_id, clip_patch(next));
    });

    let duration_id = target.clone();
    let duration_mask = mask.clone();
    let transition = widgets::slider(
        state,
        "webcam/transition",
        "Transition",
        (duration * 1000.0) as f32,
        (MIN_MASK_TRANSITION * 1000.0) as f32,
        (MAX_MASK_TRANSITION * 1000.0) as f32,
        "ms",
        !animated,
        move |s, value| {
            let next =
                pure::set_mask_transition_duration(duration_mask.as_ref(), value as f64 / 1000.0);
            s.edit_clip("Mask transition", &duration_id, clip_patch(next));
        },
    );

    let mut morphs = col().w_full().gap(3.0);
    for frame in &transitions {
        let time = frame.time;
        let remove_id = target.clone();
        let remove_mask = mask.clone();
        morphs = morphs.child(
            row()
                .w_full()
                .h(24.0)
                .px(6.0)
                .gap(6.0)
                .items_center()
                .radius(5.0)
                .fill(crate::theme::palette().sunken)
                .child(super::super::meta(crate::shell::timecode(time, fps)))
                .child(
                    rune::text(shape_label(frame.shape))
                        .font(rune::tok::TextStyle::new(10.0, 440.0))
                        .color(crate::theme::palette().faint)
                        .grow(1.0)
                        .truncate(),
                )
                .child(crate::ui::icon_button(
                    &crate::icons::Trash,
                    "Delete shape transition",
                    crate::ui::Size::Sm,
                    move |s: &mut S| {
                        let next = pure::remove_mask_transition(remove_mask.as_ref(), time);
                        s.edit_clip("Delete shape transition", &remove_id, clip_patch(next));
                    },
                )),
        );
    }

    let border_id = target.clone();
    let border_mask = mask.clone();
    let border = widgets::slider(
        state,
        "webcam/border",
        "Border",
        border_width as f32,
        0.0,
        24.0,
        "px",
        false,
        move |s, value| {
            let mut next = border_mask.clone().unwrap_or_default();
            next.border_width = Some(value as f64);
            s.edit_clip("Mask border", &border_id, clip_patch(next));
        },
    );

    let color_id = target.clone();
    let color_mask = mask.clone();
    let colors = widgets::colors(
        state,
        "webcam/border-color",
        "Border colour",
        &border_color,
        BORDERS,
        move |s, hex| {
            let mut next = color_mask.clone().unwrap_or_default();
            next.border_color = Some(hex.to_owned());
            s.edit_clip("Border colour", &color_id, clip_patch(next));
        },
    );

    let shadow_id = target.clone();
    let shadow = widgets::slider(
        state,
        "webcam/shadow",
        "Shadow",
        (shadow_opacity * 100.0) as f32,
        0.0,
        100.0,
        "%",
        false,
        move |s, value| {
            let next = Shadow {
                opacity: Some(value as f64 / 100.0),
                ..Default::default()
            };
            s.edit_clip(
                "Webcam shadow",
                &shadow_id,
                ClipPatch {
                    shadow: Some(Some(next)),
                    ..Default::default()
                },
            );
        },
    );

    let matte_id = target.clone();
    let matte_toggle = crate::ui::toggle("Remove background", matte, move |s: &mut S, on| {
        s.edit_clip(
            "Remove background",
            &matte_id,
            ClipPatch {
                effects: Some(ClipEffects {
                    matte: Some(on),
                    ..effects
                }),
                ..Default::default()
            },
        );
    });
    let softness_id = target;
    let softness_slider = widgets::slider(
        state,
        "webcam/softness",
        "Edge softness",
        (softness * 100.0) as f32,
        0.0,
        100.0,
        "%",
        !matte,
        move |s, value| {
            s.edit_clip(
                "Edge softness",
                &softness_id,
                ClipPatch {
                    effects: Some(ClipEffects {
                        matte_softness: Some(value as f64 / 100.0),
                        ..effects
                    }),
                    ..Default::default()
                },
            );
        },
    );

    widgets::section(state, Section::Webcam, None, None, move || {
        col()
            .gap(8.0)
            .child(shape_tabs)
            .child(animate)
            .child(transition)
            .child(morphs)
            .child(crate::ui::hairline())
            .child(border)
            .child(colors)
            .child(shadow)
            .child(crate::ui::hairline())
            .child(matte_toggle)
            .child(softness_slider)
    })
}
