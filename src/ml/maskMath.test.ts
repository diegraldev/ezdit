import { describe, expect, it } from 'vitest';
import {
  DEFAULT_MASK_SMOOTHING,
  featherMask,
  MaskSmoother,
  maskToUint8,
  personAlphaFromMasks,
  smoothstep,
  thresholdMask,
} from './maskMath';

function alpha(...values: number[]): Float32Array {
  return new Float32Array(values);
}

describe('smoothstep', () => {
  it('clamps and interpolates', () => {
    expect(smoothstep(0, 1, -1)).toBe(0);
    expect(smoothstep(0, 1, 0)).toBe(0);
    expect(smoothstep(0, 1, 0.5)).toBeCloseTo(0.5);
    expect(smoothstep(0, 1, 1)).toBe(1);
    expect(smoothstep(0, 1, 2)).toBe(1);
  });

  it('handles a zero-width edge', () => {
    expect(smoothstep(0.5, 0.5, 0.4)).toBe(0);
    expect(smoothstep(0.5, 0.5, 0.5)).toBe(1);
  });
});

describe('personAlphaFromMasks', () => {
  it('inverts the background confidence', () => {
    const result = personAlphaFromMasks([alpha(0.9, 0.2), alpha(0.1, 0.8)]);
    expect(Array.from(result)).toEqual([expect.closeTo(0.1), expect.closeTo(0.8)]);
  });

  it('clamps out-of-range confidence', () => {
    const result = personAlphaFromMasks([alpha(-0.5, 1.5)]);
    expect(Array.from(result)).toEqual([1, 0]);
  });

  it('returns an empty mask when the background channel is missing', () => {
    expect(personAlphaFromMasks([])).toHaveLength(0);
  });
});

describe('thresholdMask', () => {
  it('is a no-op at zero', () => {
    const source = alpha(0, 0.25, 0.75, 1);
    expect(Array.from(thresholdMask(source, 0, 0.1))).toEqual(Array.from(source));
  });

  it('creates a soft cutoff', () => {
    const result = thresholdMask(alpha(0.2, 0.5, 0.8), 0.5, 0.2);
    expect(result[0]).toBeCloseTo(0);
    expect(result[1]).toBeCloseTo(0.5);
    expect(result[2]).toBeCloseTo(1);
  });
});

describe('featherMask', () => {
  it('keeps a constant field constant at the borders', () => {
    const width = 8;
    const height = 6;
    const source = new Float32Array(width * height).fill(0.7);
    const result = featherMask(source, width, height, 2);
    for (const value of result) expect(value).toBeCloseTo(0.7);
  });

  it('spreads a hotspot', () => {
    const width = 21;
    const height = 21;
    const source = new Float32Array(width * height);
    source[10 * width + 10] = 1;
    const result = featherMask(source, width, height, 2);
    expect(result[10 * width + 10] ?? 0).toBeGreaterThan(0);
    expect(result[10 * width + 9] ?? 0).toBeGreaterThan(0);
    expect(result[0] ?? 0).toBe(0);
  });

  it('returns a copy for zero radius', () => {
    const source = alpha(0, 1, 0);
    const result = featherMask(source, 3, 1, 0);
    expect(Array.from(result)).toEqual([0, 1, 0]);
    expect(result).not.toBe(source);
  });
});

describe('MaskSmoother', () => {
  it('lerps towards the new mask over time', () => {
    const smoother = new MaskSmoother({ smoothing: 0.5, feather: 0, threshold: 0 });
    const first = smoother.apply({ width: 1, height: 1, alpha: alpha(0) });
    expect(first.alpha[0]).toBe(0);
    const second = smoother.apply({ width: 1, height: 1, alpha: alpha(1) });
    expect(second.alpha[0]).toBeCloseTo(0.5);
    const third = smoother.apply({ width: 1, height: 1, alpha: alpha(1) });
    expect(third.alpha[0]).toBeCloseTo(0.75);
  });

  it('does not mutate results when the next frame arrives', () => {
    const smoother = new MaskSmoother({ smoothing: 1, feather: 0, threshold: 0 });
    const first = smoother.apply({ width: 2, height: 1, alpha: alpha(1, 0) });
    const snapshot = Array.from(first.alpha);
    smoother.apply({ width: 2, height: 1, alpha: alpha(0, 1) });
    expect(Array.from(first.alpha)).toEqual(snapshot);
  });

  it('resets temporal state on a resolution change', () => {
    const smoother = new MaskSmoother({ smoothing: 0.1, feather: 0, threshold: 0 });
    smoother.apply({ width: 1, height: 1, alpha: alpha(1) });
    const resized = smoother.apply({ width: 2, height: 1, alpha: alpha(1, 1) });
    expect(resized.alpha).toHaveLength(2);
    expect(resized.alpha[0]).toBeCloseTo(0.1);
    expect(resized.alpha[1]).toBeCloseTo(0.1);
  });

  it('applies threshold and feather with the configured size', () => {
    const smoother = new MaskSmoother({
      smoothing: 1,
      threshold: 0.5,
      softness: 0.2,
      feather: 1,
    });
    const result = smoother.apply({
      width: 3,
      height: 1,
      alpha: alpha(0.1, 0.5, 0.9),
    });
    expect(result.width).toBe(3);
    expect(result.alpha).toHaveLength(3);
    expect(result.alpha[1] ?? 0).toBeGreaterThan(0.2);
  });

  it('defaults match the documented webcam matte settings', () => {
    const smoother = new MaskSmoother();
    expect(smoother.options).toEqual(DEFAULT_MASK_SMOOTHING);
  });
});

describe('maskToUint8', () => {
  it('maps alpha to bytes', () => {
    expect(Array.from(maskToUint8(alpha(-1, 0, 0.5, 1, 2)))).toEqual([0, 0, 128, 255, 255]);
  });
});
