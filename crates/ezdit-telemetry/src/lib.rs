#![forbid(unsafe_code)]

//! Pure telemetry fusion and screen mapping.
//!
//! [`TelemetryTrack`] is defined in `ezdit-core` because capture, auto-edit and storage all need
//! it. This crate fuses relative tab input with absolute vision samples and maps normalized
//! coordinates back to physical screen pixels. No I/O, no threads.

use ezdit_core::{TelemetryEvent, TelemetrySource, TelemetryTrack};

/// A captured monitor or window in physical pixels.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct ScreenMap {
    /// Surface width in physical pixels.
    pub width: u32,
    /// Surface height in physical pixels.
    pub height: u32,
    /// Virtual-desktop origin X, when the surface is a monitor.
    pub origin_x: f64,
    /// Virtual-desktop origin Y, when the surface is a monitor.
    pub origin_y: f64,
}

impl ScreenMap {
    /// Creates a map for a captured surface.
    #[must_use]
    pub fn new(width: u32, height: u32) -> Self {
        Self {
            width,
            height,
            origin_x: 0.0,
            origin_y: 0.0,
        }
    }

    /// Converts a normalized point into physical screen pixels.
    #[must_use]
    pub fn to_screen(&self, x: f64, y: f64) -> (f64, f64) {
        (
            self.origin_x + x * f64::from(self.width),
            self.origin_y + y * f64::from(self.height),
        )
    }

    /// Converts physical screen pixels into a normalized point.
    #[must_use]
    pub fn to_normalized(&self, x: f64, y: f64) -> (f64, f64) {
        let width = f64::from(self.width);
        let height = f64::from(self.height);
        if width <= 0.0 || height <= 0.0 {
            return (0.0, 0.0);
        }
        ((x - self.origin_x) / width, (y - self.origin_y) / height)
    }
}

/// Fuses a relative tab track with an optional vision track.
///
/// Vision events win where they exist because they are absolute; relative events fill the gaps.
#[must_use]
pub fn fuse_relative(relative: &TelemetryTrack, vision: Option<&TelemetryTrack>) -> TelemetryTrack {
    let _ = (relative, vision);
    unimplemented!("T1.3 implements telemetry fusion")
}

/// Rewrites a track's coordinates from one captured surface into another resolution.
#[must_use]
pub fn map_track(track: &TelemetryTrack, map: &ScreenMap) -> TelemetryTrack {
    let _ = (track, map);
    unimplemented!("T1.3 implements screen mapping")
}

/// Returns the absolute position of an event in physical pixels.
#[must_use]
pub fn event_to_screen(event: &TelemetryEvent, map: &ScreenMap) -> Option<(f64, f64)> {
    match event {
        TelemetryEvent::Move { x, y, .. }
        | TelemetryEvent::Down { x, y, .. }
        | TelemetryEvent::Up { x, y, .. }
        | TelemetryEvent::Wheel { x, y, .. } => Some(map.to_screen(*x, *y)),
        TelemetryEvent::Key { .. } | TelemetryEvent::Cursor { .. } => None,
    }
}

/// Builds an empty vision track for a screen map.
#[must_use]
pub fn empty_vision_track(map: &ScreenMap) -> TelemetryTrack {
    TelemetryTrack::new(TelemetrySource::Vision, map.width, map.height)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn screen_map_round_trips() {
        let map = ScreenMap::new(1920, 1080);
        let (x, y) = map.to_screen(0.5, 0.25);
        assert_eq!((x, y), (960.0, 270.0));
        assert_eq!(map.to_normalized(x, y), (0.5, 0.25));
    }

    #[test]
    fn degenerate_screen_map_is_safe() {
        let map = ScreenMap::new(0, 0);
        assert_eq!(map.to_normalized(10.0, 10.0), (0.0, 0.0));
    }
}
