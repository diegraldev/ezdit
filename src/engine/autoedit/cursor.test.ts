import { describe, expect, it } from 'vitest';
import type { TelemetryEvent, TelemetryTrack } from '../telemetry/types';
import {
  buildClickEffects,
  buildCursorPath,
  CURSOR_APPEARANCE,
  cursorAppearance,
  cursorMotionBlur,
  sampleCursor,
} from './cursor';

function track(events: TelemetryEvent[]): TelemetryTrack {
  return {
    version: 1,
    source: 'tab',
    width: 1920,
    height: 1080,
    events: [...events].sort((a, b) => a.t - b.t),
  };
}

function moves(
  fromX: number,
  toX: number,
  from: number,
  to: number,
  step: number,
): TelemetryEvent[] {
  const events: TelemetryEvent[] = [];
  const count = Math.max(2, Math.round((to - from) / step));
  for (let index = 0; index <= count; index += 1) {
    const progress = index / count;
    events.push({
      kind: 'move',
      t: from + (to - from) * progress,
      x: fromX + (toX - fromX) * progress,
      y: 0.5,
    });
  }
  return events;
}

describe('buildCursorPath', () => {
  it('samples a straight move at any time', () => {
    const path = buildCursorPath(track(moves(0.2, 0.8, 0, 1, 1 / 60)));
    const sample = sampleCursor(path, 0.5);
    expect(sample.x).toBeGreaterThan(0.2);
    expect(sample.x).toBeLessThan(0.8);
    expect(sample.y).toBeCloseTo(0.5, 2);
    expect(sample.visible).toBe(true);
    expect(Number.isFinite(sample.speed)).toBe(true);
  });

  it('filters high-frequency jitter without adding a big lag', () => {
    const events: TelemetryEvent[] = [];
    for (let index = 0; index <= 40; index += 1) {
      events.push({
        kind: 'move',
        t: index / 60,
        x: index % 2 === 0 ? 0.45 : 0.55,
        y: 0.5,
      });
    }
    const path = buildCursorPath(track(events));
    const middle = sampleCursor(path, 0.3);
    expect(middle.x).toBeGreaterThan(0.47);
    expect(middle.x).toBeLessThan(0.53);
  });

  it('hides the cursor after the idle window', () => {
    const events: TelemetryEvent[] = [];
    for (let index = 0; index <= 12; index += 1) {
      events.push({ kind: 'move', t: index / 60, x: 0.4, y: 0.5 });
    }
    const path = buildCursorPath(track(events), { idleHide: 1.5 });
    expect(sampleCursor(path, 0.3).visible).toBe(true);
    expect(sampleCursor(path, 2.2).visible).toBe(false);
  });

  it('tracks cursor shapes from cursor events', () => {
    const events: TelemetryEvent[] = [
      { kind: 'move', t: 0, x: 0.4, y: 0.5 },
      { kind: 'cursor', t: 0.5, shape: 'text' },
      { kind: 'move', t: 0.6, x: 0.41, y: 0.5 },
    ];
    const path = buildCursorPath(track(events));
    expect(sampleCursor(path, 0.3).shape).toBe('arrow');
    expect(sampleCursor(path, 0.7).shape).toBe('text');
  });

  it('is deterministic and starts from the first point', () => {
    const source = track(moves(0.1, 0.9, 1, 2, 1 / 120));
    const first = buildCursorPath(source);
    const second = buildCursorPath(source);
    expect(sampleCursor(first, 1)).toEqual(sampleCursor(second, 1));
    expect(sampleCursor(first, 1).x).toBeCloseTo(0.1, 1);
  });

  it('returns a hidden sample for an empty track', () => {
    const sample = sampleCursor(buildCursorPath(track([])), 3);
    expect(sample.visible).toBe(false);
    expect(sample.shape).toBe('arrow');
  });
});

describe('click effects', () => {
  it('creates a ripple and squash for each completed click', () => {
    const effects = buildClickEffects(
      track([
        { kind: 'down', t: 1, x: 0.3, y: 0.4, button: 'left' },
        { kind: 'up', t: 1.1, x: 0.3, y: 0.4, button: 'left' },
      ]),
    );
    expect(effects).toHaveLength(1);
    const effect = effects[0];
    expect(effect?.t).toBe(1);
    expect(effect?.x).toBe(0.3);
    expect(effect?.releaseT).toBeCloseTo(1.1, 5);
    expect(effect?.ringDuration).toBeCloseTo(0.35, 5);
    expect(effect?.squashDuration).toBeCloseTo(0.18, 5);
  });

  it('keeps a press effect when the release is missing', () => {
    const effects = buildClickEffects(
      track([{ kind: 'down', t: 2, x: 0.5, y: 0.5, button: 'right' }]),
    );
    expect(effects).toHaveLength(1);
    expect(effects[0]?.button).toBe('right');
  });
});

describe('cursor appearance and motion blur', () => {
  it('maps shapes to sprite size and hotspot', () => {
    expect(CURSOR_APPEARANCE.arrow.size).toBe(3.6);
    expect(CURSOR_APPEARANCE.pointer.hotspotX).toBeGreaterThan(0);
    const enlarged = cursorAppearance('text', 2);
    expect(enlarged.size).toBeCloseTo(6, 5);
    expect(enlarged.hotspotX).toBe(0.5);
  });

  it('gates blur on speed', () => {
    const fast = buildCursorPath(track(moves(0.1, 0.9, 0, 0.3, 1 / 120)));
    const fastBlur = cursorMotionBlur(fast, 0.25);
    expect(fastBlur.active).toBe(true);
    expect(fastBlur.strength).toBeGreaterThan(0);
    expect(Math.abs(fastBlur.angle)).toBeLessThan(0.2);

    const slow = buildCursorPath(track(moves(0.5, 0.501, 0, 1, 1 / 60)));
    expect(cursorMotionBlur(slow, 0.8).active).toBe(false);
  });
});
