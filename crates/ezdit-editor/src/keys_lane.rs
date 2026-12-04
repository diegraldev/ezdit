//! Keys overlay lane: layout and pure block edits.

use ezdit_core::{KeyModifiers, KeystrokeId};
use ezdit_model::{KeystrokeChip, KeystrokeKind, Project};

use crate::timecode::format_duration;
use crate::timeline_math::{TimeRange, TrackLayout};
use crate::util::{now_iso8601, round_time};

/// Row height for non-empty blocks, matching the captions lane.
pub const KEYSTROKE_LANE_HEIGHT: f64 = 30.0;
/// Minimum block width the lane draws, in seconds.
pub const MIN_KEYSTROKE_DURATION: f64 = 0.15;

/// The optional lane under captions.
#[allow(missing_docs)]
#[derive(Clone, Copy, Debug, PartialEq, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct KeyLaneLayout {
    pub top: f64,
    pub height: f64,
    pub total_height: f64,
}

/// Adds the Keys lane under captions without changing the shared track layout.
#[must_use]
pub fn key_lane_layout(layout: &TrackLayout, blocks: Option<&[KeystrokeChip]>) -> KeyLaneLayout {
    let height = if blocks.is_some_and(|blocks| !blocks.is_empty()) {
        KEYSTROKE_LANE_HEIGHT
    } else {
        0.0
    };
    KeyLaneLayout {
        top: layout.captions_top + layout.captions_height,
        height,
        total_height: layout.total_height + height,
    }
}

/// Blocks that intersect a visible time range.
#[must_use]
pub fn visible_keystrokes(blocks: &[KeystrokeChip], range: TimeRange) -> Vec<KeystrokeChip> {
    blocks
        .iter()
        .filter(|block| block.end >= range.start && block.start <= range.end)
        .cloned()
        .collect()
}

/// Sorts keystroke blocks by start time.
#[must_use]
pub fn sorted_keystrokes(blocks: &[KeystrokeChip]) -> Vec<KeystrokeChip> {
    let mut sorted = blocks.to_vec();
    sorted.sort_by(|a, b| {
        a.start
            .partial_cmp(&b.start)
            .unwrap_or(std::cmp::Ordering::Equal)
    });
    sorted
}

/// Creates a manual keystroke chip.
#[must_use]
pub fn create_keystroke_block(
    id: KeystrokeId,
    start: f64,
    text: &str,
    kind: KeystrokeKind,
) -> KeystrokeChip {
    let safe_start = if start.is_finite() {
        start.max(0.0)
    } else {
        0.0
    };
    let label = text.trim();
    let label = if label.is_empty() { "Enter" } else { label };
    KeystrokeChip {
        id,
        start: safe_start,
        end: safe_start + 1.0,
        text: label.to_owned(),
        kind,
        keys: vec![label.to_owned()],
        modifiers: KeyModifiers::default(),
        key_count: 1,
        extra: Default::default(),
    }
}

fn with_keystrokes(project: &Project, blocks: Vec<KeystrokeChip>) -> Project {
    Project {
        keystrokes: Some(sorted_keystrokes(&blocks)),
        updated_at: now_iso8601(),
        ..project.clone()
    }
}

/// Adds a chip.
#[must_use]
pub fn add_keystroke_block(project: &Project, block: KeystrokeChip) -> Project {
    let mut blocks = project.keystrokes.clone().unwrap_or_default();
    blocks.push(block);
    with_keystrokes(project, blocks)
}

/// Removes a chip.
#[must_use]
pub fn remove_keystroke_block(project: &Project, id: &KeystrokeId) -> Project {
    let blocks = project.keystrokes.clone().unwrap_or_default();
    let next: Vec<KeystrokeChip> = blocks
        .iter()
        .filter(|block| block.id != *id)
        .cloned()
        .collect();
    if next.len() == blocks.len() {
        project.clone()
    } else {
        with_keystrokes(project, next)
    }
}

/// Moves a chip, keeping its duration.
#[must_use]
pub fn move_keystroke_block(project: &Project, id: &KeystrokeId, start: f64) -> Project {
    let blocks = project.keystrokes.clone().unwrap_or_default();
    let mut changed = false;
    let next = blocks
        .iter()
        .map(|block| {
            if block.id != *id {
                return block.clone();
            }
            let next_start = if start.is_finite() {
                start.max(0.0)
            } else {
                block.start
            };
            if (next_start - block.start).abs() < 1e-6 {
                return block.clone();
            }
            changed = true;
            KeystrokeChip {
                start: next_start,
                end: next_start + (block.end - block.start),
                ..block.clone()
            }
        })
        .collect();
    if changed {
        with_keystrokes(project, next)
    } else {
        project.clone()
    }
}

/// Trims one edge of a chip.
#[must_use]
pub fn trim_keystroke_block(project: &Project, id: &KeystrokeId, edge: &str, time: f64) -> Project {
    let blocks = project.keystrokes.clone().unwrap_or_default();
    let mut changed = false;
    let next = blocks
        .iter()
        .map(|block| {
            if block.id != *id {
                return block.clone();
            }
            if edge == "start" {
                let start = if time.is_finite() { time } else { block.start }
                    .max(0.0)
                    .min(block.end - MIN_KEYSTROKE_DURATION);
                if (start - block.start).abs() < 1e-6 {
                    return block.clone();
                }
                changed = true;
                KeystrokeChip {
                    start,
                    ..block.clone()
                }
            } else {
                let end = (block.start + MIN_KEYSTROKE_DURATION).max(if time.is_finite() {
                    time
                } else {
                    block.end
                });
                if (end - block.end).abs() < 1e-6 {
                    return block.clone();
                }
                changed = true;
                KeystrokeChip {
                    end,
                    ..block.clone()
                }
            }
        })
        .collect();
    if changed {
        with_keystrokes(project, next)
    } else {
        project.clone()
    }
}

/// Rewrites display text; `keys` mirrors the single label.
#[must_use]
pub fn update_keystroke_block_text(project: &Project, id: &KeystrokeId, text: &str) -> Project {
    let clean = text.split_whitespace().collect::<Vec<_>>().join(" ");
    let blocks = project.keystrokes.clone().unwrap_or_default();
    let mut changed = false;
    let next = blocks
        .iter()
        .map(|block| {
            if block.id != *id || block.text == clean || clean.is_empty() {
                return block.clone();
            }
            changed = true;
            KeystrokeChip {
                text: clean.clone(),
                keys: vec![clean.clone()],
                ..block.clone()
            }
        })
        .collect();
    if changed {
        with_keystrokes(project, next)
    } else {
        project.clone()
    }
}

/// Removes every generated block for one clip.
#[must_use]
pub fn remove_keystrokes_for_clip(project: &Project, clip_id: &str) -> Project {
    let blocks = project.keystrokes.clone().unwrap_or_default();
    let prefix = format!("key-{clip_id}-");
    let next: Vec<KeystrokeChip> = blocks
        .iter()
        .filter(|block| !block.id.as_str().starts_with(&prefix))
        .cloned()
        .collect();
    if next.len() == blocks.len() {
        project.clone()
    } else {
        with_keystrokes(project, next)
    }
}

/// Formats a chip duration for its badge.
#[must_use]
pub fn keystroke_badge(block: &KeystrokeChip) -> String {
    format_duration(round_time((block.end - block.start).max(0.0)))
}
