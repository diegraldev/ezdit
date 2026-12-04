import { describe, expect, it } from 'vitest';
import { fitProject, worldToViewport } from './viewport';

describe('fitProject', () => {
  it('letterboxes a 16:9 frame inside a taller box', () => {
    const viewport = fitProject(1920, 1080, 1000, 700, 0);
    expect(viewport.scale).toBeCloseTo(1000 / 1920, 5);
    expect(viewport.offsetY).toBeCloseTo((700 - 1080 * (1000 / 1920)) / 2, 5);
    expect(viewport.offsetX).toBeCloseTo(0, 5);
  });

  it('respects padding and never returns a zero scale', () => {
    const viewport = fitProject(1920, 1080, 10, 10, 32);
    expect(viewport.scale).toBeGreaterThan(0);
  });

  it('maps world points into preview space', () => {
    expect(worldToViewport({ offsetX: 10, offsetY: 20, scale: 0.5 }, 100, 200)).toEqual({
      x: 60,
      y: 120,
    });
  });
});
