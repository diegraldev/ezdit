import { describe, expect, it } from 'vitest';
import { nextRenderScale, RENDER_SCALES } from './quality';

describe('adaptive preview resolution', () => {
  it('holds full resolution at a comfortable frame time', () => {
    expect(nextRenderScale(1, 5)).toBe(1);
    expect(nextRenderScale(0.85, 5)).toBe(0.85);
    expect(nextRenderScale(1, 6)).toBe(1);
  });

  it('steps down when frames are slow', () => {
    expect(nextRenderScale(1, 24)).toBe(0.85);
    expect(nextRenderScale(0.85, 24)).toBe(0.7);
    expect(nextRenderScale(0.55, 40)).toBe(0.55);
  });

  it('steps back up when there is headroom', () => {
    expect(nextRenderScale(0.7, 3)).toBe(0.85);
    expect(nextRenderScale(0.85, 2)).toBe(1);
    expect(nextRenderScale(1, 2)).toBe(1);
  });

  it('snaps an arbitrary starting scale to the nearest step', () => {
    expect(nextRenderScale(0.9, 5)).toBe(0.85);
    expect(nextRenderScale(0.6, 5)).toBe(0.55);
    expect(nextRenderScale(0.6, 30)).toBe(0.55);
  });

  it('keeps the steps ordered and inside (0, 1]', () => {
    for (let index = 0; index < RENDER_SCALES.length; index += 1) {
      const scale = RENDER_SCALES[index];
      expect(scale).toBeGreaterThan(0);
      expect(scale).toBeLessThanOrEqual(1);
      if (index > 0) expect(scale).toBeLessThan(RENDER_SCALES[index - 1] ?? 1);
    }
  });

  it('ignores non-finite frame times', () => {
    expect(nextRenderScale(0.7, Number.NaN)).toBe(1);
  });
});
