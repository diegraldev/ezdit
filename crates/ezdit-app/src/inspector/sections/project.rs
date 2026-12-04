//! Canvas card: the project's resolution, frame rate, duration and track mix.

use rune::{El, col, row};

use super::super::{Host, Section, widgets};

/// Builds the canvas overview card.
pub fn view<S: Host>(state: &S) -> El {
    let project = state.project();
    let video_tracks = project
        .tracks
        .iter()
        .filter(|track| track.kind == ezdit_model::TrackKind::Video)
        .count();
    let audio_tracks = project.tracks.len().saturating_sub(video_tracks);
    let duration = if project.clips().next().is_some() {
        crate::shell::timecode(project.duration(), project.canvas.fps)
    } else {
        "00:00:00:00".to_owned()
    };

    widgets::section(state, Section::Canvas, None, None, move || {
        col()
            .gap(6.0)
            .child(
                row()
                    .w_full()
                    .gap(6.0)
                    .child(widgets::stat(
                        "RESOLUTION",
                        format!("{}×{}", project.canvas.width, project.canvas.height),
                    ))
                    .child(widgets::stat(
                        "FRAME RATE",
                        format!("{:.0} fps", project.canvas.fps),
                    )),
            )
            .child(
                row()
                    .w_full()
                    .gap(6.0)
                    .child(widgets::stat("DURATION", duration))
                    .child(widgets::stat(
                        "TRACKS",
                        format!("{video_tracks} video · {audio_tracks} audio"),
                    )),
            )
    })
}
