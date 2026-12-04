//! Timeline geometry: mapping, ruler ticks, lane layout, snapping and fades.

use std::collections::HashSet;

use ezdit_core::{ClipId, Rect};
use ezdit_model::{Clip, Project, Track, TrackKind};
use serde::{Deserialize, Serialize};

use crate::timecode::format_ruler_time;
use crate::util::{clamp, js_round, round_time};

/// Toolbar height above the ruler.
pub const TIMELINE_TOOLBAR_HEIGHT: f64 = 36.0;
/// The shell's default timeline panel height.
pub const DEFAULT_TIMELINE_HEIGHT: f64 = 304.0;
/// Ruler height.
pub const RULER_HEIGHT: f64 = 28.0;
/// Width of the track label column.
pub const LABEL_WIDTH: f64 = 176.0;
/// Effects lane height.
pub const EFFECTS_LANE_HEIGHT: f64 = 28.0;
/// Add-video strip height.
pub const TOP_STRIP_HEIGHT: f64 = 20.0;
/// Divider between video and audio tracks.
pub const DIVIDER_HEIGHT: f64 = 18.0;
/// Add-audio strip height.
pub const BOTTOM_STRIP_HEIGHT: f64 = 18.0;
/// Captions lane height.
pub const CAPTIONS_LANE_HEIGHT: f64 = 30.0;
/// Collapsed lanes keep an add affordance.
pub const ADD_STRIP_HEIGHT: f64 = 24.0;
/// Below this viewport height the timeline drops to compact density.
pub const COMPACT_VIEWPORT_HEIGHT: f64 = 860.0;
/// Shortest clip the timeline allows.
pub const MIN_CLIP_DURATION: f64 = 0.1;
/// Minimum horizontal zoom.
pub const MIN_PIXELS_PER_SECOND: f64 = 8.0;
/// Maximum horizontal zoom.
pub const MAX_PIXELS_PER_SECOND: f64 = 480.0;
/// Default horizontal zoom.
pub const DEFAULT_PIXELS_PER_SECOND: f64 = 70.0;
/// Snap threshold in screen pixels.
pub const SNAP_THRESHOLD_PX: f64 = 8.0;
/// How close two clip edges must be to count as a crossfade candidate.
pub const CROSSFADE_EPSILON: f64 = 0.03;

const TICK_STEPS: [f64; 13] = [
    0.1, 0.25, 0.5, 1.0, 2.0, 5.0, 10.0, 15.0, 30.0, 60.0, 120.0, 300.0, 600.0,
];

/// Clamps a horizontal zoom to the supported range.
#[must_use]
pub fn clamp_pixels_per_second(value: f64) -> f64 {
    if !value.is_finite() {
        return DEFAULT_PIXELS_PER_SECOND;
    }
    clamp(value, MIN_PIXELS_PER_SECOND, MAX_PIXELS_PER_SECOND)
}

/// Converts a timeline time to a content-space x coordinate (never negative).
#[must_use]
pub fn time_to_x(time: f64, pixels_per_second: f64) -> f64 {
    (time * pixels_per_second).max(0.0)
}

/// Converts a content-space x coordinate to seconds (never negative).
#[must_use]
pub fn x_to_time(x: f64, pixels_per_second: f64) -> f64 {
    (x / pixels_per_second).max(0.0)
}

/// Smallest "nice" interval whose major ticks are at least `min_spacing_px` apart.
#[must_use]
pub fn major_tick_interval(pixels_per_second: f64, min_spacing_px: f64) -> f64 {
    for step in TICK_STEPS {
        if step * pixels_per_second >= min_spacing_px {
            return step;
        }
    }
    600.0
}

/// Alias for [`major_tick_interval`] with the default spacing.
#[must_use]
pub fn tick_interval(pixels_per_second: f64) -> f64 {
    major_tick_interval(pixels_per_second, 78.0)
}

/// One ruler tick.
#[allow(missing_docs)]
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RulerTick {
    pub time: f64,
    pub major: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub label: Option<String>,
}

/// A half-open visible time window.
#[allow(missing_docs)]
#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TimeRange {
    pub start: f64,
    pub end: f64,
}

