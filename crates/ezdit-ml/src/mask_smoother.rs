//! Pure mask math and temporal smoothing for the webcam matte.
//!
//! This is a line-for-line port of `src/ml/maskMath.ts`: confidence clamping, soft
//! thresholding, box-blur feathering and the stateful [`MaskSmoother`]. Everything
//! here is allocation-free once the smoother buffers are warm, so the matte worker
//! can keep a steady cadence.

use crate::MatteSmoothingOptions;

/// Default smoothing used by the webcam matte when the project does not override it.
pub const DEFAULT_MASK_SMOOTHING: MatteSmoothingOptions = MatteSmoothingOptions {
    smoothing: 0.35,
    feather: 2.0,
    threshold: 0.0,
    softness: 0.08,
};

/// A float person-confidence mask.
#[derive(Clone, Debug, PartialEq)]
pub struct MaskFrame {
    /// Mask width in pixels.
    pub width: u32,
    /// Mask height in pixels.
    pub height: u32,
    /// Row-major confidence values in `0..1`.
    pub alpha: Vec<f32>,
}

impl MaskFrame {
    /// Creates an empty mask.
    #[must_use]
    pub fn empty() -> Self {
        Self {
            width: 0,
            height: 0,
            alpha: Vec::new(),
        }
    }

    /// Creates a mask from raw parts, returning an empty mask when the same length does not match.
    #[must_use]
    pub fn new(width: u32, height: u32, alpha: Vec<f32>) -> Self {
        if width == 0 || height == 0 || alpha.len() != width as usize * height as usize {
            return Self::empty();
        }
        Self {
            width,
            height,
            alpha,
        }
    }
}

/// Clamps a value into `0..=1`, treating non-finite values as zero.
#[must_use]
pub fn clamp01(value: f64) -> f64 {
    if !value.is_finite() {
        return 0.0;
    }
    value.clamp(0.0, 1.0)
}

/// Smooth Hermite interpolation between two edges.
#[must_use]
pub fn smoothstep(edge0: f64, edge1: f64, value: f64) -> f64 {
    if edge1 <= edge0 {
        return if value < edge0 { 0.0 } else { 1.0 };
    }
    let t = clamp01((value - edge0) / (edge1 - edge0));
    t * t * (3.0 - 2.0 * t)
}

fn clamp_index(value: isize, max: isize) -> isize {
    value.clamp(0, max)
}

/// Sliding-window box blur along one axis, clamped at the borders.
fn blur_axis(
    src: &[f32],
    dst: &mut [f32],
    width: usize,
    height: usize,
    radius: usize,
    horizontal: bool,
) {
    let lines = if horizontal { height } else { width };
    let length = if horizontal { width } else { height };
    let stride = if horizontal { 1 } else { width };
    let window = (radius * 2 + 1) as f32;
    let last = length.saturating_sub(1) as isize;
    let radius = radius as isize;

    for line in 0..lines {
        let base = if horizontal { line * width } else { line };
        let mut sum = 0.0_f32;
        for offset in -radius..=radius {
            let index = base + clamp_index(offset, last) as usize * stride;
            sum += src.get(index).copied().unwrap_or(0.0);
        }
        for index in 0..length {
            if let Some(slot) = dst.get_mut(base + index * stride) {
                *slot = sum / window;
            }
            let outgoing_index =
                base + clamp_index(index as isize - radius, last) as usize * stride;
            let incoming_index =
                base + clamp_index(index as isize + radius + 1, last) as usize * stride;
            let outgoing = src.get(outgoing_index).copied().unwrap_or(0.0);
            let incoming = src.get(incoming_index).copied().unwrap_or(0.0);
            sum += incoming - outgoing;
        }
    }
}

/// Feathers a mask with two horizontal/vertical box passes, approximating a Gaussian.
#[must_use]
pub fn feather_mask(src: &[f32], width: usize, height: usize, radius: f64) -> Vec<f32> {
    let size = width.saturating_mul(height);
    if size == 0 {
        return Vec::new();
    }
    let clamped_radius = radius.round().clamp(0.0, 12.0) as usize;
    if clamped_radius == 0 || width < 2 || height < 2 || src.len() != size {
        return src.to_vec();
    }

    let mut first = vec![0.0_f32; size];
    let mut second = vec![0.0_f32; size];
    blur_axis(src, &mut first, width, height, clamped_radius, true);
    blur_axis(&first, &mut second, width, height, clamped_radius, false);
    blur_axis(&second, &mut first, width, height, clamped_radius, true);
    blur_axis(&first, &mut second, width, height, clamped_radius, false);
    second
}

