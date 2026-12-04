//! Mapping between companion desktop coordinates and the captured surface.
//!
//! Geometry units follow the desktop hooks: physical pixels on Windows/X11 and logical points on
//! macOS. The captured surface is always physical pixels, so display candidates are compared
//! after applying their scale factor.

use serde::{Deserialize, Serialize};

/// A desktop display as reported by the input hooks.
#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CompanionDisplay {
    /// Left edge in desktop units.
    pub x: f64,
    /// Top edge in desktop units.
    pub y: f64,
    /// Width in desktop units.
    pub width: f64,
    /// Height in desktop units.
    pub height: f64,
    /// Display scale factor (2.0 for Retina).
    pub scale: f64,
}

/// A rectangle on the virtual desktop in companion coordinate units.
#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MonitorGeometry {
    /// Left edge in companion units.
    pub x: f64,
    /// Top edge in companion units.
    pub y: f64,
    /// Width in companion units.
    pub width: f64,
    /// Height in companion units.
    pub height: f64,
}

/// A point normalized to the captured surface.
#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NormalizedPoint {
    /// Normalized horizontal position.
    pub x: f64,
    /// Normalized vertical position.
    pub y: f64,
}

/// Size of the captured surface in physical pixels.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct CapturedSurface {
    /// Width in physical pixels.
    pub width: u32,
    /// Height in physical pixels.
    pub height: u32,
}

/// Normalizes a desktop point into `(0..=1, 0..=1)` inside the captured monitor.
///
/// Returns [`None`] when the point is outside the monitor or the geometry is degenerate. Clicks
/// on another screen are not visible in the recording and must not create zoom keyframes.
#[must_use]
pub fn normalize_point(x: f64, y: f64, monitor: &MonitorGeometry) -> Option<NormalizedPoint> {
    if !x.is_finite() || !y.is_finite() || monitor.width <= 0.0 || monitor.height <= 0.0 {
        return None;
    }
    let nx = (x - monitor.x) / monitor.width;
    let ny = (y - monitor.y) / monitor.height;
    if !(0.0..=1.0).contains(&nx) || !(0.0..=1.0).contains(&ny) {
        return None;
    }
    Some(NormalizedPoint { x: nx, y: ny })
}

/// Picks the display that best matches the captured surface.
///
/// Captured sizes are physical pixels while display bounds are in companion units, so both are
/// compared after applying the display scale.
#[must_use]
pub fn resolve_monitor(
    displays: &[CompanionDisplay],
    captured: Option<CapturedSurface>,
) -> Option<MonitorGeometry> {
    let geometry = |display: &CompanionDisplay| MonitorGeometry {
        x: display.x,
        y: display.y,
        width: display.width,
        height: display.height,
    };
    match displays {
        [] => {
            let surface = captured?;
            if surface.width == 0 || surface.height == 0 {
                return None;
            }
            // Single-display X11/Windows: the companion origin is the desktop origin.
            Some(MonitorGeometry {
                x: 0.0,
                y: 0.0,
                width: f64::from(surface.width),
                height: f64::from(surface.height),
            })
        }
        [only] => Some(geometry(only)),
        _ => {
            let Some(surface) = captured.filter(|s| s.width > 0 && s.height > 0) else {
                return displays.first().map(geometry);
            };
            let captured_width = f64::from(surface.width);
            let captured_height = f64::from(surface.height);
            let mut best: Option<&CompanionDisplay> = None;
            let mut best_score = f64::INFINITY;
            for display in displays {
                let physical_width = display.width * display.scale;
                let physical_height = display.height * display.scale;
                let width_error = (physical_width - captured_width).abs() / captured_width;
                let height_error = (physical_height - captured_height).abs() / captured_height;
                let score = width_error + height_error;
                if score < best_score {
                    best_score = score;
                    best = Some(display);
                }
            }
            best.map(geometry)
        }
    }
}

/// Center of the captured surface in normalized coordinates.
pub const CENTER: NormalizedPoint = NormalizedPoint { x: 0.5, y: 0.5 };

#[cfg(test)]
mod tests {
    use super::*;

    fn display(x: f64, width: f64, scale: f64) -> CompanionDisplay {
        CompanionDisplay {
            x,
            y: 0.0,
            width,
            height: 800.0,
            scale,
        }
    }

    #[test]
    fn rejects_points_outside_the_monitor() {
        let monitor = MonitorGeometry {
            x: 100.0,
            y: 50.0,
            width: 1000.0,
            height: 500.0,
        };
        assert_eq!(
            normalize_point(600.0, 300.0, &monitor),
            Some(NormalizedPoint { x: 0.5, y: 0.5 })
        );
        assert_eq!(normalize_point(4000.0, 100.0, &monitor), None);
        assert_eq!(normalize_point(f64::NAN, 100.0, &monitor), None);
    }

    #[test]
    fn resolves_the_display_matching_the_captured_pixels() {
        let displays = [display(0.0, 1920.0, 1.0), display(1920.0, 1280.0, 1.0)];
        let second = CapturedSurface {
            width: 1280,
            height: 800,
        };
        assert_eq!(
            resolve_monitor(&displays, Some(second)).map(|m| m.x),
            Some(1920.0)
        );
        assert_eq!(
            resolve_monitor(&[], Some(second)).map(|m| m.width),
            Some(1280.0)
        );
        assert_eq!(resolve_monitor(&[], None), None);
    }

    #[test]
    fn single_retina_display_keeps_logical_bounds() {
        let retina = [display(0.0, 1440.0, 2.0)];
        let captured = CapturedSurface {
            width: 2880,
            height: 1800,
        };
        let monitor = resolve_monitor(&retina, Some(captured));
        assert_eq!(monitor.map(|m| m.width), Some(1440.0));
    }
}