/// Builds ruler ticks, optionally limited to a visible window.
#[must_use]
pub fn build_ticks(
    duration: f64,
    pixels_per_second: f64,
    range: Option<TimeRange>,
) -> Vec<RulerTick> {
    let safe_duration = duration.max(0.0);
    let major = major_tick_interval(pixels_per_second, 78.0);
    let minor = major / 5.0;
    let fraction_digits = u32::from(major < 1.0);
    let mut ticks = Vec::new();
    let last_time = safe_duration + major;
    let max_ticks = 5000usize;
    let first_time = range.map_or(0.0, |range| (range.start - minor).max(0.0));
    let end_time = range.map_or(last_time, |range| last_time.min(range.end + minor));
    let mut index = (first_time / minor - 1e-9).floor().max(0.0) as i64;
    loop {
        if ticks.len() >= max_ticks {
            break;
        }
        let raw_time = index as f64 * minor;
        if raw_time > end_time + 1e-9 {
            break;
        }
        let time = round_time(raw_time);
        let is_major = index % 5 == 0;
        ticks.push(RulerTick {
            time,
            major: is_major,
            label: is_major.then(|| format_ruler_time(time, fraction_digits)),
        });
        index += 1;
    }
    ticks
}

/// Total scrollable timeline width in pixels.
#[must_use]
pub fn timeline_width(duration: f64, pixels_per_second: f64) -> f64 {
    (time_to_x(duration, pixels_per_second) + 240.0).max(640.0)
}

/// The time window currently on screen, expanded by an overscan band.
#[must_use]
pub fn visible_time_range(
    scroll_left: f64,
    viewport_width: f64,
    pixels_per_second: f64,
    label_width: f64,
    overscan_px: f64,
) -> TimeRange {
    if viewport_width <= 0.0 {
        return TimeRange {
            start: 0.0,
            end: f64::INFINITY,
        };
    }
    let pps = pixels_per_second.max(f64::EPSILON);
    let left = (scroll_left - label_width - overscan_px).max(0.0);
    let right = (scroll_left + viewport_width - label_width + overscan_px).max(0.0);
    TimeRange {
        start: left / pps,
        end: right / pps,
    }
}

/// Returns `true` when a clip intersects a time range.
#[must_use]
pub fn clip_intersects_range(start: f64, duration: f64, range: TimeRange) -> bool {
    start + duration >= range.start && start <= range.end
}

/// Timeline density name.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum TimelineDensityName {
    /// Full-size lanes.
    Normal,
    /// Reduced lane heights for short viewports.
    Compact,
}

/// Lane metrics for one density.
#[allow(missing_docs)]
#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TimelineDensity {
    pub name: TimelineDensityName,
    pub track_height: TrackHeight,
    pub effects_lane: f64,
    pub top_strip: f64,
    pub divider: f64,
    pub bottom_strip: f64,
    pub captions_lane: f64,
    pub add_strip: f64,
}

/// Video and audio track heights.
#[allow(missing_docs)]
#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TrackHeight {
    pub video: f64,
    pub audio: f64,
}

/// Normal density metrics.
#[must_use]
pub fn density_metrics(name: TimelineDensityName) -> TimelineDensity {
    let (video, audio) = match name {
        TimelineDensityName::Normal => (48.0, 38.0),
        TimelineDensityName::Compact => (42.0, 34.0),
    };
    TimelineDensity {
        name,
        track_height: TrackHeight { video, audio },
        effects_lane: EFFECTS_LANE_HEIGHT,
        top_strip: match name {
            TimelineDensityName::Normal => TOP_STRIP_HEIGHT,
            TimelineDensityName::Compact => 18.0,
        },
        divider: DIVIDER_HEIGHT,
        bottom_strip: match name {
            TimelineDensityName::Normal => BOTTOM_STRIP_HEIGHT,
            TimelineDensityName::Compact => 16.0,
        },
        captions_lane: CAPTIONS_LANE_HEIGHT,
        add_strip: ADD_STRIP_HEIGHT,
    }
}

