import { describe, expect, it } from 'vitest';

import { normalizePoint, resolveMonitor } from './screenMap';

describe('normalizePoint', () => {
  it('maps monitor pixels to 0..1', () => {
    const monitor = { x: 100, y: 50, width: 1000, height: 500 };
    expect(normalizePoint(100, 50, monitor)).toEqual({ x: 0, y: 0 });
    expect(normalizePoint(600, 300, monitor)).toEqual({ x: 0.5, y: 0.5 });
    expect(normalizePoint(1100, 550, monitor)).toEqual({ x: 1, y: 1 });
  });

  it('rejects points on another monitor', () => {
    const monitor = { x: 1920, y: 0, width: 1920, height: 1080 };
    expect(normalizePoint(100, 100, monitor)).toBeNull();
    expect(normalizePoint(4000, 100, monitor)).toBeNull();
    expect(normalizePoint(Number.NaN, 100, monitor)).toBeNull();
    expect(normalizePoint(100, 100, { x: 0, y: 0, width: 0, height: 100 })).toBeNull();
  });
});

describe('resolveMonitor', () => {
  const displays = [
    { x: 0, y: 0, width: 1920, height: 1080, scale: 1 },
    { x: 1920, y: 0, width: 1280, height: 800, scale: 1 },
  ];

  it('picks the display matching the captured surface', () => {
    expect(resolveMonitor(displays, { width: 1280, height: 800 })).toEqual({
      x: 1920,
      y: 0,
      width: 1280,
      height: 800,
    });
    expect(resolveMonitor(displays, { width: 1920, height: 1080 })).toEqual({
      x: 0,
      y: 0,
      width: 1920,
      height: 1080,
    });
  });

  it('accounts for Retina scale when matching', () => {
    const retina = [{ x: 0, y: 0, width: 1440, height: 900, scale: 2 }];
    expect(resolveMonitor(retina, { width: 2880, height: 1800 })).toEqual({
      x: 0,
      y: 0,
      width: 1440,
      height: 900,
    });
  });

  it('falls back sensibly', () => {
    expect(resolveMonitor([], { width: 800, height: 600 })).toEqual({
      x: 0,
      y: 0,
      width: 800,
      height: 600,
    });
    expect(resolveMonitor([], null)).toBeNull();
    expect(resolveMonitor(displays.slice(1), null)).toEqual({
      x: 1920,
      y: 0,
      width: 1280,
      height: 800,
    });
  });
});
