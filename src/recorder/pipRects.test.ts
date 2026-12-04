import { describe, expect, it } from 'vitest';
import { type HudRect, HudRectTracker, normalizeHudRects, pipRectsFromSamples } from './pipRects';

function rect(overrides: Partial<HudRect> = {}): HudRect {
  return { t: 0, x: 100, y: 100, w: 340, h: 120, space: 'screen', collapsed: false, ...overrides };
}

describe('HudRectTracker', () => {
  it('records the first sample and ignores sub-pixel jitter', () => {
    const tracker = new HudRectTracker({ heartbeatSeconds: 5 });
    expect(tracker.sample(rect({ t: 0 }))).toBe(true);
    expect(tracker.sample(rect({ t: 0.2, x: 101 }))).toBe(false);
    expect(tracker.samples).toHaveLength(1);
  });

  it('records real movement, size and collapse changes', () => {
    const tracker = new HudRectTracker({ heartbeatSeconds: 5 });
    tracker.sample(rect({ t: 0 }));
    expect(tracker.sample(rect({ t: 0.3, x: 200 }))).toBe(true);
    expect(tracker.sample(rect({ t: 0.4, x: 200, w: 240 }))).toBe(true);
    expect(tracker.sample(rect({ t: 0.5, x: 200, w: 240, collapsed: true }))).toBe(true);
    expect(tracker.samples).toHaveLength(4);
  });

  it('keeps a heartbeat while the panel stays put', () => {
    const tracker = new HudRectTracker({ heartbeatSeconds: 1 });
    tracker.sample(rect({ t: 0 }));
    expect(tracker.sample(rect({ t: 0.5 }))).toBe(false);
    expect(tracker.sample(rect({ t: 1.1 }))).toBe(true);
    expect(tracker.sample(rect({ t: 2.2 }))).toBe(true);
  });
});

describe('normalizeHudRects', () => {
  it('maps screen pixels into normalized surface coordinates', () => {
    const mapping = { originX: 0, originY: 0, width: 1_920, height: 1_080 };
    const [normalized] = normalizeHudRects([rect({ t: 2 })], mapping);
    expect(normalized).toEqual({
      t: 2,
      x: 100 / 1_920,
      y: 100 / 1_080,
      w: 340 / 1_920,
      h: 120 / 1_080,
    });
  });

  it('respects a monitor origin offset', () => {
    const mapping = { originX: -1_920, originY: 0, width: 1_920, height: 1_080 };
    const [normalized] = normalizeHudRects([rect({ x: -1_820, y: 40, w: 320, h: 100 })], mapping);
    expect(normalized?.x).toBeCloseTo(100 / 1_920, 6);
    expect(normalized?.y).toBeCloseTo(40 / 1_080, 6);
  });
});

describe('pipRectsFromSamples', () => {
  it('returns only screen-space samples in the public shape', () => {
    const samples = pipRectsFromSamples([
      rect({ t: 1, x: 20, y: 30 }),
      rect({ t: 2, space: 'viewport' }),
    ]);
    expect(samples).toEqual([
      { t: 1, screenX: 20, screenY: 30, width: 340, height: 120, collapsed: false },
    ]);
  });
});
