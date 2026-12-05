//! Custom-painted timeline art: ruler ticks, waveforms and filmstrip thumbnails.
//!
//! These are pure [`Shape`] builders handed to `canvas_with`, so a lane paints in one draw call
//! and never allocates element nodes for every tick or bar.

use ezdit_editor::{RulerTick, synthetic_peaks, time_to_x};
use rune::{Color, Shape};

/// Ruler tick marks and optional lane grid lines.
#[must_use]
pub fn ruler_shape(
    [width, height]: [f32; 2],
    ticks: &[RulerTick],
    scroll_left: f64,
    pixels_per_second: f64,
    label_width: f64,
    major: Color,
    minor: Color,
) -> Shape {
    let mut shape = Shape::new();
    for tick in ticks {
        let x = (label_width + time_to_x(tick.time, pixels_per_second) - scroll_left) as f32;
        if x < label_width as f32 - 1.0 || x > width + 1.0 {
            continue;
        }
        if tick.major {
            shape = shape.line(
                [x, height - 11.0],
                [x, height],
                1.0,
                rune::LineCap::Butt,
                major,
            );
        } else {
            shape = shape.line(
                [x, height - 4.0],
                [x, height],
                1.0,
                rune::LineCap::Butt,
                minor,
            );
        }
    }
    shape
}

/// Faint vertical grid lines across a lane, aligned with the ruler's major ticks.
#[must_use]
pub fn grid_shape(
    [width, height]: [f32; 2],
    ticks: &[RulerTick],
    scroll_left: f64,
    pixels_per_second: f64,
    label_width: f64,
    color: Color,
) -> Shape {
    let mut shape = Shape::new();
    for tick in ticks.iter().filter(|tick| tick.major) {
        let x = (label_width + time_to_x(tick.time, pixels_per_second) - scroll_left) as f32;
        if x < label_width as f32 || x > width {
            continue;
        }
        shape = shape.line([x, 0.0], [x, height], 1.0, rune::LineCap::Butt, color);
    }
    shape
}

/// A deterministic audio waveform built from the shared synthetic peaks.
#[must_use]
pub fn waveform_shape(
    [width, height]: [f32; 2],
    seed: &str,
    color: Color,
    midline: Color,
) -> Shape {
    let bars = ((width / 2.6).floor() as usize).clamp(8, 480);
    let peaks = synthetic_peaks(seed, bars as f64);
    let step = width / bars as f32;
    let middle = height * 0.5;
    let mut shape = Shape::new().line(
        [0.0, middle],
        [width, middle],
        1.0,
        rune::LineCap::Butt,
        midline,
    );
    for (index, peak) in peaks.iter().enumerate() {
        let amplitude = (peak.clamp(0.0, 1.0) as f32 * (height * 0.82)).max(1.5);
        let x = index as f32 * step;
        let half = amplitude * 0.5;
        shape = shape.rect([x, middle - half, 1.4f32.min(step * 0.7), amplitude], color);
    }
    shape
}

/// Placeholder filmstrip: evenly spaced thumbnail slots with deterministic tones.
#[must_use]
pub fn filmstrip_shape([width, height]: [f32; 2], seed: &str, base: Color, edge: Color) -> Shape {
    let mut shape = Shape::new();
    if width < 80.0 {
        return shape;
    }
    let slot = (height * 1.6).clamp(52.0, 96.0);
    let count = (width / slot).floor().max(1.0) as usize;
    let mut hasher = seed.bytes().fold(2_166_136_261u32, |state, byte| {
        (state ^ u32::from(byte)).wrapping_mul(16_777_619)
    });
    for index in 0..count {
        hasher = hasher.wrapping_mul(1_664_525).wrapping_add(1_013_904_223);
        let tone = 0.015 + (hasher >> 24) as f32 / 255.0 * 0.07;
        let x = index as f32 * slot;
        shape = shape.rect(
            [x + 2.0, 4.0, slot - 5.0, height - 8.0],
            base_alpha(base, tone),
        );
        shape = shape.line([x, 0.0], [x, height], 1.0, rune::LineCap::Butt, edge);
    }
    shape
}

fn base_alpha(base: Color, lift: f32) -> Color {
    Color {
        r: (base.r + lift).min(1.0),
        g: (base.g + lift).min(1.0),
        b: (base.b + lift).min(1.0),
        a: base.a,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use ezdit_editor::build_ticks;

    #[test]
    fn ruler_skips_ticks_left_of_the_labels() {
        let ticks = build_ticks(20.0, 70.0, None);
        let shape = ruler_shape(
            [800.0, 28.0],
            &ticks,
            0.0,
            70.0,
            176.0,
            Color::WHITE,
            Color::WHITE,
        );
        assert!(!shape.ops.is_empty());
    }

    #[test]
    fn waveform_scales_with_width() {
        let narrow = waveform_shape([40.0, 30.0], "clip-mic", Color::WHITE, Color::WHITE);
        let wide = waveform_shape([800.0, 30.0], "clip-mic", Color::WHITE, Color::WHITE);
        assert!(wide.ops.len() > narrow.ops.len());
    }

    #[test]
    fn filmstrip_is_empty_when_too_narrow() {
        let shape = filmstrip_shape([20.0, 30.0], "clip-screen", Color::WHITE, Color::WHITE);
        assert!(shape.ops.is_empty());
    }
}
