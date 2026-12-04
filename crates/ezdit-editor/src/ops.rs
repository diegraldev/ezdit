//! Low-level pure document edits shared by the timeline gestures and media placement.

use ezdit_core::{ClipId, MIN_DURATION, TrackId};
use ezdit_model::{Clip, ClipKeyframes, Keyframe, Project, Track, TrackKind, Transform};
use serde_json::Value;

use crate::util::{clamp, finite, new_uuid, now_iso8601};

/// Floating-point tolerance for clip edges.
pub(crate) const EPSILON: f64 = 1e-4;

/// Video tracks only hold visual clips; audio tracks only hold audio clips.
#[must_use]
pub fn track_kind_for_clip(kind: ezdit_model::ClipKind) -> TrackKind {
    if kind == ezdit_model::ClipKind::Audio {
        TrackKind::Audio
    } else {
        TrackKind::Video
    }
}

fn sorted_clips(clips: &[Clip]) -> Vec<Clip> {
    let mut sorted = clips.to_vec();
    sorted.sort_by(|a, b| {
        a.start
            .partial_cmp(&b.start)
            .unwrap_or(std::cmp::Ordering::Equal)
    });
    sorted
}

fn touch(project: &Project, tracks: Vec<Track>) -> Project {
    Project {
        tracks,
        updated_at: now_iso8601(),
        ..project.clone()
    }
}

fn reconcile_crossfades(clips: Vec<Clip>) -> Vec<Clip> {
    let mut changed = false;
    let next: Vec<Clip> = clips
        .iter()
        .enumerate()
        .map(|(index, clip)| {
            let Some(crossfade) = clip.crossfade else {
                return clip.clone();
            };
            let previous = index.checked_sub(1).and_then(|i| clips.get(i));
            let gap = previous.map_or(f64::NAN, |previous| {
                clip.start - (previous.start + previous.duration)
            });
            if previous.is_none() || (gap + crossfade).abs() > EPSILON {
                changed = true;
                Clip {
                    crossfade: None,
                    ..clip.clone()
                }
            } else {
                clip.clone()
            }
        })
        .collect();
    if changed { next } else { clips }
}

fn with_track(
    project: &Project,
    track_id: &TrackId,
    update: impl FnOnce(&Track) -> Track,
) -> Project {
    let mut changed = false;
    let mut update = Some(update);
    let mut tracks = Vec::with_capacity(project.tracks.len());
    for track in &project.tracks {
        if &track.id != track_id {
            tracks.push(track.clone());
            continue;
        }
        let Some(update) = update.take() else {
            tracks.push(track.clone());
            continue;
        };
        let next = update(track);
        if next == *track {
            tracks.push(track.clone());
        } else {
            changed = true;
            tracks.push(next);
        }
    }
    if changed {
        touch(project, tracks)
    } else {
        project.clone()
    }
}

/// Adds a track. `position` is a 0-based index inside the kind's own group.
#[must_use]
pub fn add_track(project: &Project, kind: TrackKind, position: Option<usize>) -> Project {
    let same_kind: Vec<&Track> = project
        .tracks
        .iter()
        .filter(|track| track.kind == kind)
        .collect();
    let group_start = project
        .tracks
        .iter()
        .position(|track| track.kind == kind)
        .unwrap_or_else(|| {
            if kind == TrackKind::Video {
                0
            } else {
                project.tracks.len()
            }
        });
    let max_position = same_kind.len();
    let requested = position.unwrap_or(if kind == TrackKind::Video {
        0
    } else {
        max_position
    });
    let offset = clamp(requested.min(max_position) as f64, 0.0, max_position as f64) as usize;

    let track = Track {
        id: TrackId::from(new_uuid()),
        kind,
        name: match kind {
            TrackKind::Video => format!("Video {}", max_position + 1),
            TrackKind::Audio => format!("Audio {}", max_position + 1),
        },
        muted: false,
        locked: false,
        clips: Vec::new(),
        extra: Default::default(),
    };
    let mut tracks = project.tracks.clone();
    tracks.insert(group_start + offset, track);
    touch(project, tracks)
}

