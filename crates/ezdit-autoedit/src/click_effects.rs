//! Click ripple and squash effects.
//!
//! Every press produces an effect; a matching release is attached when it exists. Times are source
//! seconds and positions are the raw, unsmoothed click point.

use ezdit_core::{MouseButton, TelemetryEvent, TelemetryTrack};
use serde::{Deserialize, Serialize};

use crate::types::{ClickEffect, clamp01};

/// Options for click effects.
#[derive(Clone, Copy, Debug, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct ClickEffectOptions {
    /// Squash animation duration in seconds.
    pub squash_duration: f64,
    /// Ring animation duration in seconds.
    pub ring_duration: f64,
    /// Squash amplitude, `0..1`.
    pub squash: f64,
}

impl Default for ClickEffectOptions {
    fn default() -> Self {
        Self {
            squash_duration: 0.18,
            ring_duration: 0.35,
            squash: 1.0,
        }
    }
}

const fn button_index(button: MouseButton) -> usize {
    match button {
        MouseButton::Left => 0,
        MouseButton::Right => 1,
        MouseButton::Middle => 2,
    }
}

/// Builds click ripple/squash events from pointer telemetry.
#[must_use]
pub fn build_click_effects(
    track: &TelemetryTrack,
    options: &ClickEffectOptions,
) -> Vec<ClickEffect> {
    let squash_duration = options.squash_duration.max(0.02);
    let ring_duration = options.ring_duration.max(squash_duration);
    let squash = clamp01(options.squash);
    let mut pending: [Option<(f64, f64, f64)>; 3] = [None; 3];
    let mut effects = Vec::new();

    for event in &track.events {
        match event {
            TelemetryEvent::Down { t, x, y, button } => {
                pending[button_index(*button)] = Some((*t, *x, *y));
            }
            TelemetryEvent::Up { t, button, .. } => {
                let Some((press_t, press_x, press_y)) = pending[button_index(*button)].take()
                else {
                    continue;
                };
                effects.push(ClickEffect {
                    t: press_t,
                    x: press_x,
                    y: press_y,
                    button: *button,
                    squash,
                    squash_duration,
                    ring_duration,
                    release_t: Some(*t),
                });
            }
            _ => {}
        }
    }
    // A press without a release (cursor hid mid-drag) still gets its press effect.
    for (index, slot) in pending.iter().enumerate() {
        let Some((press_t, press_x, press_y)) = slot else {
            continue;
        };
        let button = match index {
            0 => MouseButton::Left,
            1 => MouseButton::Right,
            _ => MouseButton::Middle,
        };
        effects.push(ClickEffect {
            t: *press_t,
            x: *press_x,
            y: *press_y,
            button,
            squash,
            squash_duration,
            ring_duration,
            release_t: None,
        });
    }
    effects.sort_by(|a, b| a.t.total_cmp(&b.t));
    effects
}

/// Returns the index of the click whose press is closest before `t`.
#[must_use]
pub(crate) fn click_index_at_or_before(clicks: &[ClickEffect], t: f64) -> Option<usize> {
    crate::types::last_index_at_or_before(clicks.len(), t, |index| clicks[index].t)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::types::test_support::{click, telemetry};

    #[test]
    fn every_press_gets_an_effect() {
        let track = telemetry(click(1.0, 0.3, 0.7));
        let effects = build_click_effects(&track, &ClickEffectOptions::default());
        assert_eq!(effects.len(), 1);
        assert_eq!(effects[0].release_t, Some(1.08));
        assert_eq!(effects[0].x, 0.3);
    }

    #[test]
    fn unpaired_press_still_lands() {
        let track = telemetry(vec![TelemetryEvent::Down {
            t: 2.0,
            x: 0.1,
            y: 0.2,
            button: MouseButton::Left,
        }]);
        let effects = build_click_effects(&track, &ClickEffectOptions::default());
        assert_eq!(effects.len(), 1);
        assert_eq!(effects[0].release_t, None);
    }
}
