import { describe, expect, it } from 'vitest';
import type { KeyModifiers, TelemetryEvent, TelemetryTrack } from '../telemetry/types';
import {
  isTypingSoundKey,
  planSfx,
  SFX_TYPING_BED_SECONDS,
  sourceIntervalVisible,
  sourceTimeToTimeline,
} from './sfx';

const NO_MODS: KeyModifiers = { ctrl: false, shift: false, alt: false, meta: false };

function track(events: TelemetryEvent[]): TelemetryTrack {
  return {
    version: 1,
    source: 'companion',
    width: 1920,
    height: 1080,
    events: [...events].sort((a, b) => a.t - b.t),
  };
}

function key(
  t: number,
  value: string,
  code: string,
  modifiers?: Partial<KeyModifiers>,
): TelemetryEvent {
  return { kind: 'key', t, key: value, code, modifiers: { ...NO_MODS, ...modifiers }, down: true };
}

function down(t: number, button: 'left' | 'right' | 'middle' = 'left'): TelemetryEvent {
  return { kind: 'down', t, x: 0.5, y: 0.5, button };
}

describe('isTypingSoundKey', () => {
  it('ignores modifiers and dead keys', () => {
    expect(isTypingSoundKey('Shift')).toBe(false);
    expect(isTypingSoundKey('Meta')).toBe(false);
    expect(isTypingSoundKey('Dead')).toBe(false);
    expect(isTypingSoundKey('a')).toBe(true);
    expect(isTypingSoundKey('Enter')).toBe(true);
  });
});

describe('planSfx clicks', () => {
  it('debounces a double-fire inside the minimum gap', () => {
    const plan = planSfx(track([down(1), down(1.02), down(1.5)]));
    expect(plan.clicks.map((hit) => hit.t)).toEqual([1, 1.5]);
  });

  it('keeps the click when the gap is above the threshold', () => {
    const plan = planSfx(track([down(1), down(1.2)]), { clickMinGap: 0.1 });
    expect(plan.clicks).toHaveLength(2);
  });

  it('quieter right and middle clicks', () => {
    const plan = planSfx(track([down(1, 'left'), down(2, 'right'), down(3, 'middle')]));
    expect(plan.clicks[0]?.gain).toBe(1);
    expect(plan.clicks[1]?.gain).toBeCloseTo(0.8, 5);
    expect(plan.clicks[2]?.gain).toBeCloseTo(0.85, 5);
  });

  it('caps runaway click storms', () => {
    const events = Array.from({ length: 20 }, (_, index) => down(index * 0.5));
    const plan = planSfx(track(events), { maxClicks: 5 });
    expect(plan.clicks).toHaveLength(5);
  });
});

describe('planSfx typing', () => {
  const typed = (start: number, count: number, gap = 0.12) =>
    Array.from({ length: count }, (_, index) => {
      const character = String.fromCharCode(97 + (index % 26));
      return key(start + index * gap, character, `Key${character.toUpperCase()}`);
    });

  it('merges consecutive keys into one burst and adds a tail', () => {
    const plan = planSfx(track(typed(2, 5)));
    expect(plan.bursts).toHaveLength(1);
    expect(plan.bursts[0]?.keyCount).toBe(5);
    expect(plan.bursts[0]?.start).toBe(2);
    expect(plan.bursts[0]?.end).toBeCloseTo(2 + 4 * 0.12 + 0.18, 5);
    expect(plan.bursts[0]?.sourceIn).toBeGreaterThanOrEqual(0);
  });

  it('splits when the pause exceeds the merge gap', () => {
    const plan = planSfx(track([...typed(1, 3), ...typed(5, 3)]));
    expect(plan.bursts).toHaveLength(2);
    expect(plan.bursts[1]?.start).toBe(5);
  });

  it('drops lone stray keys', () => {
    expect(planSfx(track([key(1, 'a', 'KeyA')])).bursts).toEqual([]);
    expect(planSfx(track([key(1, 'a', 'KeyA')]), { typingMinKeys: 1 }).bursts).toHaveLength(1);
  });

  it('ignores shortcuts and modifier-only presses', () => {
    const events = [
      key(1, 'Control', 'ControlLeft', { ctrl: true }),
      key(1.1, 'S', 'KeyS', { ctrl: true }),
      key(1.2, 'Shift', 'ShiftLeft', { shift: true }),
      key(1.3, 'a', 'KeyA'),
      key(1.4, 'b', 'KeyB'),
    ];
    const plan = planSfx(track(events));
    expect(plan.bursts).toHaveLength(1);
    expect(plan.bursts[0]?.keyCount).toBe(2);
  });

  it('splits an endless burst at the maximum duration', () => {
    const plan = planSfx(track(typed(0, 60, 0.2)), {
      typingMaxDuration: 1,
      typingMergeGap: 2,
    });
    expect(plan.bursts.length).toBeGreaterThan(1);
  });

  it('varies the bed offset between bursts and clamps it to the bed', () => {
    const plan = planSfx(
      track([...typed(1, 3, 0.1), ...typed(4, 3, 0.1), ...typed(7, 3, 0.1), ...typed(10, 3, 0.1)]),
    );
    const offsets = new Set(plan.bursts.map((burst) => burst.sourceIn.toFixed(3)));
    expect(offsets.size).toBeGreaterThan(1);
    for (const burst of plan.bursts) {
      expect(burst.sourceIn).toBeGreaterThanOrEqual(0);
      expect(burst.sourceIn).toBeLessThan(SFX_TYPING_BED_SECONDS);
    }
  });

  it('ignores invalid timestamps and sorts the output', () => {
    const plan = planSfx(track([down(2), down(1), key(Number.NaN, 'a', 'KeyA')]));
    expect(plan.clicks.map((hit) => hit.t)).toEqual([1, 2]);
  });
});

describe('telemetry → timeline mapping', () => {
  const clip = { start: 5, sourceIn: 2, duration: 10 };

  it('offsets source seconds by the clip window', () => {
    expect(sourceTimeToTimeline(2, clip)).toBe(5);
    expect(sourceTimeToTimeline(5.5, clip)).toBe(8.5);
  });

  it('checks whether a source interval is visible', () => {
    expect(sourceIntervalVisible(2, 0.07, clip)).toBe(true);
    expect(sourceIntervalVisible(0, 0.07, clip)).toBe(false);
    expect(sourceIntervalVisible(20, 0.07, clip)).toBe(false);
  });
});
