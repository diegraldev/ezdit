//! Pure preview-audio planning.
//!
//! Ported from `src/engine/audio/schedule.ts`. Given a project and a timeline window, the planner
//! returns the clips that should be audible, where they start inside their source media, and a
//! piecewise-linear gain envelope. The envelope is plain data so the audio scheduler and tests
//! share one implementation.
//!
//! Fades and equal-power crossfades come from [`super::envelope`], the same module the export
//! mixdown uses, so preview and export agree on levels.

use super::envelope::{
    AudioPlacement, AudioRange, clip_gain_at, collect_audio_placements, placement_source_range,
};
use ezdit_core::ClipId;
use ezdit_model::{Clip, ClipKind, Project, Track, TrackKind};
use serde::Serialize;
use serde_json::{Value, json};
use std::cmp::Ordering;

use super::is_greater;

const ENVELOPE_TOLERANCE: f64 = 0.003;
const ENVELOPE_MAX_DEPTH: u32 = 9;
const MIN_ENVELOPE_STEP: f64 = 0.004;
const GAIN_EPSILON: f64 = 1e-6;

/// One point on a linear gain ramp. `time` is relative to the planned segment.
#[allow(missing_docs)]
#[derive(Clone, Copy, Debug, PartialEq, Serialize)]
pub struct GainPoint {
    pub time: f64,
    pub gain: f64,
}

/// One clip scheduled inside a playback window.
#[allow(missing_docs)]
#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PlannedAudioClip {
    pub clip_id: ClipId,
    pub clip_name: String,
    pub track_id: ezdit_core::TrackId,
    /// Media asset id (OPFS key).
    pub asset_id: ezdit_core::AssetId,
    /// Timeline second where this scheduled segment starts (clipped to the window).
    pub start: f64,
    /// Timeline second where it ends (clipped to the window).
    pub end: f64,
    /// Segment length on the timeline, in seconds.
    pub duration: f64,
    /// Source-media second that maps to `start`.
    pub source_start: f64,
    /// Source-media second that maps to `end`.
    pub source_end: f64,
    /// Timeline seconds of source audio available for this segment.
    pub source_duration: f64,
    /// Placement volume × track volume, before fades.
    pub gain: f64,
    /// Linear gain envelope, times relative to `start`. Always starts at time 0.
    pub envelope: Vec<GainPoint>,
}

/// The clips audible over a timeline window.
#[allow(missing_docs)]
#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct AudioPlan {
    /// First timeline second covered by the plan.
    pub from: f64,
    /// Exclusive end of the plan.
    pub to: f64,
    pub clips: Vec<PlannedAudioClip>,
}

fn clamp(value: f64, min: f64, max: f64) -> f64 {
    value.max(min).min(max)
}

fn finite(value: f64, fallback: f64) -> f64 {
    if value.is_finite() { value } else { fallback }
}

/// Linear track gain stored by the timeline. Missing or invalid means unity.
#[must_use]
pub fn track_volume(track: Option<&Track>) -> f64 {
    let Some(track) = track else {
        return 1.0;
    };
    let Some(value) = track.extra.get("volume").and_then(Value::as_f64) else {
        return 1.0;
    };
    clamp(value, 0.0, 2.0)
}

/// Solo is an additive field the timeline keeps on the track object.
#[must_use]
pub fn track_soloed(track: &Track) -> bool {
    track.extra.get("solo").and_then(Value::as_bool) == Some(true)
}

/// Returns `true` when any track is soloed.
#[must_use]
pub fn has_soloed_tracks(project: &Project) -> bool {
    project.tracks.iter().any(track_soloed)
}

/// A clip contributes audio when it has media bytes, is not an image, and lives either on an audio
/// track or on a video track (screen/webcam/video clips).
fn contributes_audio(track: &Track, clip: &Clip) -> bool {
    if clip.media_id.is_none() || clip.kind == ClipKind::Image {
        return false;
    }
    clip.kind == ClipKind::Audio || track.kind == TrackKind::Video
}

fn track_by_id<'a>(project: &'a Project, track_id: &ezdit_core::TrackId) -> Option<&'a Track> {
    project.tracks.iter().find(|track| &track.id == track_id)
}

fn sample_gain(placement: &AudioPlacement, volume: f64, time: f64) -> f64 {
    // At the exact clip end `clip_gain_at` returns 0 (for summing). For the envelope we want the
    // left-hand limit so a hard cut does not ramp the whole segment down.
    let sampled = if time >= placement.end {
        placement.end - GAIN_EPSILON
    } else {
        time
    };
    let gain = clip_gain_at(placement, sampled.max(placement.start)) * volume;
    if gain < 1e-6 { 0.0 } else { gain }
}

