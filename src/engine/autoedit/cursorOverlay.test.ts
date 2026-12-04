import { describe, expect, it } from 'vitest';
import type { TelemetryEvent, TelemetryTrack } from '../telemetry/types';
import { CursorOverlay, createCursorOverlay } from './cursorOverlay';
import { DEFAULT_CURSOR_STYLE } from './types';

function track(events: TelemetryEvent[]): TelemetryTrack {
  return {
    version: 1,
    source: 'tab',
    width: 1920,
    height: 1080,
    events: [...events].sort((a, b) => a.t - b.t),
  };
}

function move(t: number, x: number, y = 0.5): TelemetryEvent {
  return { kind: 'move', t, x, y };
}

function click(t: number, x: number, y = 0.5): TelemetryEvent[] {
  return [
    { kind: 'down', t, x, y, button: 'left' },
    { kind: 'up', t: t + 0.08, x, y, button: 'left' },
  ];
}

function sweep(fromX: number, toX: number, from: number, to: number): TelemetryEvent[] {
  const events: TelemetryEvent[] = [];
  for (let index = 0; index <= 120; index += 1) {
    const progress = index / 120;
    events.push(move(from + (to - from) * progress, fromX + (toX - fromX) * progress));
  }
  return events;
}

describe('CursorOverlay', () => {
  it('defaults to the precise theme and the sampled shape', () => {
    const overlay = createCursorOverlay(
      track([move(0, 0.4), { kind: 'cursor', t: 0.2, shape: 'text' }, move(0.3, 0.42)]),
    );
    const frame = overlay.sample(0.25);
    expect(frame.style).toBe(DEFAULT_CURSOR_STYLE);
    expect(frame.shape).toBe('text');
    expect(frame.visible).toBe(true);
    expect(frame.opacity).toBe(1);
    expect(frame.size).toBeGreaterThan(0);
  });

  it('honours a custom style, size multiplier and ripple amount', () => {
    const overlay = new CursorOverlay(track([...click(1, 0.3, 0.4)]), {
      clipId: 'clip-screen',
      style: 'outline',
      size: 2,
      ripple: 0,
    });
    const frame = overlay.sample(1.1);
    expect(frame.clipId).toBe('clip-screen');
    expect(frame.style).toBe('outline');
    expect(frame.rippleActive).toBe(false);
    expect(frame.rippleOpacity).toBe(0);
  });

  it('turns a click into an expanding ripple at the press point', () => {
    const overlay = new CursorOverlay(track([...click(1, 0.3, 0.7)]));
    const start = overlay.sample(1);
    expect(start.rippleActive).toBe(true);
    expect(start.rippleX).toBeCloseTo(0.3, 5);
    expect(start.rippleY).toBeCloseTo(0.7, 5);
    expect(start.rippleProgress).toBeCloseTo(0, 5);
    expect(start.rippleOpacity).toBeGreaterThan(0);

    const middle = overlay.sample(1.175);
    expect(middle.rippleProgress).toBeCloseTo(0.5, 5);
    expect(middle.rippleOpacity).toBeLessThan(start.rippleOpacity);
    expect(middle.size).toBeLessThan(start.size + 1e-6);

    const done = overlay.sample(1.4);
    expect(done.rippleActive).toBe(false);
  });

  it('hides the cursor after the idle window', () => {
    const events: TelemetryEvent[] = [];
    for (let index = 0; index <= 12; index += 1) events.push(move(index / 60, 0.4));
    const overlay = new CursorOverlay(track(events), { idleHide: 1.5 });
    expect(overlay.sample(0.2).visible).toBe(true);
    const hidden = overlay.sample(2.2);
    expect(hidden.visible).toBe(false);
    expect(hidden.opacity).toBe(0);
  });

  it('adds velocity-gated directional blur', () => {
    const fast = new CursorOverlay(track(sweep(0.1, 0.9, 0, 0.3)));
    const fastFrame = fast.sample(0.25);
    expect(fastFrame.blurActive).toBe(true);
    expect(fastFrame.blurStrength).toBeGreaterThan(0);
    expect(Math.abs(fastFrame.blurAngle)).toBeLessThan(0.2);

    const slow = new CursorOverlay(track(sweep(0.5, 0.501, 0, 1)));
    expect(slow.sample(0.8).blurActive).toBe(false);
  });

  it('reuses the output object in per-frame loops', () => {
    const overlay = new CursorOverlay(track([...click(1, 0.5)]));
    const out = overlay.sample(1);
    expect(overlay.sample(2, out)).toBe(out);
    expect(out.rippleActive).toBe(false);
  });

  it('is deterministic', () => {
    const source = track([...sweep(0.2, 0.8, 0, 1), ...click(1.1, 0.8)]);
    const first = new CursorOverlay(source).sample(1.15);
    const second = new CursorOverlay(source).sample(1.15);
    expect(first).toEqual(second);
  });
});
