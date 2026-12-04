import { describe, expect, it } from 'vitest';
import {
  buildTelemetryTrack,
  clamp01,
  cursorShape,
  modifierState,
  mouseButton,
  normalizePoint,
  TelemetryBuffer,
} from './telemetry';

describe('TelemetryBuffer', () => {
  it('drops moves that are too close together', () => {
    const buffer = new TelemetryBuffer({ minMoveIntervalSeconds: 1 / 60, minMoveDistance: 0.01 });
    expect(buffer.push({ kind: 'move', t: 0, x: 0.1, y: 0.1 })).toBe(true);
    expect(buffer.push({ kind: 'move', t: 0.004, x: 0.101, y: 0.1 })).toBe(false);
    expect(buffer.push({ kind: 'move', t: 0.03, x: 0.101, y: 0.1 })).toBe(true);
  });

  it('keeps fast moves that travelled far', () => {
    const buffer = new TelemetryBuffer({ minMoveIntervalSeconds: 1 / 60, minMoveDistance: 0.01 });
    buffer.push({ kind: 'move', t: 0, x: 0.1, y: 0.1 });
    expect(buffer.push({ kind: 'move', t: 0.004, x: 0.5, y: 0.5 })).toBe(true);
  });

  it('never throttles clicks or keys', () => {
    const buffer = new TelemetryBuffer({ minMoveIntervalSeconds: 1, minMoveDistance: 1 });
    const at = { t: 0.5, x: 0.2, y: 0.3 };
    expect(buffer.push({ kind: 'down', ...at, button: 'left' })).toBe(true);
    expect(buffer.push({ kind: 'up', ...at, button: 'left' })).toBe(true);
    expect(
      buffer.push({
        kind: 'key',
        t: 0.5,
        key: 'a',
        code: 'KeyA',
        modifiers: { ctrl: false, shift: false, alt: false, meta: false },
        down: true,
      }),
    ).toBe(true);
    expect(buffer.flush()).toHaveLength(3);
    expect(buffer.size).toBe(0);
  });
});

describe('telemetry helpers', () => {
  it('normalizes and clamps client coordinates', () => {
    expect(normalizePoint(0, 0, 1_000, 500)).toEqual({ x: 0, y: 0 });
    expect(normalizePoint(500, 250, 1_000, 500)).toEqual({ x: 0.5, y: 0.5 });
    expect(normalizePoint(2_000, -40, 1_000, 500)).toEqual({ x: 1, y: 0 });
    expect(normalizePoint(10, 10, 0, 0)).toEqual({ x: 0, y: 0 });
    expect(clamp01(Number.NaN)).toBe(0);
  });

  it('maps pointer buttons', () => {
    expect(mouseButton(0)).toBe('left');
    expect(mouseButton(1)).toBe('middle');
    expect(mouseButton(2)).toBe('right');
    expect(mouseButton(5)).toBe('left');
  });

  it('maps modifiers and cursor shapes', () => {
    expect(modifierState({ ctrlKey: true, shiftKey: false, altKey: true, metaKey: false })).toEqual(
      { ctrl: true, shift: false, alt: true, meta: false },
    );
    expect(cursorShape('pointer')).toBe('pointer');
    expect(cursorShape('text')).toBe('text');
    expect(cursorShape('grab')).toBe('grab');
    expect(cursorShape('grabbing')).toBe('grabbing');
    expect(cursorShape('col-resize')).toBe('other');
    expect(cursorShape('default')).toBe('arrow');
  });

  it('sorts events and only includes hudRects when present', () => {
    const track = buildTelemetryTrack({
      source: 'tab',
      width: 1920,
      height: 1080,
      events: [
        {
          kind: 'key',
          t: 2,
          key: 'b',
          code: 'KeyB',
          modifiers: {
            ctrl: false,
            shift: false,
            alt: false,
            meta: false,
          },
          down: true,
        },
        { kind: 'move', t: 1, x: 0.2, y: 0.4 },
      ],
    });
    expect(track.version).toBe(1);
    expect(track.events.map((event) => event.t)).toEqual([1, 2]);
    expect(track.hudRects).toBeUndefined();

    const withHud = buildTelemetryTrack({
      source: 'companion',
      width: 3840,
      height: 2160,
      events: [],
      hudRects: [{ t: 1, x: 0.5, y: 0.5, w: 0.1, h: 0.2 }],
    });
    expect(withHud.hudRects).toHaveLength(1);
  });
});