/// Builds a piecewise-linear approximation of the placement gain between two timeline times.
///
/// Fade edges and crossfade edges become breakpoints; intervals whose midpoint deviates from the
/// chord are subdivided until the error is below ~0.3% (audio gain ramps are linear, so curved
/// equal-power crossfades need a few points).
#[must_use]
pub fn build_clip_envelope(
    placement: &AudioPlacement,
    volume: f64,
    start: f64,
    end: f64,
) -> Vec<GainPoint> {
    if !is_greater(end, start) {
        return Vec::new();
    }

    let sample = |time: f64| sample_gain(placement, volume, time);
    let mut absolute: Vec<(f64, f64)> = vec![(start, sample(start))];

    let mut boundaries = vec![start, end];
    let mut add_boundary = |time: f64| {
        if time.is_finite() && time > start + GAIN_EPSILON && time < end - GAIN_EPSILON {
            boundaries.push(time);
        }
    };
    add_boundary(placement.start);
    add_boundary(placement.end);
    add_boundary(placement.start + placement.fade_in);
    add_boundary(placement.end - placement.fade_out);
    add_boundary(placement.start + placement.crossfade_in);
    add_boundary(placement.end - placement.crossfade_out);

    boundaries.sort_by(|left, right| left.partial_cmp(right).unwrap_or(Ordering::Equal));
    boundaries.dedup_by(|left, right| *left == *right);

    for time in boundaries {
        let Some(previous) = absolute.last().copied() else {
            break;
        };
        if time <= previous.0 + GAIN_EPSILON {
            continue;
        }
        subdivide(&mut absolute, &sample, previous.0, time, 0);
    }

    if let Some(last) = absolute.last().copied()
        && last.0 < end - GAIN_EPSILON
    {
        subdivide(&mut absolute, &sample, last.0, end, 0);
    }

    absolute
        .into_iter()
        .map(|(time, gain)| GainPoint {
            time: time - start,
            gain,
        })
        .collect()
}

fn subdivide(
    out: &mut Vec<(f64, f64)>,
    sample: &impl Fn(f64) -> f64,
    from: f64,
    to: f64,
    depth: u32,
) {
    let Some(&(_, previous_gain)) = out.last() else {
        return;
    };
    let right = sample(to);
    let middle_time = (from + to) / 2.0;
    let middle = sample(middle_time);
    let chord = (previous_gain + right) / 2.0;

    if depth < ENVELOPE_MAX_DEPTH
        && to - from > MIN_ENVELOPE_STEP
        && (middle - chord).abs() > ENVELOPE_TOLERANCE
    {
        subdivide(out, sample, from, middle_time, depth + 1);
        subdivide(out, sample, middle_time, to, depth + 1);
        return;
    }

    out.push((to, right));
}

/// Samples a gain envelope at `time` (seconds relative to the segment start).
#[must_use]
pub fn sample_gain_envelope(points: &[GainPoint], time: f64) -> f64 {
    let Some(first) = points.first() else {
        return 0.0;
    };
    let Some(last) = points.last() else {
        return 0.0;
    };
    if time <= first.time {
        return first.gain;
    }
    if time >= last.time {
        return last.gain;
    }

    for pair in points.windows(2) {
        let (previous, point) = (pair[0], pair[1]);
        if time > point.time {
            continue;
        }
        let span = point.time - previous.time;
        if span <= 0.0 {
            return point.gain;
        }
        let ratio = (time - previous.time) / span;
        return previous.gain + (point.gain - previous.gain) * ratio;
    }
    last.gain
}

struct PlannedContext<'a> {
    project: &'a Project,
    soloed: bool,
}

fn plan_placement(
    context: &PlannedContext<'_>,
    placement: &AudioPlacement,
    from: f64,
    to: f64,
) -> Option<PlannedAudioClip> {
    let track = track_by_id(context.project, &placement.track_id)?;
    if context.soloed && !track_soloed(track) {
        return None;
    }

    let start = placement.start.max(from);
    let end = placement.end.min(to);
    if !is_greater(end, start) {
        return None;
    }

    let (source_start, source_end) = placement_source_range(placement, start, end)?;
    let volume = track_volume(Some(track));
    let gain = placement.volume * volume;

    Some(PlannedAudioClip {
        clip_id: placement.clip_id.clone(),
        clip_name: placement.clip_name.clone(),
        track_id: placement.track_id.clone(),
        asset_id: placement.asset_id.clone(),
        start,
        end,
        duration: end - start,
        source_start,
        source_end,
        source_duration: (source_end - source_start).max(0.0),
        gain,
        envelope: build_clip_envelope(placement, volume, start, end),
    })
}

fn plan_placements(
    project: &Project,
    placements: &[AudioPlacement],
    from: f64,
    to: f64,
) -> Vec<PlannedAudioClip> {
    let context = PlannedContext {
        project,
        soloed: has_soloed_tracks(project),
    };
    let mut clips: Vec<PlannedAudioClip> = placements
        .iter()
        .filter_map(|placement| plan_placement(&context, placement, from, to))
        .collect();
    clips.sort_by(|left, right| {
        left.start
            .partial_cmp(&right.start)
            .unwrap_or(Ordering::Equal)
            .then_with(|| left.track_id.as_str().cmp(right.track_id.as_str()))
            .then_with(|| left.clip_id.as_str().cmp(right.clip_id.as_str()))
    });
    clips
}

