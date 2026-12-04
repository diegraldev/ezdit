//! Audible placement collection, clip gain envelopes and source ranges.
//!
//! Ported from `src/engine/audio/envelope.ts`. Times are timeline seconds. The export mixdown and
//! the preview scheduler both build on these functions so their levels always agree.

use ezdit_core::{AssetId, ClipId, TrackId};
use ezdit_model::{Clip, ClipKind, Project, Track, TrackKind};
use serde::Serialize;
use std::cmp::Ordering;

use super::is_greater;

const EPSILON: f64 = 1e-9;

/// A timeline window in seconds.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct AudioRange {
    /// Inclusive start.
    pub start: f64,
    /// Exclusive end.
    pub end: f64,
}

/// The kind of source a placement carries.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum PlacementKind {
    /// Audio track.
    Audio,
    /// Audio belonging to a video clip.
    Video,
}

/// One clip that contributes PCM to the mixdown.
///
/// Times are timeline seconds; the exporter maps the output window to the placement range so the
/// same placement works for a full project or a trimmed export range.
#[allow(missing_docs)]
#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AudioPlacement {
    pub clip_id: ClipId,
    pub clip_name: String,
    pub track_id: TrackId,
    pub asset_id: AssetId,
    pub kind: PlacementKind,
    pub start: f64,
    pub end: f64,
    pub source_in: f64,
    pub volume: f64,
    /// Seconds of gain ramp at the start, from the schema.
    pub fade_in: f64,
    /// Seconds of gain ramp at the end, from the schema.
    pub fade_out: f64,
    /// Equal-power ramp caused by the overlap with the previous clip.
    pub crossfade_in: f64,
    /// Equal-power ramp caused by the overlap with the next clip.
    pub crossfade_out: f64,
    pub muted: bool,
}

fn clamp01(value: f64) -> f64 {
    value.clamp(0.0, 1.0)
}

fn clamp(value: f64, min: f64, max: f64) -> f64 {
    value.max(min).min(max)
}

fn finite(value: f64, fallback: f64) -> f64 {
    if value.is_finite() { value } else { fallback }
}

/// Length of the crossfade between two neighbours.
///
/// Only the explicit `Clip.crossfade` contract is used: the incoming clip starts earlier than the
/// previous one ends by exactly that overlap. Legacy touching-clip fades are a visual convention
/// and do not change the audio mix.
#[must_use]
pub fn audio_crossfade_seconds(previous: &Clip, next: &Clip) -> f64 {
    let overlap = previous.start + previous.duration - next.start;
    let declared = next.crossfade.unwrap_or(0.0);
    if !is_greater(declared, EPSILON) || !is_greater(overlap, EPSILON) {
        return 0.0;
    }
    declared
        .min(overlap)
        .min(previous.duration)
        .min(next.duration)
}

fn placement_for(
    clip: &Clip,
    track: &Track,
    crossfade_in: f64,
    crossfade_out: f64,
) -> Option<AudioPlacement> {
    let asset_id = clip.media_id.clone()?;
    if clip.muted || clip.volume <= 0.0 || clip.duration <= 0.0 || clip.kind == ClipKind::Image {
        return None;
    }
    if !(clip.kind == ClipKind::Audio || track.kind == TrackKind::Video) {
        return None;
    }
    Some(AudioPlacement {
        clip_id: clip.id.clone(),
        clip_name: clip.name.clone(),
        track_id: track.id.clone(),
        asset_id,
        kind: if track.kind == TrackKind::Audio {
            PlacementKind::Audio
        } else {
            PlacementKind::Video
        },
        start: clip.start,
        end: clip.start + clip.duration,
        source_in: clip.source_in,
        volume: clip.volume.max(0.0),
        fade_in: clip.fade_in.clamp(0.0, clip.duration).max(0.0),
        fade_out: clip.fade_out.clamp(0.0, clip.duration).max(0.0),
        crossfade_in: crossfade_in.clamp(0.0, clip.duration).max(0.0),
        crossfade_out: crossfade_out.clamp(0.0, clip.duration).max(0.0),
        muted: clip.muted,
    })
}

