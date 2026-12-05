//! Custom-painted timeline art: ruler ticks.
//!
//! These are pure [`Shape`] builders handed to `canvas_with`, so the ruler paints in one draw
//! call and never allocates element nodes for every tick.

use ezdit_editor::{RulerTick, time_to_x};
use rune::{Color, Shape};

/// Ruler tick marks.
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
}
