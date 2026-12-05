//! Stable surface ids shared by the picker, the saved `RecordingOptions` and the backend.
//!
//! A picker row must survive a restart: the id is persisted in `RecordingOptions::surface_id`, so
//! it is a plain string with an explicit kind prefix rather than a raw CoreGraphics number. Parsing
//! is total (no panics) so a hand-edited or stale project file simply falls back to a default.

use crate::{CaptureSurface, CaptureSurfaceInfo};

/// Prefix for a display id, for example `display:1`.
pub const DISPLAY_PREFIX: &str = "display:";
/// Prefix for a window id, for example `window:4382`.
pub const WINDOW_PREFIX: &str = "window:";

/// A parsed capture surface id.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum SurfaceRef {
    /// A `CGDirectDisplayID`.
    Display(u32),
    /// A `CGWindowID`.
    Window(u32),
}

impl SurfaceRef {
    /// Encodes the id in the persisted form.
    #[must_use]
    pub fn encode(self) -> String {
        match self {
            Self::Display(id) => format!("{DISPLAY_PREFIX}{id}"),
            Self::Window(id) => format!("{WINDOW_PREFIX}{id}"),
        }
    }

    /// Parses a persisted id, returning `None` for anything this backend did not write.
    #[must_use]
    pub fn parse(value: &str) -> Option<Self> {
        if let Some(rest) = value.trim().strip_prefix(DISPLAY_PREFIX) {
            return rest.parse().ok().map(Self::Display);
        }
        if let Some(rest) = value.trim().strip_prefix(WINDOW_PREFIX) {
            return rest.parse().ok().map(Self::Window);
        }
        None
    }

    /// The surface kind this id refers to.
    #[must_use]
    pub fn kind(self) -> CaptureSurface {
        match self {
            Self::Display(_) => CaptureSurface::Monitor,
            Self::Window(_) => CaptureSurface::Window,
        }
    }
}

/// The id the backend falls back to when none was requested: the first monitor, then any window.
#[must_use]
pub fn default_surface_id(surfaces: &[CaptureSurfaceInfo]) -> Option<String> {
    surfaces
        .iter()
        .find(|surface| surface.kind == CaptureSurface::Monitor)
        .or_else(|| surfaces.first())
        .map(|surface| surface.id.clone())
}

/// A readable picker label, falling back to the kind when a window has no title.
#[must_use]
pub fn surface_label(kind: CaptureSurface, title: &str, index: usize) -> String {
    let title = title.trim();
    if !title.is_empty() {
        return title.to_owned();
    }
    match kind {
        CaptureSurface::Monitor => format!("Display {}", index + 1),
        CaptureSurface::Window => format!("Window {}", index + 1),
        _ => format!("Source {}", index + 1),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn surface(id: &str, kind: CaptureSurface) -> CaptureSurfaceInfo {
        CaptureSurfaceInfo {
            id: id.to_owned(),
            name: id.to_owned(),
            kind,
            width: 1920,
            height: 1080,
        }
    }

    #[test]
    fn ids_round_trip() {
        for value in [SurfaceRef::Display(1), SurfaceRef::Window(4382)] {
            assert_eq!(SurfaceRef::parse(&value.encode()), Some(value));
        }
        assert_eq!(
            SurfaceRef::parse("display:12"),
            Some(SurfaceRef::Display(12))
        );
        assert_eq!(
            SurfaceRef::parse("  window:7 "),
            Some(SurfaceRef::Window(7))
        );
    }

    #[test]
    fn foreign_and_broken_ids_are_rejected_without_panicking() {
        for value in [
            "",
            "1",
            "display:",
            "display:abc",
            "display:4294967296",
            "window:-4",
            "screen:1",
        ] {
            assert_eq!(SurfaceRef::parse(value), None, "{value}");
        }
    }

    #[test]
    fn kinds_match_the_id() {
        assert_eq!(SurfaceRef::Display(1).kind(), CaptureSurface::Monitor);
        assert_eq!(SurfaceRef::Window(1).kind(), CaptureSurface::Window);
    }

    #[test]
    fn default_prefers_a_monitor() {
        let surfaces = [
            surface("window:9", CaptureSurface::Window),
            surface("display:2", CaptureSurface::Monitor),
        ];
        assert_eq!(default_surface_id(&surfaces).as_deref(), Some("display:2"));
        assert_eq!(default_surface_id(&[]), None);
        assert_eq!(
            default_surface_id(&[surface("window:9", CaptureSurface::Window)]).as_deref(),
            Some("window:9")
        );
    }

    #[test]
    fn labels_fall_back_to_the_position() {
        assert_eq!(
            surface_label(CaptureSurface::Window, "  Firefox  ", 0),
            "Firefox"
        );
        assert_eq!(surface_label(CaptureSurface::Window, "   ", 2), "Window 3");
        assert_eq!(surface_label(CaptureSurface::Monitor, "", 0), "Display 1");
    }
}
