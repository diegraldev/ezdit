//! Audio card: mute, gain and fades.

use ezdit_model::{Clip, ClipFades, ClipPatch};
use rune::{El, col};

use super::super::{Host, Section, widgets};

/// Builds the audio card.
pub fn view<S: Host>(state: &S, clip: &Clip) -> El {
    let max_fade = clip.duration.clamp(0.1, 5.0);
    let default_fade = (0.15_f64).min(clip.duration / 2.0);
    let muted = clip.muted;
    let mute_id = clip.id.clone();
    let volume_id = clip.id.clone();
    let fade_in_id = clip.id.clone();
    let fade_out_id = clip.id.clone();
    let reset_id = clip.id.clone();

    let mute = crate::ui::toggle("Mute clip", muted, move |s: &mut S, on| {
        s.edit_clip(
            "Mute clip",
            &mute_id,
            ClipPatch {
                muted: Some(on),
                ..Default::default()
            },
        );
    });
    let volume = widgets::slider(
        state,
        "audio/volume",
        "Volume",
        (clip.volume * 100.0) as f32,
        0.0,
        150.0,
        "%",
        muted,
        move |s, value| {
            s.set_volume("Volume", &volume_id, value as f64 / 100.0);
        },
    );
    let fade_in = widgets::scrub(
        state,
        "audio/fade-in",
        "Fade in",
        clip.fade_in,
        0.0,
        max_fade,
        0.05,
        "s",
        move |s, value| {
            s.edit_fades(
                "Fade in",
                &fade_in_id,
                ClipFades {
                    fade_in: Some(value),
                    fade_out: None,
                },
            );
        },
    );
    let fade_out = widgets::scrub(
        state,
        "audio/fade-out",
        "Fade out",
        clip.fade_out,
        0.0,
        max_fade,
        0.05,
        "s",
        move |s, value| {
            s.edit_fades(
                "Fade out",
                &fade_out_id,
                ClipFades {
                    fade_in: None,
                    fade_out: Some(value),
                },
            );
        },
    );

    let reset = Box::new(move |s: &mut S| {
        let reset_id = reset_id.clone();
        s.edit_project("Reset audio", move |project| {
            for track in &mut project.tracks {
                for item in &mut track.clips {
                    if item.id != reset_id {
                        continue;
                    }
                    item.muted = false;
                    item.volume = 1.0;
                    item.fade_in = default_fade;
                    item.fade_out = default_fade;
                    return true;
                }
            }
            false
        });
    });

    widgets::section(
        state,
        Section::Audio,
        None,
        Some(("Reset audio", reset)),
        move || {
            col()
                .gap(8.0)
                .child(mute)
                .child(volume)
                .child(widgets::pair(fade_in, fade_out))
        },
    )
}