/// Feathers a mask into caller-provided buffers.
///
/// `tmp` and `out` must both be `width * height` long. Returns `false` when they are
/// not, in which case the caller should fall back to [`feather_mask`].
pub fn feather_mask_into(
    src: &[f32],
    width: usize,
    height: usize,
    radius: f64,
    tmp: &mut [f32],
    out: &mut [f32],
) -> bool {
    let size = width.saturating_mul(height);
    if size == 0 {
        return true;
    }
    if src.len() != size || tmp.len() != size || out.len() != size {
        return false;
    }
    let clamped_radius = radius.round().clamp(0.0, 12.0) as usize;
    if clamped_radius == 0 || width < 2 || height < 2 {
        out.copy_from_slice(src);
        return true;
    }

    blur_axis(src, tmp, width, height, clamped_radius, true);
    blur_axis(tmp, out, width, height, clamped_radius, false);
    blur_axis(out, tmp, width, height, clamped_radius, true);
    blur_axis(tmp, out, width, height, clamped_radius, false);
    true
}

/// Applies a soft cut-off. `threshold == 0` is a no-op so raw confidence survives.
#[must_use]
pub fn threshold_mask(alpha: &[f32], threshold: f64, softness: f64) -> Vec<f32> {
    let mut out = vec![0.0_f32; alpha.len()];
    threshold_mask_into(alpha, threshold, softness, &mut out);
    out
}

/// Applies a soft cut-off into an existing buffer.
pub fn threshold_mask_into(alpha: &[f32], threshold: f64, softness: f64, out: &mut [f32]) {
    let cut = clamp01(threshold);
    let length = alpha.len().min(out.len());
    if cut == 0.0 {
        out[..length].copy_from_slice(&alpha[..length]);
        return;
    }
    let half = softness.max(0.001) / 2.0;
    let low = cut - half;
    let high = cut + half;
    for (slot, value) in out.iter_mut().zip(alpha.iter()).take(length) {
        *slot = smoothstep(low, high, f64::from(*value)) as f32;
    }
}

/// Converts per-class confidence masks into a person alpha by inverting the background class.
#[must_use]
pub fn person_alpha_from_masks(masks: &[Vec<f32>], background_index: usize) -> Vec<f32> {
    let Some(background) = masks.get(background_index) else {
        return Vec::new();
    };
    background
        .iter()
        .map(|value| clamp01(1.0 - f64::from(*value)) as f32)
        .collect()
}

/// Maps float alpha to 8-bit values for an R8 texture upload.
#[must_use]
pub fn mask_to_u8(alpha: &[f32]) -> Vec<u8> {
    alpha
        .iter()
        .map(|value| (clamp01(f64::from(*value)) * 255.0).round() as u8)
        .collect()
}

/// Stateful temporal smoother: lerp with the previous mask, soft threshold, then feather.
///
/// Buffers are reused between frames and every result is copied, so a caller can keep the
/// returned mask while the next frame is being processed.
#[derive(Clone, Debug)]
pub struct MaskSmoother {
    options: MatteSmoothingOptions,
    width: usize,
    height: usize,
    previous: Vec<f32>,
    work: Vec<f32>,
    tmp: Vec<f32>,
    feathered: Vec<f32>,
}

impl MaskSmoother {
    /// Creates a smoother, clamping and defaulting each option like the TS implementation.
    #[must_use]
    pub fn new(options: MatteSmoothingOptions) -> Self {
        let defaults = DEFAULT_MASK_SMOOTHING;
        let resolved = MatteSmoothingOptions {
            smoothing: clamp01(finite_or(options.smoothing, defaults.smoothing)),
            feather: finite_or(options.feather, defaults.feather).max(0.0),
            threshold: clamp01(finite_or(options.threshold, defaults.threshold)),
            softness: finite_or(options.softness, defaults.softness).max(0.001),
        };
        Self {
            options: resolved,
            width: 0,
            height: 0,
            previous: Vec::new(),
            work: Vec::new(),
            tmp: Vec::new(),
            feathered: Vec::new(),
        }
    }

