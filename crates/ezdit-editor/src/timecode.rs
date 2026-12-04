//! Timecode and duration labels.

use crate::util::clamp;

/// Fallback frame rate for callers that do not know the project yet.
pub const DEFAULT_TIMECODE_FPS: f64 = 60.0;

fn safe_fps(fps: f64) -> i64 {
    if !fps.is_finite() || fps <= 0.0 {
        return DEFAULT_TIMECODE_FPS as i64;
    }
    clamp(fps.round(), 1.0, 240.0) as i64
}

/// Formats seconds as editor timecode `HH:MM:SS:FF` at the given frame rate.
///
/// `fps = None` (or a non-positive value) falls back to [`DEFAULT_TIMECODE_FPS`].
#[must_use]
pub fn format_timecode(seconds: f64, fps: Option<f64>) -> String {
    let fps = safe_fps(fps.unwrap_or(DEFAULT_TIMECODE_FPS));
    let safe = if seconds.is_finite() {
        seconds.max(0.0)
    } else {
        0.0
    };
    // `+ 1e-6` keeps a value that landed exactly on a frame boundary from flooring
    // to the previous frame through float error.
    let total_frames = (safe * fps as f64 + 1e-6).floor() as i64;
    let frames = total_frames % fps;
    let total_seconds = total_frames / fps;
    let secs = total_seconds % 60;
    let minutes = (total_seconds / 60) % 60;
    let hours = total_seconds / 3600;
    format!("{hours:02}:{minutes:02}:{secs:02}:{frames:02}")
}

/// Formats seconds for the ruler, with optional sub-second digits.
#[must_use]
pub fn format_ruler_time(seconds: f64, fraction_digits: u32) -> String {
    let safe = seconds.max(0.0);
    let minutes = (safe / 60.0).floor() as i64;
    let secs = (safe % 60.0).floor() as i64;
    let base = format!("{minutes}:{secs:02}");
    if fraction_digits == 0 {
        return base;
    }
    let scale = 10_f64.powi(fraction_digits as i32);
    let fraction = ((safe % 1.0) * scale).floor() as i64;
    format!(
        "{base}.{fraction:0width$}",
        width = fraction_digits as usize
    )
}

/// Compact duration label for clip headers.
#[must_use]
pub fn format_duration(seconds: f64) -> String {
    let safe = seconds.max(0.0);
    if safe >= 60.0 {
        return format_ruler_time(safe, if safe < 600.0 { 1 } else { 0 });
    }
    format!("{safe:.1}s")
}