/// Chooses compact density on short viewports.
#[must_use]
pub fn timeline_density(viewport_height: f64) -> TimelineDensityName {
    if !viewport_height.is_finite() {
        return TimelineDensityName::Normal;
    }
    if viewport_height < COMPACT_VIEWPORT_HEIGHT {
        TimelineDensityName::Compact
    } else {
        TimelineDensityName::Normal
    }
}

/// Visibility of the collapsible effects and captions lanes.
#[allow(missing_docs)]
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TimelineLaneVisibility {
    pub effects: Option<bool>,
    pub captions: Option<bool>,
}

/// One laid-out track row.
#[allow(missing_docs)]
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TrackLayoutRow {
    pub track_id: ezdit_core::TrackId,
    pub kind: TrackKind,
    pub top: f64,
    pub height: f64,
}

/// The stacked timeline layout.
#[allow(missing_docs)]
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TrackLayout {
    pub rows: Vec<TrackLayoutRow>,
    pub effects_top: f64,
    pub effects_height: f64,
    pub effects_collapsed: bool,
    pub video_strip_top: f64,
    pub video_top: f64,
    pub video_height: f64,
    pub divider_top: f64,
    pub audio_top: f64,
    pub audio_height: f64,
    pub bottom_top: f64,
    pub captions_top: f64,
    pub captions_height: f64,
    pub captions_collapsed: bool,
    pub total_height: f64,
}

/// Stacks effects, video, audio and captions lanes.
#[must_use]
pub fn layout_tracks(
    tracks: &[Track],
    density: TimelineDensityName,
    visibility: TimelineLaneVisibility,
) -> TrackLayout {
    let metrics = density_metrics(density);
    let mut rows = Vec::new();
    let mut y = 0.0;
    let effects_top = y;
    let effects_collapsed = visibility.effects == Some(false);
    let effects_height = if effects_collapsed {
        metrics.add_strip
    } else {
        metrics.effects_lane
    };
    y += effects_height;
    let video_strip_top = y;
    y += metrics.top_strip;
    let video_top = y;
    for track in tracks.iter().filter(|track| track.kind == TrackKind::Video) {
        rows.push(TrackLayoutRow {
            track_id: track.id.clone(),
            kind: track.kind,
            top: y,
            height: metrics.track_height.video,
        });
        y += metrics.track_height.video;
    }
    let video_height = y - video_top;
    let divider_top = y;
    y += metrics.divider;
    let audio_top = y;
    for track in tracks.iter().filter(|track| track.kind == TrackKind::Audio) {
        rows.push(TrackLayoutRow {
            track_id: track.id.clone(),
            kind: track.kind,
            top: y,
            height: metrics.track_height.audio,
        });
        y += metrics.track_height.audio;
    }
    let audio_height = y - audio_top;
    let bottom_top = y;
    y += metrics.bottom_strip;
    let captions_top = y;
    let captions_collapsed = visibility.captions == Some(false);
    let captions_height = if captions_collapsed {
        metrics.add_strip
    } else {
        metrics.captions_lane
    };
    y += captions_height;
    TrackLayout {
        rows,
        effects_top,
        effects_height,
        effects_collapsed,
        video_strip_top,
        video_top,
        video_height,
        divider_top,
        audio_top,
        audio_height,
        bottom_top,
        captions_top,
        captions_height,
        captions_collapsed,
        total_height: y,
    }
}

const TIMELINE_PANEL_MIN: f64 = 240.0;
const TIMELINE_PANEL_MAX: f64 = 480.0;
const TIMELINE_PANEL_GUTTER: f64 = 2.0;
const TIMELINE_STAGE_RESERVE: f64 = 260.0;

