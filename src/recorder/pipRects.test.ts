import { describe, expect, it } from 'vitest';
import {
  HUD_DOT_HEIGHT,
  HUD_DOT_WIDTH,
  HUD_HEIGHT,
  HUD_MAX_WIDTH,
  HUD_WIDTH,
  type HudRect,
  HudRectTracker,
  hudPosition,
  isCompactHudSize,
  isPlausibleHudRect,
  isTiledHudSize,
  normalizeHudRects,
  pipRectsFromSamples,
  type ScreenGeometry,
} from './pipRects';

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

describe('HUD window geometry', () => {
  const screen: ScreenGeometry = { x: 0, y: 0, width: 1_920, height: 1_080 };

  it('keeps the requested HUD inside the 280–320 px band', () => {
    expect(HUD_WIDTH).toBeGreaterThanOrEqual(280);
    expect(HUD_WIDTH).toBeLessThanOrEqual(320);
    expect(isCompactHudSize({ width: HUD_WIDTH, height: HUD_HEIGHT })).toBe(true);
    expect(isCompactHudSize({ width: 200, height: 40 })).toBe(false);
    expect(isCompactHudSize({ width: 400, height: 40 })).toBe(false);
  });

  it('treats the 64 px dot as compact but a tiled window as not', () => {
    expect(isCompactHudSize({ width: HUD_DOT_WIDTH, height: HUD_DOT_HEIGHT })).toBe(true);
    expect(isTiledHudSize({ width: HUD_DOT_WIDTH, height: HUD_DOT_HEIGHT })).toBe(false);
    expect(isTiledHudSize({ width: HUD_MAX_WIDTH + 41, height: 60 })).toBe(true);
    expect(isTiledHudSize({ width: 1_200, height: 800 })).toBe(true);
  });

  it('places the HUD at the bottom-right with a margin', () => {
    expect(hudPosition({ width: HUD_WIDTH, height: HUD_HEIGHT }, screen, 24)).toEqual({
      x: 1_920 - HUD_WIDTH - 24,
      y: 1_080 - HUD_HEIGHT - 24,
    });
    expect(
      hudPosition(
        { width: HUD_WIDTH, height: HUD_HEIGHT },
        { x: -1_920, y: 0, width: 1_920, height: 1_080 },
      ),
    ).toEqual({ x: -HUD_WIDTH - 24, y: 1_080 - HUD_HEIGHT - 24 });
  });

  it('rejects a full-screen fake HUD rect but keeps a real one', () => {
    expect(isPlausibleHudRect({ width: 300, height: 44 }, screen)).toBe(true);
    expect(isPlausibleHudRect({ width: 1_920, height: 1_080 }, screen)).toBe(false);
    expect(isPlausibleHudRect({ width: 0, height: 44 }, screen)).toBe(false);
    expect(
      isPlausibleHudRect({ width: 300, height: 44 }, { x: 0, y: 0, width: 0, height: 0 }),
    ).toBe(true);
  });
});