/// Inserts a fully built clip on a track, validating kind, lock and uniqueness.
#[must_use]
pub fn add_clip(project: &Project, track_id: &TrackId, clip: Clip) -> Project {
    let Some(track) = project.tracks.iter().find(|track| &track.id == track_id) else {
        return project.clone();
    };
    if track.locked
        || track.kind != track_kind_for_clip(clip.kind)
        || !clip.start.is_finite()
        || !clip.duration.is_finite()
        || clip.start < 0.0
        || clip.duration < MIN_DURATION
    {
        return project.clone();
    }
    if project
        .tracks
        .iter()
        .any(|track| track.clips.iter().any(|item| item.id == clip.id))
    {
        return project.clone();
    }
    with_track(project, track_id, |track| Track {
        clips: sorted_clips(&[track.clips.clone(), vec![clip]].concat()),
        ..track.clone()
    })
}

/// Moves a clip to a target track and start time.
#[must_use]
pub fn move_clip(
    project: &Project,
    clip_id: &ClipId,
    target_track_id: &TrackId,
    start: f64,
) -> Project {
    let Some(source) = project
        .tracks
        .iter()
        .find(|track| track.clips.iter().any(|clip| &clip.id == clip_id))
    else {
        return project.clone();
    };
    let Some(target) = project
        .tracks
        .iter()
        .find(|track| &track.id == target_track_id)
    else {
        return project.clone();
    };
    let Some(clip) = source.clips.iter().find(|clip| &clip.id == clip_id) else {
        return project.clone();
    };
    if source.kind != target.kind || source.locked || target.locked {
        return project.clone();
    }
    let next_start = finite(start, clip.start).max(0.0);
    if (next_start - clip.start).abs() < EPSILON && source.id == target.id {
        return project.clone();
    }

    let moved = Clip {
        start: next_start,
        crossfade: None,
        ..clip.clone()
    };
    let tracks = project
        .tracks
        .iter()
        .map(|track| {
            if track.id == source.id && track.id == target.id {
                let clips = sorted_clips(&reconcile_crossfades(
                    track
                        .clips
                        .iter()
                        .map(|candidate| {
                            if candidate.id == *clip_id {
                                moved.clone()
                            } else {
                                candidate.clone()
                            }
                        })
                        .collect(),
                ));
                Track {
                    clips,
                    ..track.clone()
                }
            } else if track.id == source.id {
                Track {
                    clips: reconcile_crossfades(
                        track
                            .clips
                            .iter()
                            .filter(|candidate| candidate.id != *clip_id)
                            .cloned()
                            .collect(),
                    ),
                    ..track.clone()
                }
            } else if track.id == target.id {
                let mut clips = track.clips.clone();
                clips.push(moved.clone());
                Track {
                    clips: sorted_clips(&reconcile_crossfades(clips)),
                    ..track.clone()
                }
            } else {
                track.clone()
            }
        })
        .collect();
    touch(project, tracks)
}

/// Removes one clip and reconciles crossfades.
#[must_use]
pub fn remove_clip(project: &Project, clip_id: &ClipId) -> Project {
    let Some(track) = project
        .tracks
        .iter()
        .find(|track| track.clips.iter().any(|clip| &clip.id == clip_id))
    else {
        return project.clone();
    };
    with_track(project, &track.id, |current| Track {
        clips: reconcile_crossfades(
            current
                .clips
                .iter()
                .filter(|clip| clip.id != *clip_id)
                .cloned()
                .collect(),
        ),
        ..current.clone()
    })
}

fn clamp_fades(clip: &Clip) -> Clip {
    Clip {
        fade_in: clamp(clip.fade_in, 0.0, clip.duration),
        fade_out: clamp(clip.fade_out, 0.0, clip.duration),
        video_fade_in: clamp(clip.video_fade_in, 0.0, clip.duration),
        video_fade_out: clamp(clip.video_fade_out, 0.0, clip.duration),
        ..clip.clone()
    }
}