/// Panel height that shows every default lane without a vertical scrollbar.
#[must_use]
pub fn default_timeline_panel_height(
    tracks: &[Track],
    density: TimelineDensityName,
    visibility: TimelineLaneVisibility,
    viewport_height: f64,
) -> f64 {
    let content = TIMELINE_TOOLBAR_HEIGHT
        + RULER_HEIGHT
        + layout_tracks(tracks, density, visibility).total_height
        + TIMELINE_PANEL_GUTTER;
    let safe_viewport = if viewport_height.is_finite() {
        viewport_height
    } else {
        900.0
    };
    let stage_floor = TIMELINE_PANEL_MIN.max(safe_viewport - TIMELINE_STAGE_RESERVE);
    js_round(
        TIMELINE_PANEL_MAX
            .min(stage_floor)
            .min(content.max(TIMELINE_PANEL_MIN)),
    )
}

/// Whether a row falls inside the visible band (with overscan).
#[must_use]
pub fn is_row_visible(
    top: f64,
    height: f64,
    view_top: f64,
    view_bottom: f64,
    overscan: f64,
) -> bool {
    top - overscan < view_bottom && top + height + overscan > view_top
}

/// What produced a snap target.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum SnapKind {
    /// The playhead.
    Playhead,
    /// A clip's start edge.
    ClipStart,
    /// A clip's end edge.
    ClipEnd,
    /// Timeline zero.
    TimelineStart,
    /// The background grid.
    Grid,
}

/// A candidate edge or playhead the user can snap to.
#[allow(missing_docs)]
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SnapTarget {
    pub time: f64,
    pub kind: SnapKind,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub clip_id: Option<ClipId>,
}

/// The result of snapping one time value.
#[allow(missing_docs)]
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SnapResult {
    pub time: f64,
    pub target: Option<SnapTarget>,
}

/// The result of snapping a moving clip.
#[allow(missing_docs)]
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MoveSnapResult {
    pub start: f64,
    pub guide: Option<f64>,
    pub target: Option<SnapTarget>,
}

/// Nearest line of the background grid, or `None` when disabled.
#[must_use]
pub fn nearest_grid_time(time: f64, grid_step: f64) -> Option<f64> {
    if !time.is_finite() || !grid_step.is_finite() || grid_step <= 0.0 {
        return None;
    }
    Some((js_round(time / grid_step) * grid_step).max(0.0))
}

/// Snaps a single time to the closest target inside `threshold`.
#[must_use]
pub fn snap_time(
    time: f64,
    targets: &[SnapTarget],
    threshold: f64,
    grid_step: Option<f64>,
) -> SnapResult {
    let mut best: Option<SnapTarget> = None;
    let mut best_delta = threshold;
    if let Some(grid) = grid_step.and_then(|step| nearest_grid_time(time, step)) {
        let delta = (time - grid).abs();
        if delta <= best_delta {
            best_delta = delta;
            best = Some(SnapTarget {
                time: grid,
                kind: SnapKind::Grid,
                clip_id: None,
            });
        }
    }
    for target in targets {
        let delta = (time - target.time).abs();
        if delta <= best_delta {
            best_delta = delta;
            best = Some(target.clone());
        }
    }
    best.map_or(SnapResult { time, target: None }, |target| SnapResult {
        time: target.time,
        target: Some(target),
    })
}

/// Snaps a moving clip so either its start or its end lands on a target.
#[must_use]
pub fn snap_move(
    start: f64,
    duration: f64,
    targets: &[SnapTarget],
    threshold: f64,
    grid_step: Option<f64>,
) -> MoveSnapResult {
    let mut best_start = start;
    let mut best_guide: Option<f64> = None;
    let mut best_target: Option<SnapTarget> = None;
    let mut best_delta = threshold;

    macro_rules! consider {
        ($candidate_start:expr, $guide:expr, $target:expr) => {{
            let delta = ($candidate_start - start).abs();
            if delta <= best_delta {
                best_delta = delta;
                best_start = $candidate_start;
                best_guide = Some($guide);
                best_target = Some($target);
            }
        }};
    }

    if let Some(step) = grid_step {
        if let Some(grid_start) = nearest_grid_time(start, step) {
            consider!(
                grid_start,
                grid_start,
                SnapTarget {
                    time: grid_start,
                    kind: SnapKind::Grid,
                    clip_id: None,
                }
            );
        }
        if let Some(grid_end) = nearest_grid_time(start + duration, step) {
            consider!(
                grid_end - duration,
                grid_end,
                SnapTarget {
                    time: grid_end,
                    kind: SnapKind::Grid,
                    clip_id: None,
                }
            );
        }
    }

    for target in targets {
        let start_delta = (start - target.time).abs();
        if start_delta <= best_delta {
            consider!(target.time, target.time, target.clone());
        }
        let end_delta = (start + duration - target.time).abs();
        if end_delta <= best_delta {
            consider!(target.time - duration, target.time, target.clone());
        }
    }

    let clamped_start = best_start.max(0.0);
    let guide = best_guide.filter(|_| (clamped_start - best_start).abs() < 1e-9);
    MoveSnapResult {
        start: clamped_start,
        guide,
        target: best_target,
    }
}