    /// The resolved options actually used by the smoother.
    #[must_use]
    pub fn options(&self) -> MatteSmoothingOptions {
        self.options
    }

    /// Drops temporal state and buffers, e.g. after a seek.
    pub fn reset(&mut self) {
        self.width = 0;
        self.height = 0;
        self.previous.clear();
        self.work.clear();
        self.tmp.clear();
        self.feathered.clear();
    }

    /// Smooths one mask frame and returns a copy safe to keep.
    pub fn apply(&mut self, next: &MaskFrame) -> MaskFrame {
        let width = next.width as usize;
        let height = next.height as usize;
        let size = width.saturating_mul(height);
        if width == 0 || height == 0 || size == 0 || next.alpha.len() != size {
            return MaskFrame::empty();
        }

        if self.width != width || self.height != height || self.work.len() != size {
            self.width = width;
            self.height = height;
            self.previous = vec![0.0; size];
            self.work = vec![0.0; size];
            self.tmp = vec![0.0; size];
            self.feathered = vec![0.0; size];
        }

        let weight = self.options.smoothing as f32;
        for index in 0..size {
            let current = clamp01(f64::from(next.alpha[index])) as f32;
            let blended = self.previous[index] * (1.0 - weight) + current * weight;
            self.work[index] = blended;
            self.previous[index] = blended;
        }

        let threshold = self.options.threshold;
        let softness = self.options.softness;
        if threshold > 0.0 {
            let (work, rest) = (&mut self.work, &mut self.tmp);
            threshold_mask_into(work, threshold, softness, rest);
            std::mem::swap(work, rest);
        }

        if self.options.feather > 0.0 {
            let (work, tmp, feathered) = (&self.work, &mut self.tmp, &mut self.feathered);
            if feather_mask_into(work, width, height, self.options.feather, tmp, feathered) {
                return MaskFrame::new(next.width, next.height, feathered.clone());
            }
        }

        MaskFrame::new(next.width, next.height, self.work.clone())
    }
}