fn slice_keyframes(keyframes: &ClipKeyframes, start: f64, end: f64) -> ClipKeyframes {
    let slice = |frames: &Option<Vec<Keyframe>>| {
        let kept: Vec<Keyframe> = frames
            .as_ref()?
            .iter()
            .filter(|frame| frame.time >= start - EPSILON && frame.time <= end + EPSILON)
            .cloned()
            .collect();
        if kept.is_empty() { None } else { Some(kept) }
    };
    ClipKeyframes {
        scale: slice(&keyframes.scale),
        x: slice(&keyframes.x),
        y: slice(&keyframes.y),
    }
}

/// Splits a clip at a timeline time.
#[must_use]
pub fn split_clip(project: &Project, clip_id: &ClipId, time: f64) -> Project {
    let Some(track) = project
        .tracks
        .iter()
        .find(|track| track.clips.iter().any(|clip| &clip.id == clip_id))
    else {
        return project.clone();
    };
    let Some(clip) = track.clips.iter().find(|clip| &clip.id == clip_id) else {
        return project.clone();
    };
    if !time.is_finite() {
        return project.clone();
    }
    let local = time - clip.start;
    if local <= 0.05 || local >= clip.duration - 0.05 {
        return project.clone();
    }
    let end = clip.start + clip.duration;
    let left = clamp_fades(&Clip {
        duration: local,
        fade_out: 0.0,
        video_fade_out: 0.0,
        keyframes: slice_keyframes(&clip.keyframes, clip.start, time),
        ..clip.clone()
    });
    let right = clamp_fades(&Clip {
        id: ClipId::from(new_uuid()),
        start: time,
        duration: clip.duration - local,
        source_in: clip.source_in + local,
        fade_in: 0.0,
        video_fade_in: 0.0,
        crossfade: None,
        keyframes: slice_keyframes(&clip.keyframes, time, end),
        ..clip.clone()
    });
    let mut clips: Vec<Clip> = track
        .clips
        .iter()
        .filter(|candidate| candidate.id != *clip_id)
        .cloned()
        .collect();
    clips.push(left);
    clips.push(right);
    let clips = sorted_clips(&reconcile_crossfades(clips));
    with_track(project, &track.id, |track| Track {
        clips: clips.clone(),
        ..track.clone()
    })
}

/// Deletes a clip and closes the gap it leaves on its own track.
#[must_use]
pub fn ripple_delete(project: &Project, clip_id: &ClipId) -> Project {
    let Some(track) = project
        .tracks
        .iter()
        .find(|track| track.clips.iter().any(|clip| &clip.id == clip_id))
    else {
        return project.clone();
    };
    let Some(clip) = track.clips.iter().find(|clip| &clip.id == clip_id) else {
        return project.clone();
    };
    let clips = sorted_clips(&reconcile_crossfades(
        track
            .clips
            .iter()
            .filter(|candidate| candidate.id != *clip_id)
            .map(|candidate| {
                if candidate.start >= clip.start + clip.duration - EPSILON {
                    Clip {
                        start: (candidate.start - clip.duration).max(0.0),
                        ..candidate.clone()
                    }
                } else {
                    candidate.clone()
                }
            })
            .collect(),
    ));
    with_track(project, &track.id, |track| Track {
        clips: clips.clone(),
        ..track.clone()
    })
}

/// Inserts a zero-size audio clip helper transform used by generated SFX.
#[must_use]
pub fn silent_transform() -> Transform {
    Transform {
        x: 0.0,
        y: 0.0,
        width: 0.0,
        height: 0.0,
        scale: 1.0,
        rotation: 0.0,
        opacity: 1.0,
        radius: 0.0,
    }
}

/// Reads an optional boolean from a flattened extra map.
pub(crate) fn extra_bool(extra: &serde_json::Map<String, Value>, key: &str) -> Option<bool> {
    extra.get(key).and_then(Value::as_bool)
}

/// Reads an optional number from a flattened extra map.
pub(crate) fn extra_number(extra: &serde_json::Map<String, Value>, key: &str) -> Option<f64> {
    extra.get(key).and_then(Value::as_f64)
}