/// Collects snap targets from every visible clip, the playhead and the origin.
#[must_use]
pub fn collect_snap_targets(
    project: &Project,
    exclude_clip_ids: &HashSet<ClipId>,
    playhead_time: f64,
) -> Vec<SnapTarget> {
    let mut targets = vec![SnapTarget {
        time: 0.0,
        kind: SnapKind::TimelineStart,
        clip_id: None,
    }];
    if playhead_time.is_finite() && playhead_time >= 0.0 {
        targets.push(SnapTarget {
            time: playhead_time,
            kind: SnapKind::Playhead,
            clip_id: None,
        });
    }
    for track in &project.tracks {
        for clip in &track.clips {
            if exclude_clip_ids.contains(&clip.id) {
                continue;
            }
            targets.push(SnapTarget {
                time: clip.start,
                kind: SnapKind::ClipStart,
                clip_id: Some(clip.id.clone()),
            });
            targets.push(SnapTarget {
                time: clip.start + clip.duration,
                kind: SnapKind::ClipEnd,
                clip_id: Some(clip.id.clone()),
            });
        }
    }
    targets.sort_by(|a, b| {
        a.time
            .partial_cmp(&b.time)
            .unwrap_or(std::cmp::Ordering::Equal)
    });
    targets
}

/// Snaps the edge of a trim gesture, including the optional grid.
#[must_use]
pub fn snap_edge(
    time: f64,
    targets: &[SnapTarget],
    threshold: f64,
    grid_step: Option<f64>,
) -> SnapResult {
    snap_time(time, targets, threshold, grid_step)
}

/// A timed lane segment (zoom, caption, keystroke).
#[allow(missing_docs)]
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TimeSegment {
    pub id: String,
    pub start: f64,
    pub end: f64,
}

/// Returns the id of the last segment containing `time` (end exclusive).
#[must_use]
pub fn hit_test_segment(segments: &[TimeSegment], time: f64) -> Option<String> {
    if !time.is_finite() {
        return None;
    }
    segments
        .iter()
        .rev()
        .find(|segment| time >= segment.start && time < segment.end)
        .map(|segment| segment.id.clone())
}

/// Same as [`hit_test_segment`] with an x offset in lane pixels.
#[must_use]
pub fn hit_test_segment_at_x(
    segments: &[TimeSegment],
    x: f64,
    pixels_per_second: f64,
) -> Option<String> {
    hit_test_segment(segments, x_to_time(x, pixels_per_second))
}

/// One viewport sample for scroll refresh decisions.
#[allow(missing_docs)]
#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ViewportSample {
    pub scroll_left: f64,
    pub scroll_top: f64,
    pub width: f64,
    pub height: f64,
}

/// Whether the rendered viewport window needs to move.
#[must_use]
pub fn viewport_needs_refresh(
    previous: ViewportSample,
    next: ViewportSample,
    threshold: f64,
) -> bool {
    previous.width != next.width
        || previous.height != next.height
        || (previous.scroll_left - next.scroll_left).abs() >= threshold
        || (previous.scroll_top - next.scroll_top).abs() >= threshold
}

/// A crossfade seam between two adjacent clips.
#[allow(missing_docs)]
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CrossfadeMark {
    pub left_clip_id: ClipId,
    pub right_clip_id: ClipId,
    pub time: f64,
    pub crossfade: f64,
}

