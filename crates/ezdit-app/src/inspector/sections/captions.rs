//! Captions card: the caption list and the selected caption's timing and typography.

use ezdit_model::{Caption, CaptionFont, CaptionPatch, CaptionPosition, CaptionStyle};
use rune::{El, col, row};

use super::super::pure;
use super::super::{Host, Section, sorted_captions, widgets};

const FONTS: &[(&str, &str)] = &[("sans", "Sans"), ("serif", "Serif"), ("mono", "Mono")];
const POSITIONS: &[(&str, &str)] = &[("top", "Top"), ("middle", "Middle"), ("bottom", "Bottom")];

fn font_index(font: CaptionFont) -> usize {
    match font {
        CaptionFont::Sans => 0,
        CaptionFont::Serif => 1,
        CaptionFont::Mono => 2,
    }
}

fn font_at(index: usize) -> CaptionFont {
    match index {
        1 => CaptionFont::Serif,
        2 => CaptionFont::Mono,
        _ => CaptionFont::Sans,
    }
}

fn position_index(position: CaptionPosition) -> usize {
    match position {
        CaptionPosition::Top => 0,
        CaptionPosition::Middle => 1,
        CaptionPosition::Bottom => 2,
    }
}

fn position_at(index: usize) -> CaptionPosition {
    match index {
        0 => CaptionPosition::Top,
        1 => CaptionPosition::Middle,
        _ => CaptionPosition::Bottom,
    }
}

fn write_style<S: Host>(state: &mut S, caption: &Caption, style: CaptionStyle) {
    state.edit_caption(
        "Caption style",
        &caption.id,
        CaptionPatch {
            style: Some(Some(style)),
            ..Default::default()
        },
    );
}

/// Builds the captions card.
pub fn view<S: Host>(state: &S) -> El {
    let p = crate::theme::palette();
    let project = state.project();
    let fps = project.canvas.fps;
    let captions = sorted_captions(project);
    let selected = state.ui().selected_caption.clone();
    let badge = (!captions.is_empty()).then(|| captions.len().to_string());

    if captions.is_empty() {
        return widgets::section(state, Section::Captions, None, None, || {
            col()
                .gap(8.0)
                .child(widgets::note(
                    "No captions yet. Word-level captions are generated from the timeline audio in \
                     the ML stage (T4).",
                ))
                .child(
                    crate::ui::button(
                        "Generate captions",
                        crate::ui::Variant::Secondary,
                        crate::ui::Size::Sm,
                        |_: &mut S| {},
                    )
                    .w_full()
                    .disabled(true)
                    .opacity(0.4),
                )
        });
    }

    let active = captions
        .iter()
        .find(|caption| selected.as_ref() == Some(&caption.id))
        .or_else(|| captions.first());
    let Some(active) = active.cloned() else {
        return col();
    };
    let style = pure::resolve_caption_style(&active);

    let mut list = col()
        .w_full()
        .gap(3.0)
        .max_h(132.0)
        .scroll(rune::ScrollSpec::default());
    for caption in &captions {
        let id = caption.id.clone();
        let is_active = caption.id == active.id;
        list = list.child(
            row()
                .key(format!("caption/{}", caption.id))
                .role("option")
                .label(caption.text.clone())
                .checked(is_active)
                .focusable(true)
                .w_full()
                .h(26.0)
                .px(6.0)
                .gap(6.0)
                .items_center()
                .radius(5.0)
                .fill(if is_active { p.steel_soft } else { p.sunken })
                .border(1.0, if is_active { p.line_control } else { p.line })
                .hover_fill(p.hover)
                .on_press(move |s: &mut S| {
                    s.ui_mut().selected_caption = Some(id.clone());
                })
                .child(super::super::meta(crate::shell::timecode(
                    caption.start,
                    fps,
                )))
                .child(
                    rune::text(caption.text.clone())
                        .font(rune::tok::TextStyle::new(10.5, 440.0))
                        .color(if is_active { p.ink } else { p.muted })
                        .grow(1.0)
                        .min_w(0.0)
                        .truncate(),
                ),
        );
    }

    let start_id = active.id.clone();
    let active_for_start = active.clone();
    let start = widgets::scrub(
        state,
        "captions/start",
        "Start",
        active.start,
        0.0,
        3600.0,
        0.01,
        "s",
        move |s, value| {
            let next = pure::retime_caption(&active_for_start, value, active_for_start.end);
            s.edit_caption(
                "Caption start",
                &start_id,
                CaptionPatch {
                    start: Some(next.start),
                    end: Some(next.end),
                    words: Some(next.words),
                    ..Default::default()
                },
            );
        },
    );
    let end_id = active.id.clone();
    let active_for_end = active.clone();
    let end = widgets::scrub(
        state,
        "captions/end",
        "End",
        active.end,
        active.start + pure::MIN_CAPTION_DURATION,
        3600.0,
        0.01,
        "s",
        move |s, value| {
            let next = pure::retime_caption(&active_for_end, active_for_end.start, value);
            s.edit_caption(
                "Caption end",
                &end_id,
                CaptionPatch {
                    start: Some(next.start),
                    end: Some(next.end),
                    words: Some(next.words),
                    ..Default::default()
                },
            );
        },
    );

    let font_style = style.clone();
    let font_active = active.clone();
    let fonts = widgets::tabs(
        state,
        "captions/font",
        FONTS,
        font_index(style.font),
        move |s, index| {
            let mut next = font_style.clone();
            next.font = font_at(index);
            write_style(s, &font_active, next);
        },
    );

    let size_style = style.clone();
    let size_active = active.clone();
    let size = widgets::scrub(
        state,
        "captions/size",
        "Size",
        style.size,
        16.0,
        96.0,
        1.0,
        "px",
        move |s, value| {
            let mut next = size_style.clone();
            next.size = value;
            write_style(s, &size_active, next);
        },
    );

    let position_style = style.clone();
    let position_active = active.clone();
    let positions = widgets::tabs(
        state,
        "captions/position",
        POSITIONS,
        position_index(style.position),
        move |s, index| {
            let mut next = position_style.clone();
            next.position = position_at(index);
            write_style(s, &position_active, next);
        },
    );

    let highlight_style = style.clone();
    let highlight_active = active.clone();
    let highlight = crate::ui::toggle(
        "Highlight current word",
        style.highlight_word,
        move |s: &mut S, on| {
            let mut next = highlight_style.clone();
            next.highlight_word = on;
            write_style(s, &highlight_active, next);
        },
    );

    widgets::section(state, Section::Captions, badge, None, move || {
        col()
            .gap(8.0)
            .child(list)
            .child(crate::ui::hairline())
            .child(widgets::pair(start, end))
            .child(crate::ui::section_label("TYPOGRAPHY"))
            .child(fonts)
            .child(size)
            .child(crate::ui::section_label("POSITION"))
            .child(positions)
            .child(highlight)
            .child(widgets::note(
                "Edit caption text on the timeline lane; captions follow the speech timing \
                 proportionally when retimed here.",
            ))
    })
}