/// Collects every audible placement inside `range`.
///
/// Audio tracks and video clips that carry a media asset both count; muted tracks and clips are
/// dropped. The result is sorted by start time, then by track order.
#[must_use]
pub fn collect_audio_placements(
    project: &Project,
    range: Option<AudioRange>,
) -> Vec<AudioPlacement> {
    let mut placements = Vec::new();
    for track in &project.tracks {
        if track.muted {
            continue;
        }
        let mut crossfade_in = 0.0;
        for (index, clip) in track.clips.iter().enumerate() {
            let next = track.clips.get(index + 1);
            let crossfade_out = next.map_or(0.0, |next| audio_crossfade_seconds(clip, next));
            let placement = placement_for(clip, track, crossfade_in, crossfade_out);
            crossfade_in = crossfade_out;
            let Some(placement) = placement else {
                continue;
            };
            if let Some(range) = range
                && (placement.end <= range.start || placement.start >= range.end)
            {
                continue;
            }
            placements.push(placement);
        }
    }
    placements.sort_by(|left, right| {
        left.start
            .partial_cmp(&right.start)
            .unwrap_or(Ordering::Equal)
    });
    placements
}

/// Gain applied to one placement at timeline time `t`.
///
/// Combines volume, the schema fade envelopes and equal-power crossfades. Returns `0` outside the
/// placement so callers can sum placements blindly.
#[must_use]
pub fn clip_gain_at(placement: &AudioPlacement, t: f64) -> f64 {
    if !(t >= placement.start && t < placement.end) {
        return 0.0;
    }
    if placement.muted || placement.volume <= 0.0 {
        return 0.0;
    }

    let mut gain = placement.volume;
    let elapsed = t - placement.start;
    let remaining = placement.end - t;

    if placement.fade_in > 0.0 {
        gain *= clamp01(elapsed / placement.fade_in);
    }
    if placement.fade_out > 0.0 {
        gain *= clamp01(remaining / placement.fade_out);
    }

    if placement.crossfade_in > 0.0 && elapsed < placement.crossfade_in {
        gain *= (std::f64::consts::FRAC_PI_2 * clamp01(elapsed / placement.crossfade_in)).sin();
    }
    if placement.crossfade_out > 0.0 && remaining < placement.crossfade_out {
        gain *= (std::f64::consts::FRAC_PI_2
            * clamp01((placement.crossfade_out - remaining) / placement.crossfade_out))
        .cos();
    }

    gain
}

/// Source-media interval needed to render a placement over a timeline window.
#[must_use]
pub fn placement_source_range(
    placement: &AudioPlacement,
    timeline_start: f64,
    timeline_end: f64,
) -> Option<(f64, f64)> {
    let from = placement.start.max(timeline_start);
    let to = placement.end.min(timeline_end);
    if !is_greater(to, from) {
        return None;
    }
    let start = (placement.source_in + (from - placement.start)).max(0.0);
    let end = placement.source_in + (to - placement.start);
    if !is_greater(end, start) {
        return None;
    }
    Some((start, end))
}

/// Smallest useful decode window: never ask the decoder for fewer than a second.
#[must_use]
pub fn normalize_audio_range(project: &Project, range: Option<AudioRange>) -> AudioRange {
    let mut duration: f64 = 0.0;
    for track in &project.tracks {
        for clip in &track.clips {
            duration = duration.max(clip.start + clip.duration);
        }
    }
    duration = duration.max(1.0);
    let requested_start = range.map_or(0.0, |range| finite(range.start, 0.0));
    let requested_end = range.map_or(duration, |range| finite(range.end, duration));
    let start = clamp(requested_start, 0.0, duration);
    let end = clamp(requested_end, 0.0, duration);
    if end > start {
        AudioRange { start, end }
    } else {
        AudioRange {
            start: 0.0,
            end: duration,
        }
    }
}