/// Adjacent clips that touch (or overlap via `crossfade`) form a seam.
#[must_use]
pub fn find_crossfades(clips: &[Clip], tolerance: f64) -> Vec<CrossfadeMark> {
    let mut sorted = clips.to_vec();
    sorted.sort_by(|a, b| {
        a.start
            .partial_cmp(&b.start)
            .unwrap_or(std::cmp::Ordering::Equal)
    });
    let mut marks = Vec::new();
    for pair in sorted.windows(2) {
        let (previous, next) = (&pair[0], &pair[1]);
        let crossfade = next.crossfade.unwrap_or(0.0);
        let boundary = previous.start + previous.duration;
        if crossfade > 0.0 {
            marks.push(CrossfadeMark {
                left_clip_id: previous.id.clone(),
                right_clip_id: next.id.clone(),
                time: next.start + crossfade / 2.0,
                crossfade,
            });
        } else if (boundary - next.start).abs() <= tolerance {
            marks.push(CrossfadeMark {
                left_clip_id: previous.id.clone(),
                right_clip_id: next.id.clone(),
                time: boundary,
                crossfade: 0.0,
            });
        }
    }
    marks
}

/// New scrollLeft that keeps the time under the cursor fixed while zooming.
#[must_use]
pub fn anchored_scroll_left(
    time_at_cursor: f64,
    next_pixels_per_second: f64,
    cursor_offset_px: f64,
    label_width: f64,
) -> f64 {
    (time_at_cursor * next_pixels_per_second + label_width - cursor_offset_px).max(0.0)
}

/// Time under a cursor offset for the current scroll and zoom.
#[must_use]
pub fn time_at_cursor(
    scroll_left: f64,
    cursor_offset_px: f64,
    pixels_per_second: f64,
    label_width: f64,
) -> f64 {
    ((scroll_left + cursor_offset_px - label_width) / pixels_per_second).max(0.0)
}

/// Fade lengths may not overlap: `fade_in + fade_out <= duration`.
#[must_use]
pub fn clamp_fade(value: f64, duration: f64, other_fade: f64) -> f64 {
    if !value.is_finite() {
        return 0.0;
    }
    let limit = (duration - other_fade.max(0.0)).max(0.0);
    clamp(value, 0.0, limit)
}

/// Deterministic fallback peaks for clips without waveform data.
#[must_use]
pub fn synthetic_peaks(seed_key: &str, count: f64) -> Vec<f64> {
    let safe_count = (count.floor() as i64).max(1) as usize;
    let mut seed: u32 = 2_166_136_261;
    for byte in seed_key.encode_utf16() {
        seed ^= u32::from(byte);
        seed = seed.wrapping_mul(16_777_619);
    }
    let mut peaks = Vec::with_capacity(safe_count);
    for index in 0..safe_count {
        seed = seed.wrapping_mul(1_664_525).wrapping_add(1_013_904_223);
        let noise = f64::from((seed >> 8) & 255) / 255.0;
        let phase = index as f64 / safe_count as f64;
        let envelope = 0.12
            + 0.72 * (phase * std::f64::consts::PI * 7.0 + 0.4).sin().abs() * (0.6 + 0.4 * noise);
        let transient = if noise > 0.86 { 0.22 } else { 0.0 };
        peaks.push((envelope + transient).min(1.0));
    }
    peaks
}

/// Interleaved min/max pairs become one normalised amplitude per bucket.
#[must_use]
pub fn peaks_from_min_max(peaks: &[f64]) -> Vec<f64> {
    let mut result = Vec::with_capacity(peaks.len() / 2);
    let mut index = 0;
    while index + 1 < peaks.len() {
        let min = peaks[index];
        let max = peaks[index + 1];
        result.push(min.abs().max(max.abs()).min(1.0));
        index += 2;
    }
    result
}

/// A generic geometry view used by preview fitting without pulling in render crates.
#[allow(missing_docs)]
#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ViewRect {
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
}

impl From<Rect> for ViewRect {
    fn from(rect: Rect) -> Self {
        Self {
            x: rect.x,
            y: rect.y,
            width: rect.width,
            height: rect.height,
        }
    }
}
