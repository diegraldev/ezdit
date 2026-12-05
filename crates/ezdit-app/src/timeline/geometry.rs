//! Pure timeline viewport geometry: zoom mapping, spring integration and scroll clamping.
//!
//! Everything here is framework-free and unit-tested; the view code only reads the results.
//! Scroll offsets are measured from the start of the clip content, so `scroll_left = 0` puts
//! timeline zero directly after the label column.

use ezdit_editor::TrackLayout;
use ezdit_editor::timeline_math::{MAX_PIXELS_PER_SECOND, MIN_PIXELS_PER_SECOND};

use super::{ADD_TRACK_ROW_GAP, ADD_TRACK_ROW_HEIGHT};

/// Stiffness of the zoom and scroll springs (1/s²).
pub const SPRING_STIFFNESS: f64 = 210.0;
/// Damping of the zoom and scroll springs (1/s).
pub const SPRING_DAMPING: f64 = 28.0;
/// Below this distance a spring snaps to its target and stops animating.
pub const SPRING_REST: f64 = 0.05;

/// Maps pixels per second onto the toolbar slider's `0..=1` range logarithmically.
#[must_use]
pub fn zoom_fraction(pixels_per_second: f64) -> f64 {
    let ratio = MAX_PIXELS_PER_SECOND / MIN_PIXELS_PER_SECOND;
    let safe = pixels_per_second.clamp(MIN_PIXELS_PER_SECOND, MAX_PIXELS_PER_SECOND);
    (safe / MIN_PIXELS_PER_SECOND).ln() / ratio.ln()
}

/// The inverse of [`zoom_fraction`].
#[must_use]
pub fn pixels_per_second_at(fraction: f64) -> f64 {
    let ratio = MAX_PIXELS_PER_SECOND / MIN_PIXELS_PER_SECOND;
    let safe = fraction.clamp(0.0, 1.0);
    MIN_PIXELS_PER_SECOND * ratio.powf(safe)
}

/// One semi-implicit spring step. `dt` is clamped so a stalled frame cannot explode.
#[must_use]
pub fn spring_step(current: f64, velocity: f64, target: f64, dt: f64) -> (f64, f64) {
    let dt = if dt.is_finite() {
        dt.clamp(0.0, 1.0 / 30.0)
    } else {
        0.0
    };
    let velocity = if velocity.is_finite() { velocity } else { 0.0 };
    let target = if target.is_finite() { target } else { current };
    let acceleration = (target - current) * SPRING_STIFFNESS - velocity * SPRING_DAMPING;
    let next_velocity = velocity + acceleration * dt;
    (current + next_velocity * dt, next_velocity)
}

/// Keeps a scroll offset inside its scrollable range.
#[must_use]
pub fn clamp_scroll(value: f64, content: f64, viewport: f64) -> f64 {
    let max = (content - viewport).max(0.0);
    if !value.is_finite() {
        return 0.0;
    }
    value.clamp(0.0, max)
}

/// Zoom that fits the whole project in the visible lane width, with a small breathing margin.
#[must_use]
pub fn fit_pixels_per_second(duration: f64, visible_width: f64) -> f64 {
    let seconds = if duration.is_finite() {
        duration.max(0.1)
    } else {
        0.1
    };
    let width = if visible_width.is_finite() {
        visible_width.max(1.0)
    } else {
        1.0
    };
    ((width - 24.0).max(40.0) / seconds).clamp(MIN_PIXELS_PER_SECOND, MAX_PIXELS_PER_SECOND)
}

/// The exact stacked lane height: layout rows, keys, blur and the add-track row.
///
/// This deliberately has no phantom padding: `scroll_top` may only reach
/// `content_height - viewport_height`, so the last row can never reveal empty space.
#[must_use]
pub fn content_height(layout: &TrackLayout, keys_height: f64, blur_height: f64) -> f64 {
    layout.total_height + keys_height + blur_height + ADD_TRACK_ROW_GAP + ADD_TRACK_ROW_HEIGHT
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn zoom_fraction_round_trips() {
        for fraction in [0.0, 0.25, 0.5, 0.8, 1.0] {
            let pixels = pixels_per_second_at(fraction);
            assert!((zoom_fraction(pixels) - fraction).abs() < 1e-9);
        }
        assert_eq!(pixels_per_second_at(-1.0), MIN_PIXELS_PER_SECOND);
        assert_eq!(pixels_per_second_at(2.0), MAX_PIXELS_PER_SECOND);
    }

    #[test]
    fn spring_settles_monotonically_toward_the_target() {
        let (mut value, mut velocity) = (100.0, 0.0);
        for _ in 0..240 {
            let (next, next_velocity) = spring_step(value, velocity, 400.0, 1.0 / 60.0);
            assert!(next >= value - 1e-6, "spring never overshoots backwards");
            (value, velocity) = (next, next_velocity);
        }
        assert!((value - 400.0).abs() < 0.5, "settles at the target");
    }

    #[test]
    fn spring_is_stable_for_long_frames() {
        let (value, velocity) = spring_step(0.0, 0.0, 100.0, 10.0);
        assert!(value.is_finite() && velocity.is_finite());
        assert!(value <= 100.0);
    }

    #[test]
    fn scroll_clamps_to_content() {
        assert_eq!(clamp_scroll(-4.0, 1000.0, 200.0), 0.0);
        assert_eq!(clamp_scroll(900.0, 1000.0, 200.0), 800.0);
        assert_eq!(clamp_scroll(50.0, 100.0, 200.0), 0.0);
        assert_eq!(clamp_scroll(f64::NAN, 100.0, 200.0), 0.0);
    }

    #[test]
    fn content_height_is_exactly_the_stacked_rows() {
        let layout = ezdit_editor::layout_tracks(
            &[],
            ezdit_editor::TimelineDensityName::Normal,
            ezdit_editor::TimelineLaneVisibility::default(),
        );
        let expected = layout.total_height + 30.0 + 26.0 + ADD_TRACK_ROW_GAP + ADD_TRACK_ROW_HEIGHT;
        assert!((content_height(&layout, 30.0, 26.0) - expected).abs() < 1e-9);
        assert!(
            (content_height(&layout, 30.0, 0.0) - (layout.total_height + 30.0 + 32.0)).abs() < 1e-9,
            "no phantom padding is added past the add-track row"
        );
    }

    #[test]
    fn fit_never_leaves_the_supported_range() {
        assert_eq!(fit_pixels_per_second(0.0, 100_000.0), MAX_PIXELS_PER_SECOND);
        assert_eq!(
            fit_pixels_per_second(10_000.0, 100.0),
            MIN_PIXELS_PER_SECOND
        );
        let pps = fit_pixels_per_second(27.0, 1200.0);
        assert!(pps > MIN_PIXELS_PER_SECOND && pps < MAX_PIXELS_PER_SECOND);
    }
}
