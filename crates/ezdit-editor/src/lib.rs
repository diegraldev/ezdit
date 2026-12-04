#![forbid(unsafe_code)]

//! Pure editor logic: timeline math, selection, snapping, pending gestures, timecode and shortcuts.
//!
//! This crate never touches the DOM, `wgpu`, decoding or the store. UI widgets call into these
//! functions and apply the resulting commands to `ezdit-model`'s [`Store`](ezdit_model::Store).

use ezdit_core::{ClipId, TrackId};
use ezdit_model::{Clip, Project, Track};
use serde::{Deserialize, Serialize};

/// What is selected in the editor.
#[allow(missing_docs)]
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Selection {
    pub clip_id: Option<ClipId>,
    pub track_id: Option<TrackId>,
    pub caption_id: Option<String>,
    pub blur_id: Option<String>,
    pub zoom_id: Option<String>,
    pub keystroke_id: Option<String>,
}

impl Selection {
    /// Returns `true` when nothing is selected.
    #[must_use]
    pub fn is_empty(&self) -> bool {
        self.clip_id.is_none()
            && self.track_id.is_none()
            && self.caption_id.is_none()
            && self.blur_id.is_none()
            && self.zoom_id.is_none()
            && self.keystroke_id.is_none()
    }

    /// Selects one clip and clears lane selections.
    pub fn select_clip(&mut self, clip: Option<ClipId>) {
        *self = Self {
            clip_id: clip,
            ..Self::default()
        };
    }
}

/// Horizontal timeline mapping: pixels per second and the visible origin.
#[allow(missing_docs)]
#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TimelineView {
    pub pixels_per_second: f64,
    pub scroll_seconds: f64,
    pub width: f64,
}

impl Default for TimelineView {
    fn default() -> Self {
        Self {
            pixels_per_second: 80.0,
            scroll_seconds: 0.0,
            width: 1200.0,
        }
    }
}

impl TimelineView {
    /// Converts a timeline time into a content-space X coordinate.
    #[must_use]
    pub fn x_at_time(&self, time: f64) -> f64 {
        (time - self.scroll_seconds) * self.pixels_per_second
    }

    /// Converts a content-space X coordinate into timeline seconds.
    #[must_use]
    pub fn time_at_x(&self, x: f64) -> f64 {
        self.scroll_seconds + x / self.pixels_per_second.max(f64::EPSILON)
    }

    /// Returns the visible time range.
    #[must_use]
    pub fn visible_range(&self) -> (f64, f64) {
        let end = self.scroll_seconds + self.width / self.pixels_per_second.max(f64::EPSILON);
        (self.scroll_seconds, end)
    }
}

/// A candidate edge or playhead the user can snap to.
#[allow(missing_docs)]
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct SnapTarget {
    pub time: f64,
    pub kind: SnapKind,
}

/// What produced a snap target.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum SnapKind {
    /// Clip start.
    ClipStart,
    /// Clip end.
    ClipEnd,
    /// Playhead.
    Playhead,
    /// Zero.
    Origin,
}

/// Returns the closest snap target within `threshold` seconds, or `time` unchanged.
#[must_use]
pub fn snap_time(targets: &[SnapTarget], time: f64, threshold: f64) -> f64 {
    let mut best = time;
    let mut best_distance = threshold.max(0.0);
    for target in targets {
        let distance = (target.time - time).abs();
        if distance <= best_distance {
            best_distance = distance;
            best = target.time;
        }
    }
    best
}

/// Collects snap targets from every visible clip on a track.
#[must_use]
pub fn track_snap_targets(track: &Track, playhead: f64) -> Vec<SnapTarget> {
    let mut targets = Vec::with_capacity(track.clips.len() * 2 + 2);
    targets.push(SnapTarget {
        time: 0.0,
        kind: SnapKind::Origin,
    });
    targets.push(SnapTarget {
        time: playhead,
        kind: SnapKind::Playhead,
    });
    for clip in &track.clips {
        targets.push(SnapTarget {
            time: clip.start,
            kind: SnapKind::ClipStart,
        });
        targets.push(SnapTarget {
            time: clip.start + clip.duration,
            kind: SnapKind::ClipEnd,
        });
    }
    targets
}

