import { describe, expect, it } from 'vitest';
import {
  fitProject,
  fitViewport,
  largestRect,
  worldToViewport,
  writeFitViewport,
} from './viewport';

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
});

describe('fitViewport', () => {
  it('fits the composition at project resolution', () => {
    const viewport = fitViewport({
      canvas: { width: 1920, height: 1080 },
      box: { width: 1000, height: 700 },
      padding: 0,
    });
    expect(viewport.scale).toBeCloseTo(1000 / 1920, 5);
    expect(viewport.offsetX).toBeCloseTo(0, 5);
    // The full canvas is visible: its right edge lands on the box edge.
    expect(1920 * viewport.scale + viewport.offsetX).toBeCloseTo(1000, 5);
  });

  it('keeps a main clip that overflows the canvas visible and centred', () => {
    const viewport = fitViewport({
      canvas: { width: 1920, height: 1080 },
      box: { width: 1000, height: 700 },
      padding: 0,
      content: { x: -480, y: 0, width: 2880, height: 1080 },
    });
    // The union of canvas and clip is 2880 × 1080, width-limited.
    expect(viewport.scale).toBeCloseTo(1000 / 2880, 5);
    // Union centre maps to the box centre, so neither side is cut off.
    expect(worldToViewport(viewport, 960, 540)).toEqual({ x: 500, y: 350 });
    expect(worldToViewport(viewport, -480, 0).x).toBeCloseTo(0, 5);
    expect(worldToViewport(viewport, 2400, 0).x).toBeCloseTo(1000, 5);
  });

  it('ignores main-clip bounds that already sit inside the canvas', () => {
    const plain = fitViewport({
      canvas: { width: 1920, height: 1080 },
      box: { width: 1000, height: 700 },
      padding: 12,
    });
    const withContent = fitViewport({
      canvas: { width: 1920, height: 1080 },
      box: { width: 1000, height: 700 },
      padding: 12,
      content: { x: 200, y: 100, width: 800, height: 600 },
    });
    expect(withContent).toEqual(plain);
  });

  it('applies padding and survives non-finite input', () => {
    const viewport = fitViewport({
      canvas: { width: Number.NaN, height: 0 },
      box: { width: 0, height: 0 },
      padding: Number.NaN,
    });
    expect(Number.isFinite(viewport.scale)).toBe(true);
    expect(viewport.scale).toBeGreaterThan(0);
    expect(Number.isFinite(viewport.offsetX)).toBe(true);
    expect(Number.isFinite(viewport.offsetY)).toBe(true);
  });

  it('writes into a reused object without allocating a new viewport', () => {
    const out = { offsetX: 0, offsetY: 0, scale: 1 };
    const result = writeFitViewport(out, 1920, 1080, 800, 600, 24, {
      x: -100,
      y: -100,
      width: 2120,
      height: 1280,
    });
    expect(result).toBe(out);
    expect(out.scale).toBeGreaterThan(0);
  });
});

describe('largestRect', () => {
  it('returns the largest finite box by area', () => {
    expect(
      largestRect([
        { x: 0, y: 0, width: 100, height: 100 },
        { x: 10, y: 10, width: 400, height: 200 },
        { x: 20, y: 20, width: 300, height: 250 },
      ]),
    ).toEqual({ x: 10, y: 10, width: 400, height: 200 });
  });

  it('ignores invalid boxes and returns null for an empty list', () => {
    expect(largestRect([])).toBeNull();
    expect(
      largestRect([
        { x: Number.NaN, y: 0, width: 1000, height: 1000 },
        { x: 0, y: 0, width: 5, height: 5 },
      ]),
    ).toEqual({ x: 0, y: 0, width: 5, height: 5 });
    expect(largestRect([{ x: 0, y: 0, width: 0, height: 0 }])).toBeNull();
  });
});

describe('viewport mapping', () => {
  it('maps world points into preview space', () => {
    expect(worldToViewport({ offsetX: 10, offsetY: 20, scale: 0.5 }, 100, 200)).toEqual({
      x: 60,
      y: 120,
    });
  });
});