/// Returns the clips audible in `[from, from + horizon)`.
///
/// The window is clipped on both sides: a clip already playing starts at `from` with a matching
/// `source_start`, and one that starts inside the window keeps its own start. Muted tracks and
/// clips are dropped; when any track is soloed, only soloed tracks survive. Video-clip audio is
/// included.
#[must_use]
pub fn plan_audio_window(project: &Project, from: f64, horizon: f64) -> AudioPlan {
    let start = finite(from, 0.0).max(0.0);
    let span = finite(horizon, 0.0).max(0.0);
    let end = start + span;
    if !is_greater(span, 0.0) {
        return AudioPlan {
            from: start,
            to: start,
            clips: Vec::new(),
        };
    }

    let placements = collect_audio_placements(project, Some(AudioRange { start, end }));
    AudioPlan {
        from: start,
        to: end,
        clips: plan_placements(project, &placements, start, end),
    }
}

/// Re-plans a single clip over `[from, to)`.
///
/// Playback uses this after a live gain edit or when a decode completes, so the scheduled node
/// always reflects the current project. Returns `None` when the clip is no longer audible.
#[must_use]
pub fn plan_audio_segment(
    project: &Project,
    clip_id: &ClipId,
    from: f64,
    to: f64,
) -> Option<PlannedAudioClip> {
    if !is_greater(to, from) {
        return None;
    }
    let placements = collect_audio_placements(
        project,
        Some(AudioRange {
            start: from,
            end: to,
        }),
    );
    let placement = placements
        .iter()
        .find(|candidate| &candidate.clip_id == clip_id)?;
    let context = PlannedContext {
        project,
        soloed: has_soloed_tracks(project),
    };
    plan_placement(&context, placement, from, to)
}

fn clip_kind_name(kind: ClipKind) -> &'static str {
    match kind {
        ClipKind::Screen => "screen",
        ClipKind::Webcam => "webcam",
        ClipKind::Video => "video",
        ClipKind::Image => "image",
        ClipKind::Audio => "audio",
    }
}

fn track_kind_name(kind: TrackKind) -> &'static str {
    match kind {
        TrackKind::Video => "video",
        TrackKind::Audio => "audio",
    }
}

fn number(value: f64) -> Value {
    if value.is_finite()
        && value.fract() == 0.0
        && value >= i64::MIN as f64
        && value <= i64::MAX as f64
    {
        Value::Number(serde_json::Number::from(value as i64))
    } else {
        serde_json::Number::from_f64(value).map_or(Value::Null, Value::Number)
    }
}

fn to_key(value: &Value) -> String {
    serde_json::to_string(value).unwrap_or_default()
}

/// Parts of the project that change how clips map to time.
///
/// Any difference means scheduled sources must be replaced (seek-like restart).
#[must_use]
pub fn audio_structure_key(project: &Project) -> String {
    let mut parts: Vec<Value> = Vec::new();
    for track in &project.tracks {
        for clip in &track.clips {
            if !contributes_audio(track, clip) {
                continue;
            }
            parts.push(json!([
                track.id.as_str(),
                track_kind_name(track.kind),
                clip.id.as_str(),
                clip_kind_name(clip.kind),
                number(clip.start),
                number(clip.duration),
                number(clip.source_in),
                clip.media_id.as_ref().map_or("", |id| id.as_str()),
            ]));
        }
    }
    to_key(&Value::Array(parts))
}

/// Track/clip mute and solo state.
///
/// A difference means a clip may enter or leave the audible set, so the scheduler has to restart
/// rather than tweak gains.
#[must_use]
pub fn audio_audibility_key(project: &Project) -> String {
    let tracks: Vec<Value> = project
        .tracks
        .iter()
        .map(|track| {
            json!([
                track.id.as_str(),
                track.muted,
                track_soloed(track),
                track_volume(Some(track)) <= 0.0,
            ])
        })
        .collect();
    let mut clips: Vec<Value> = Vec::new();
    for track in &project.tracks {
        for clip in &track.clips {
            if !contributes_audio(track, clip) {
                continue;
            }
            clips.push(json!([clip.id.as_str(), clip.muted, clip.volume <= 0.0,]));
        }
    }
    to_key(&json!([tracks, clips]))
}

/// Levels, fades and crossfade lengths; these can be applied to live gain nodes without a restart.
#[must_use]
pub fn audio_gain_key(project: &Project) -> String {
    let tracks: Vec<Value> = project
        .tracks
        .iter()
        .map(|track| json!([track.id.as_str(), number(track_volume(Some(track)))]))
        .collect();
    let mut clips: Vec<Value> = Vec::new();
    for track in &project.tracks {
        for clip in &track.clips {
            if !contributes_audio(track, clip) {
                continue;
            }
            clips.push(json!([
                clip.id.as_str(),
                number(clip.volume),
                number(clip.fade_in),
                number(clip.fade_out),
                number(clip.crossfade.unwrap_or(0.0)),
            ]));
        }
    }
    to_key(&json!([tracks, clips]))
}