/// A clip being dragged, before the edit is committed.
#[allow(missing_docs)]
#[derive(Clone, Debug, PartialEq)]
pub struct PendingClipMove {
    pub clip_id: ClipId,
    pub from_track: TrackId,
    pub to_track: TrackId,
    pub start: f64,
    pub duration: f64,
}

/// Pending, uncommitted edits for one gesture.
#[allow(missing_docs)]
#[derive(Clone, Debug, Default)]
pub struct PendingOps {
    pub clip_move: Option<PendingClipMove>,
    pub playhead: f64,
    pub snap_lines: Vec<f64>,
}

impl PendingOps {
    /// Clears every pending edit, keeping the playhead.
    pub fn clear(&mut self) {
        self.clip_move = None;
        self.snap_lines.clear();
    }

    /// Returns `true` when the gesture has edits to commit.
    #[must_use]
    pub fn is_dirty(&self) -> bool {
        self.clip_move.is_some() || !self.snap_lines.is_empty()
    }
}

/// Formats a time for the transport readout.
#[must_use]
pub fn format_timecode(time: f64, fps: f64) -> String {
    let _ = (time, fps);
    unimplemented!("T1.6 implements timecode formatting")
}

/// Formats a duration for clip badges, omitting hours under one hour.
#[must_use]
pub fn format_duration(time: f64) -> String {
    let _ = time;
    unimplemented!("T1.6 implements duration formatting")
}

/// Returns the clip whose rect contains a project point, top-most first.
#[must_use]
pub fn clip_at_point(project: &Project, x: f64, y: f64) -> Option<&Clip> {
    let _ = (project, x, y);
    unimplemented!("T1.6 implements hit testing")
}

/// Scrolls the view so `time` stays visible, keeping a margin.
pub fn ensure_time_visible(view: &mut TimelineView, time: f64, margin: f64) {
    let margin = margin.max(0.0);
    let (start, end) = view.visible_range();
    if time < start + margin {
        view.scroll_seconds = (time - margin).max(0.0);
    } else if time > end - margin {
        view.scroll_seconds =
            (time - view.width / view.pixels_per_second.max(f64::EPSILON) + margin).max(0.0);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn timeline_mapping_round_trips() {
        let view = TimelineView {
            pixels_per_second: 100.0,
            scroll_seconds: 2.0,
            width: 800.0,
        };
        assert_eq!(view.x_at_time(3.0), 100.0);
        assert_eq!(view.time_at_x(100.0), 3.0);
        assert_eq!(view.visible_range(), (2.0, 10.0));
    }

    #[test]
    fn snap_picks_the_closest_target_inside_the_threshold() {
        let targets = [
            SnapTarget {
                time: 1.0,
                kind: SnapKind::ClipStart,
            },
            SnapTarget {
                time: 2.0,
                kind: SnapKind::ClipEnd,
            },
        ];
        assert_eq!(snap_time(&targets, 1.1, 0.2), 1.0);
        assert_eq!(snap_time(&targets, 1.25, 0.2), 1.25);
    }

    #[test]
    fn ensure_time_visible_scrolls_both_ways() {
        let mut view = TimelineView {
            scroll_seconds: 5.0,
            ..TimelineView::default()
        };
        ensure_time_visible(&mut view, 20.0, 1.0);
        assert!(view.scroll_seconds > 5.0);
        ensure_time_visible(&mut view, 0.0, 1.0);
        assert_eq!(view.scroll_seconds, 0.0);
    }

    #[test]
    fn selection_defaults_to_empty() {
        let mut selection = Selection::default();
        assert!(selection.is_empty());
        selection.select_clip(Some(ClipId::from("c")));
        assert!(!selection.is_empty());
    }
}