fn finite_or(value: f64, fallback: f64) -> f64 {
    if value.is_finite() { value } else { fallback }
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used, clippy::expect_used, clippy::panic)]

    use super::*;

    fn alpha(values: &[f32]) -> Vec<f32> {
        values.to_vec()
    }

    #[test]
    fn smoothstep_clamps_and_interpolates() {
        assert_eq!(smoothstep(0.0, 1.0, -1.0), 0.0);
        assert_eq!(smoothstep(0.0, 1.0, 0.0), 0.0);
        assert!((smoothstep(0.0, 1.0, 0.5) - 0.5).abs() < 1e-6);
        assert_eq!(smoothstep(0.0, 1.0, 1.0), 1.0);
        assert_eq!(smoothstep(0.0, 1.0, 2.0), 1.0);
    }

    #[test]
    fn smoothstep_handles_zero_width_edge() {
        assert_eq!(smoothstep(0.5, 0.5, 0.4), 0.0);
        assert_eq!(smoothstep(0.5, 0.5, 0.5), 1.0);
    }

    #[test]
    fn person_alpha_inverts_background() {
        let result = person_alpha_from_masks(&[alpha(&[0.9, 0.2]), alpha(&[0.1, 0.8])], 0);
        assert!((result[0] - 0.1).abs() < 1e-6);
        assert!((result[1] - 0.8).abs() < 1e-6);
    }

    #[test]
    fn person_alpha_clamps_out_of_range() {
        let result = person_alpha_from_masks(&[alpha(&[-0.5, 1.5])], 0);
        assert_eq!(result, vec![1.0, 0.0]);
    }

    #[test]
    fn person_alpha_empty_when_background_missing() {
        assert!(person_alpha_from_masks(&[], 0).is_empty());
    }

    #[test]
    fn threshold_is_noop_at_zero() {
        let source = alpha(&[0.0, 0.25, 0.75, 1.0]);
        assert_eq!(threshold_mask(&source, 0.0, 0.1), source);
    }

    #[test]
    fn threshold_creates_soft_cutoff() {
        let result = threshold_mask(&[0.2, 0.5, 0.8], 0.5, 0.2);
        assert!((result[0] - 0.0).abs() < 1e-6);
        assert!((result[1] - 0.5).abs() < 1e-6);
        assert!((result[2] - 1.0).abs() < 1e-6);
    }

    #[test]
    fn feather_keeps_constant_field_constant_at_borders() {
        let source = vec![0.7_f32; 8 * 6];
        let result = feather_mask(&source, 8, 6, 2.0);
        for value in result {
            assert!((value - 0.7).abs() < 1e-5);
        }
    }

    #[test]
    fn feather_spreads_a_hotspot() {
        let width = 21;
        let height = 21;
        let mut source = vec![0.0_f32; width * height];
        source[10 * width + 10] = 1.0;
        let result = feather_mask(&source, width, height, 2.0);
        assert!(result[10 * width + 10] > 0.0);
        assert!(result[10 * width + 9] > 0.0);
        assert_eq!(result[0], 0.0);
    }

    #[test]
    fn feather_zero_radius_returns_a_copy() {
        let source = alpha(&[0.0, 1.0, 0.0]);
        assert_eq!(feather_mask(&source, 3, 1, 0.0), source);
    }

    #[test]
    fn smoother_lerps_towards_new_mask() {
        let mut smoother = MaskSmoother::new(MatteSmoothingOptions {
            smoothing: 0.5,
            feather: 0.0,
            threshold: 0.0,
            softness: 0.1,
        });
        let first = smoother.apply(&MaskFrame::new(1, 1, alpha(&[0.0])));
        assert_eq!(first.alpha[0], 0.0);
        let second = smoother.apply(&MaskFrame::new(1, 1, alpha(&[1.0])));
        assert!((second.alpha[0] - 0.5).abs() < 1e-6);
        let third = smoother.apply(&MaskFrame::new(1, 1, alpha(&[1.0])));
        assert!((third.alpha[0] - 0.75).abs() < 1e-6);
    }

    #[test]
    fn smoother_results_do_not_change_when_next_frame_arrives() {
        let mut smoother = MaskSmoother::new(MatteSmoothingOptions {
            smoothing: 1.0,
            feather: 0.0,
            threshold: 0.0,
            softness: 0.1,
        });
        let first = smoother.apply(&MaskFrame::new(2, 1, alpha(&[1.0, 0.0])));
        let snapshot = first.alpha.clone();
        smoother.apply(&MaskFrame::new(2, 1, alpha(&[0.0, 1.0])));
        assert_eq!(first.alpha, snapshot);
    }

    #[test]
    fn smoother_resets_temporal_state_on_resolution_change() {
        let mut smoother = MaskSmoother::new(MatteSmoothingOptions {
            smoothing: 0.1,
            feather: 0.0,
            threshold: 0.0,
            softness: 0.1,
        });
        smoother.apply(&MaskFrame::new(1, 1, alpha(&[1.0])));
        let resized = smoother.apply(&MaskFrame::new(2, 1, alpha(&[1.0, 1.0])));
        assert_eq!(resized.alpha.len(), 2);
        assert!((resized.alpha[0] - 0.1).abs() < 1e-6);
        assert!((resized.alpha[1] - 0.1).abs() < 1e-6);
    }

    #[test]
    fn smoother_applies_threshold_and_feather() {
        let mut smoother = MaskSmoother::new(MatteSmoothingOptions {
            smoothing: 1.0,
            feather: 1.0,
            threshold: 0.5,
            softness: 0.2,
        });
        let result = smoother.apply(&MaskFrame::new(3, 1, alpha(&[0.1, 0.5, 0.9])));
        assert_eq!(result.width, 3);
        assert_eq!(result.alpha.len(), 3);
        assert!(result.alpha[1] > 0.2);
    }

    #[test]
    fn default_smoothing_matches_webcam_profile() {
        assert_eq!(DEFAULT_MASK_SMOOTHING.smoothing, 0.35);
        assert_eq!(DEFAULT_MASK_SMOOTHING.feather, 2.0);
        assert_eq!(DEFAULT_MASK_SMOOTHING.threshold, 0.0);
        assert_eq!(DEFAULT_MASK_SMOOTHING.softness, 0.08);
    }

    #[test]
    fn mask_to_u8_maps_alpha() {
        assert_eq!(
            mask_to_u8(&[-1.0, 0.0, 0.5, 1.0, 2.0]),
            vec![0, 0, 128, 255, 255]
        );
    }
}
