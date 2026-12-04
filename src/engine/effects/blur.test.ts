import { describe, expect, it } from 'vitest';
import type { BlurBlock } from '@/state/schema';
import {
  blurWeightAt,
  createBlurBlock,
  DEFAULT_BLUR_FEATHER,
  DEFAULT_BLUR_RADIUS,
  MAX_BLUR_SIZE,
  MIN_BLUR_SIZE,
  normalizeBlurBlock,
  resolveBlurFollow,
  sampleBlurAt,
  smoothFollowPoint,
  writeBlurBounds,
  writeBlurSample,
} from './blur';

const CANVAS = { width: 1920, height: 1080 };

function makeBlock(overrides: Partial<BlurBlock> = {}): BlurBlock {
  return createBlurBlock({
    id: 'blur-1',
    start: 1,
    duration: 4,
    x: 0.5,
    y: 0.5,
    width: 0.25,
    height: 0.2,
    rotation: 0,
    strength: 1,
    feather: 0.08,
    radius: 0.22,
    follow: 'fixed',
    fade: 0,
    ...overrides,
  });
}

describe('createBlurBlock', () => {
  it('fills every field with a usable default', () => {
    const block = createBlurBlock({ id: 'demo' });
    expect(block.id).toBe('demo');
    expect(block.start).toBe(0);
    expect(block.duration).toBeGreaterThan(0);
    expect(block.x).toBe(0.5);
    expect(block.y).toBe(0.5);
    expect(block.follow).toBe('fixed');
    expect(block.feather).toBe(DEFAULT_BLUR_FEATHER);
    expect(block.radius).toBe(DEFAULT_BLUR_RADIUS);
    expect(block.strength).toBeGreaterThan(0);
    expect(block.strength).toBeLessThanOrEqual(1);
  });

  it('clamps authored values into the renderable range', () => {
    const block = createBlurBlock({
      id: 'clamped',
      start: -4,
      duration: -1,
      x: -1,
      y: 2,
      width: 0,
      height: 99,
      strength: 4,
      feather: 2,
      radius: -3,
      fade: 5,
    });
    expect(block.start).toBe(0);
    expect(block.duration).toBeGreaterThanOrEqual(0.1);
    expect(block.x).toBe(0);
    expect(block.y).toBe(1);
    expect(block.width).toBe(MIN_BLUR_SIZE);
    expect(block.height).toBe(MAX_BLUR_SIZE);
    expect(block.strength).toBe(1);
    expect(block.feather).toBe(0.5);
    expect(block.radius).toBe(0);
    expect(block.fade).toBe(1);
  });

  it('normalizes without changing identity', () => {
    const block = makeBlock({ x: 4, width: -2 });
    const normalized = normalizeBlurBlock(block);
    expect(normalized.id).toBe(block.id);
    expect(normalized.x).toBe(1);
    expect(normalized.width).toBe(MIN_BLUR_SIZE);
  });

  it('generates unique ids', () => {
    const ids = new Set(Array.from({ length: 8 }, () => createBlurBlock().id));
    expect(ids.size).toBe(8);
  });

  it('falls back to fixed for unknown follow modes and blank ids', () => {
    const block = createBlurBlock({ id: '', follow: 'bogus' as BlurBlock['follow'] });
    expect(block.id.length).toBeGreaterThan(0);
    expect(block.follow).toBe('fixed');
  });
});

describe('blurWeightAt', () => {
  it('is one for the whole block when fade is disabled', () => {
    const block = makeBlock({ fade: 0 });
    expect(blurWeightAt(block, 0.999)).toBe(0);
    expect(blurWeightAt(block, 1)).toBe(1);
    expect(blurWeightAt(block, 4.9)).toBe(1);
    expect(blurWeightAt(block, 5)).toBe(0);
  });

  it('eases in and out symmetrically', () => {
    const block = makeBlock({ start: 2, duration: 4, fade: 0.4 });
    expect(blurWeightAt(block, 2)).toBe(0);
    expect(blurWeightAt(block, 2.2)).toBeCloseTo(0.5, 6);
    expect(blurWeightAt(block, 2.4)).toBeCloseTo(1, 6);
    expect(blurWeightAt(block, 5.6)).toBeCloseTo(1, 6);
    expect(blurWeightAt(block, 5.8)).toBeCloseTo(0.5, 6);
    expect(blurWeightAt(block, 6)).toBe(0);
  });

  it('caps the fade at half the duration so short blocks still peak', () => {
    const block = makeBlock({ start: 0, duration: 0.2, fade: 1 });
    expect(blurWeightAt(block, 0.1)).toBeCloseTo(1, 6);
  });

  it('rejects non-finite times', () => {
    const block = makeBlock();
    expect(blurWeightAt(block, Number.NaN)).toBe(0);
    expect(blurWeightAt(block, Number.POSITIVE_INFINITY)).toBe(0);
  });
});

