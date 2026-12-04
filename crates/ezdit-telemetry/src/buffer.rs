//! Recording-side telemetry buffering and small conversions shared by the capture loop.
//!
//! Ports `src/recorder/telemetry.ts`. Pure so the capture loop can be tested without a window or
//! a DOM.

use ezdit_core::{
    CursorShape, KeyModifiers, MouseButton, TelemetryEvent, TelemetryRect, TelemetrySource,
    TelemetryTrack,
};

/// Tuning for [`TelemetryBuffer`].
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct TelemetryBufferOptions {
    /// Minimum gap between accepted moves, in seconds.
    pub min_move_interval_seconds: f64,
    /// Moves are kept even when quick if they travelled this far, in normalized units.
    pub min_move_distance: f64,
}

impl Default for TelemetryBufferOptions {
    fn default() -> Self {
        Self {
            min_move_interval_seconds: 1.0 / 60.0,
            min_move_distance: 0.002,
        }
    }
}

/// Keeps pointer moves at roughly display rate without losing deliberate motion.
///
/// Clicks and keys always pass through. Call [`TelemetryBuffer::flush`] to drain the queue into a
/// [`TelemetryTrack`].
#[derive(Clone, Debug)]
pub struct TelemetryBuffer {
    events: Vec<TelemetryEvent>,
    min_move_interval: f64,
    min_move_distance: f64,
    last_move: Option<(f64, f64, f64)>,
}

impl Default for TelemetryBuffer {
    fn default() -> Self {
        Self::new(TelemetryBufferOptions::default())
    }
}

impl TelemetryBuffer {
    /// Creates a buffer with the given throttling.
    #[must_use]
    pub fn new(options: TelemetryBufferOptions) -> Self {
        Self {
            events: Vec::new(),
            min_move_interval: options.min_move_interval_seconds,
            min_move_distance: options.min_move_distance,
            last_move: None,
        }
    }

    /// Offers an event; returns `false` when a move was throttled away.
    pub fn push(&mut self, event: TelemetryEvent) -> bool {
        if let TelemetryEvent::Move { t, x, y } = event {
            if let Some((last_t, last_x, last_y)) = self.last_move {
                let dt = t - last_t;
                let distance = ((x - last_x).powi(2) + (y - last_y).powi(2)).sqrt();
                if dt < self.min_move_interval && distance < self.min_move_distance {
                    return false;
                }
            }
            self.last_move = Some((t, x, y));
        }
        self.events.push(event);
        true
    }

    /// Number of buffered events.
    #[must_use]
    pub fn len(&self) -> usize {
        self.events.len()
    }

    /// Returns `true` when nothing is buffered.
    #[must_use]
    pub fn is_empty(&self) -> bool {
        self.events.is_empty()
    }

    /// Hands over the buffered events and resets the queue.
    pub fn flush(&mut self) -> Vec<TelemetryEvent> {
        std::mem::take(&mut self.events)
    }

    /// Drops buffered events and the last-move throttle state.
    pub fn clear(&mut self) {
        self.events.clear();
        self.last_move = None;
    }
}

/// Clamps a value into `0..=1`, mapping non-finite values to `0`.
#[must_use]
pub fn clamp01(value: f64) -> f64 {
    if !value.is_finite() {
        return 0.0;
    }
    value.clamp(0.0, 1.0)
}

/// Converts client pixels to the normalized captured-surface coordinates used by the contract.
#[must_use]
pub fn normalize_client_point(client_x: f64, client_y: f64, width: f64, height: f64) -> (f64, f64) {
    (
        if width > 0.0 {
            clamp01(client_x / width)
        } else {
            0.0
        },
        if height > 0.0 {
            clamp01(client_y / height)
        } else {
            0.0
        },
    )
}

/// Maps a DOM-style button number to the contract's button enum.
#[must_use]
pub fn mouse_button(button: u8) -> MouseButton {
    match button {
        1 => MouseButton::Middle,
        2 => MouseButton::Right,
        _ => MouseButton::Left,
    }
}

/// Maps a CSS `cursor` value to the coarse shapes the editor can draw.
#[must_use]
pub fn cursor_shape(css_cursor: &str) -> CursorShape {
    match css_cursor.trim().to_ascii_lowercase().as_str() {
        "pointer" => CursorShape::Pointer,
        "text" | "vertical-text" => CursorShape::Text,
        "grab" => CursorShape::Grab,
        "grabbing" => CursorShape::Grabbing,
        "crosshair" | "cell" => CursorShape::Crosshair,
        "default" | "auto" | "" => CursorShape::Arrow,
        _ => CursorShape::Other,
    }
}

/// Builds a sorted telemetry track for a captured surface.
#[must_use]
pub fn build_track(
    source: TelemetrySource,
    width: u32,
    height: u32,
    mut events: Vec<TelemetryEvent>,
    hud_rects: Option<Vec<TelemetryRect>>,
) -> TelemetryTrack {
    events.sort_by(|a, b| a.time().total_cmp(&b.time()));
    let mut track = TelemetryTrack::new(source, width.max(1), height.max(1));
    track.events = events;
    if let Some(mut rects) = hud_rects
        && !rects.is_empty()
    {
        rects.sort_by(|a, b| a.t.total_cmp(&b.t));
        track.hud_rects = Some(rects);
    }
    track
}

/// Modifier state from the four boolean fields of a keyboard event.
#[must_use]
pub fn modifier_state(ctrl: bool, shift: bool, alt: bool, meta: bool) -> KeyModifiers {
    KeyModifiers {
        ctrl,
        shift,
        alt,
        meta,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn mv(t: f64, x: f64, y: f64) -> TelemetryEvent {
        TelemetryEvent::Move { t, x, y }
    }

    #[test]
    fn throttles_only_small_quick_moves() {
        let mut buffer = TelemetryBuffer::default();
        assert!(buffer.push(mv(0.0, 0.5, 0.5)));
        assert!(!buffer.push(mv(0.001, 0.5001, 0.5001)));
        assert!(buffer.push(mv(0.001, 0.6, 0.6)));
        assert_eq!(buffer.len(), 2);
    }

    #[test]
    fn flush_drains_the_queue() {
        let mut buffer = TelemetryBuffer::default();
        buffer.push(mv(0.0, 0.5, 0.5));
        let drained = buffer.flush();
        assert_eq!(drained.len(), 1);
        assert!(buffer.is_empty());
    }

    #[test]
    fn cursor_names_map_to_the_contract() {
        assert_eq!(cursor_shape("Pointer"), CursorShape::Pointer);
        assert_eq!(cursor_shape("vertical-text"), CursorShape::Text);
        assert_eq!(cursor_shape("not-allowed"), CursorShape::Other);
        assert_eq!(cursor_shape(""), CursorShape::Arrow);
    }

    #[test]
    fn buttons_follow_the_dom_numbering() {
        assert_eq!(mouse_button(0), MouseButton::Left);
        assert_eq!(mouse_button(1), MouseButton::Middle);
        assert_eq!(mouse_button(2), MouseButton::Right);
    }

    #[test]
    fn build_track_sorts_and_clamps_the_surface() {
        let track = build_track(
            TelemetrySource::Tab,
            0,
            0,
            vec![mv(0.5, 0.1, 0.1), mv(0.1, 0.2, 0.2)],
            Some(vec![]),
        );
        assert_eq!((track.width, track.height), (1, 1));
        assert_eq!(track.events[0].time(), 0.1);
        assert_eq!(track.hud_rects, None);
    }
}
