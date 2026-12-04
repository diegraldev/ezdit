//! Fades card: the clip's ramp against black at each end.

use ezdit_model::{Clip, ClipFades};
use rune::El;

use super::super::{Host, Section, widgets};

/// Builds the video fades card.
pub fn view<S: Host>(state: &S, clip: &Clip) -> El {
    let id_in = clip.id.clone();
    let id_out = clip.id.clone();
    let fade_in = widgets::scrub(
        state,
        "fades/in",
        "Fade from black",
        clip.video_fade_in,
        0.0,
        5.0,
        0.05,
        "s",
        move |s, value| {
            s.edit_fades(
                "Fade from black",
                &id_in,
                ClipFades {
                    fade_in: Some(value),
                    fade_out: None,
                },
            );
        },
    );
    let fade_out = widgets::scrub(
        state,
        "fades/out",
        "Fade to black",
        clip.video_fade_out,
        0.0,
        5.0,
        0.05,
        "s",
        move |s, value| {
            s.edit_fades(
                "Fade to black",
                &id_out,
                ClipFades {
                    fade_in: None,
                    fade_out: Some(value),
                },
            );
        },
    );
    let reset_id = clip.id.clone();
    let reset = Box::new(move |s: &mut S| {
        s.edit_fades(
            "Reset fades",
            &reset_id,
            ClipFades {
                fade_in: Some(0.0),
                fade_out: Some(0.0),
            },
        );
    });

    widgets::section(
        state,
        Section::Fades,
        None,
        Some(("Reset fades", reset)),
        move || widgets::pair(fade_in, fade_out),
    )
}