describe('resolveBlurFollow', () => {
  it('keeps the authored anchor in fixed mode', () => {
    const block = makeBlock({ x: 0.2, y: 0.8, follow: 'fixed' });
    expect(resolveBlurFollow(block, { ...CANVAS, zoomFocus: { x: 0.9, y: 0.1 } })).toEqual({
      x: 0.2,
      y: 0.8,
    });
  });

  it('tracks the zoom focus in zoom mode', () => {
    const block = makeBlock({ follow: 'zoom' });
    expect(resolveBlurFollow(block, { ...CANVAS, zoomFocus: { x: 0.25, y: 0.75 } })).toEqual({
      x: 0.25,
      y: 0.75,
    });
  });

  it('tracks the supplied pointer in cursor mode', () => {
    const block = makeBlock({ follow: 'cursor' });
    expect(resolveBlurFollow(block, { ...CANVAS, cursor: { x: 0.1, y: 0.3 } })).toEqual({
      x: 0.1,
      y: 0.3,
    });
  });

  it('falls back to the anchor when follow data is missing', () => {
    const block = makeBlock({ x: 0.3, y: 0.4, follow: 'cursor' });
    expect(resolveBlurFollow(block, { ...CANVAS, zoomFocus: { x: 0.9, y: 0.9 } })).toEqual({
      x: 0.3,
      y: 0.4,
    });
  });
});

describe('writeBlurSample', () => {
  it('maps normalized geometry to project pixels', () => {
    const out = sampleBlurAt(makeBlock(), 2, CANVAS);
    expect(out.active).toBe(true);
    expect(out.opacity).toBe(1);
    expect(out.strength).toBe(1);
    expect(out.centerX).toBe(960);
    expect(out.centerY).toBe(540);
    expect(out.halfWidth).toBe(240);
    expect(out.halfHeight).toBe(108);
    expect(out.radius).toBeCloseTo(0.22 * 216, 6);
    expect(out.feather).toBeCloseTo(0.08 * 216, 6);
    expect(out.rotation).toBe(0);
  });

  it('converts degrees to radians', () => {
    const out = sampleBlurAt(makeBlock({ rotation: 90 }), 2, CANVAS);
    expect(out.rotation).toBeCloseTo(Math.PI / 2, 6);
  });

  it('follows the zoom focus in normalized canvas space', () => {
    const out = sampleBlurAt(makeBlock({ follow: 'zoom' }), 2, {
      ...CANVAS,
      zoomFocus: { x: 0.25, y: 0.75 },
    });
    expect(out.centerX).toBe(480);
    expect(out.centerY).toBe(810);
  });

  it('uses the cursor when one is available', () => {
    const out = sampleBlurAt(makeBlock({ follow: 'cursor' }), 2, {
      ...CANVAS,
      cursor: { x: 0.1, y: 0.9 },
    });
    expect(out.centerX).toBeCloseTo(192, 6);
    expect(out.centerY).toBeCloseTo(972, 6);
  });

  it('applies the fade envelope to opacity but not geometry', () => {
    const block = makeBlock({ start: 2, duration: 4, fade: 0.4 });
    const out = sampleBlurAt(block, 2.2, CANVAS);
    expect(out.active).toBe(true);
    expect(out.opacity).toBeCloseTo(0.5, 6);
    expect(out.halfWidth).toBe(240);
  });

  it('is inactive before, after, and while fully faded out', () => {
    const block = makeBlock({ start: 2, duration: 4, fade: 0.4 });
    expect(sampleBlurAt(block, 1.9, CANVAS).active).toBe(false);
    expect(sampleBlurAt(block, 6, CANVAS).active).toBe(false);
    expect(sampleBlurAt(block, 2, CANVAS).active).toBe(false);
  });

  it('is inactive with zero strength', () => {
    expect(sampleBlurAt(makeBlock({ strength: 0 }), 2, CANVAS).active).toBe(false);
  });

  it('reuses the output object without leaking previous values', () => {
    const out = sampleBlurAt(makeBlock(), 2, CANVAS);
    writeBlurSample(out, makeBlock({ strength: 0 }), 2, CANVAS);
    expect(out.active).toBe(false);
    expect(out.opacity).toBe(0);
    expect(out.centerX).toBe(0);
    expect(out.strength).toBe(0);
  });

  it('survives absurd input without NaN', () => {
    const block = {
      ...makeBlock(),
      x: Number.NaN,
      width: Number.NaN,
      feather: Number.NaN,
      radius: Number.NaN,
      rotation: Number.NaN,
    } as BlurBlock;
    const out = sampleBlurAt(block, 2, { width: Number.NaN, height: Number.NaN });
    expect(out.active).toBe(true);
    expect(Number.isFinite(out.centerX)).toBe(true);
    expect(Number.isFinite(out.centerY)).toBe(true);
    expect(Number.isFinite(out.halfWidth)).toBe(true);
    expect(Number.isFinite(out.radius)).toBe(true);
    expect(Number.isFinite(out.feather)).toBe(true);
    expect(Number.isFinite(out.rotation)).toBe(true);
  });
});

describe('writeBlurBounds', () => {
  it('expands an unrotated rect by the padding', () => {
    const bounds = writeBlurBounds({ x: 0, y: 0, width: 0, height: 0 }, 100, 200, 40, 20, 0, 5);
    expect(bounds).toEqual({ x: 55, y: 175, width: 90, height: 50 });
  });

  it('swaps extents at 90 degrees', () => {
    const bounds = writeBlurBounds({ x: 0, y: 0, width: 0, height: 0 }, 0, 0, 40, 20, Math.PI / 2);
    expect(bounds.x).toBeCloseTo(-20, 6);
    expect(bounds.y).toBeCloseTo(-40, 6);
    expect(bounds.width).toBeCloseTo(40, 6);
    expect(bounds.height).toBeCloseTo(80, 6);
  });

  it('uses the rotated diagonal at 45 degrees', () => {
    const bounds = writeBlurBounds({ x: 0, y: 0, width: 0, height: 0 }, 0, 0, 10, 10, Math.PI / 4);
    const extent = (10 + 10) * (Math.SQRT2 / 2);
    expect(bounds.width).toBeCloseTo(extent * 2, 6);
    expect(bounds.height).toBeCloseTo(extent * 2, 6);
  });
});

describe('smoothFollowPoint', () => {
  const stepSampler = (time: number, out: { x: number; y: number }) => {
    const value = time >= 1 ? 1 : 0;
    out.x = value;
    out.y = value * 2;
  };

  it('returns the exact target when smoothing is disabled', () => {
    expect(smoothFollowPoint(stepSampler, 1, { smoothing: 0 })).toEqual({ x: 1, y: 2 });
  });

  it('eases a step instead of jumping', () => {
    const atEdge = smoothFollowPoint(stepSampler, 1, { smoothing: 0.18, taps: 8 });
    expect(atEdge.x).toBeGreaterThan(0);
    expect(atEdge.x).toBeLessThan(1);
    expect(atEdge.y).toBeCloseTo(atEdge.x * 2, 6);
  });

  it('converges to the target away from the step', () => {
    const settled = smoothFollowPoint(stepSampler, 3, { smoothing: 0.18, taps: 8 });
    expect(settled.x).toBeCloseTo(1, 6);
    expect(settled.y).toBeCloseTo(2, 6);
  });

  it('is deterministic for the same time and options', () => {
    const first = smoothFollowPoint(stepSampler, 1.2, { smoothing: 0.2, taps: 6 });
    const second = smoothFollowPoint(stepSampler, 1.2, { smoothing: 0.2, taps: 6 });
    expect(first).toEqual(second);
  });

  it('tolerates invalid options', () => {
    const point = smoothFollowPoint(stepSampler, 1, {
      step: Number.NaN,
      smoothing: Number.NaN,
      taps: Number.NaN,
    });
    expect(Number.isFinite(point.x)).toBe(true);
    expect(Number.isFinite(point.y)).toBe(true);
  });
});
