import { describe, expect, it } from 'vitest';
import type { KeyModifiers, TelemetryEvent, TelemetryTrack } from '../telemetry/types';
import { buildKeystrokeChips, describeModifiers, normalizeChip } from './keystrokes';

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
  return {
    kind: 'key',
    t,
    key: value,
    code,
    modifiers: { ...NO_MODS, ...modifiers },
    down: true,
  };
}

describe('buildKeystrokeChips', () => {
  it('formats a shortcut with modifier names', () => {
    const chips = buildKeystrokeChips(track([key(1, 'P', 'KeyP', { ctrl: true, shift: true })]));
    expect(chips).toHaveLength(1);
    expect(chips[0]?.kind).toBe('shortcut');
    expect(chips[0]?.text).toBe('Ctrl+Shift+P');
    expect(chips[0]?.start).toBe(1);
    expect(chips[0]?.end).toBeCloseTo(2.4, 5);
  });

  it('uses glyphs when requested', () => {
    const chips = buildKeystrokeChips(track([key(1, 'P', 'KeyP', { ctrl: true, shift: true })]), {
      modifierGlyphs: true,
    });
    expect(chips[0]?.text).toBe('⌃⇧P');
  });

  it('merges fast typing into one word chip', () => {
    const events = ['h', 'i', ' ', 'y', 'o', 'u'].map((character, index) =>
      key(
        2 + index * 0.15,
        character,
        character === ' ' ? 'Space' : `Key${character.toUpperCase()}`,
      ),
    );
    const chips = buildKeystrokeChips(track(events));
    expect(chips).toHaveLength(1);
    expect(chips[0]?.kind).toBe('typing');
    expect(chips[0]?.text).toBe('hi you');
    expect(chips[0]?.keyCount).toBe(6);
    expect(chips[0]?.end).toBeCloseTo(2.75 + 0.3, 5);
  });

  it('can hide plain typing', () => {
    const chips = buildKeystrokeChips(track([key(2, 'a', 'KeyA')]), { hideTyping: true });
    expect(chips).toEqual([]);
  });

  it('ignores modifier-only presses', () => {
    const chips = buildKeystrokeChips(
      track([
        key(1, 'Control', 'ControlLeft', { ctrl: true }),
        key(1.2, 'Shift', 'ShiftLeft', { shift: true }),
      ]),
    );
    expect(chips).toEqual([]);
  });

  it('gives named keys their own chip', () => {
    const chips = buildKeystrokeChips(track([key(3, 'Enter', 'Enter')]));
    expect(chips).toHaveLength(1);
    expect(chips[0]?.kind).toBe('key');
    expect(chips[0]?.text).toBe('Enter');
  });

  it('ignores key-repeat storms', () => {
    const chips = buildKeystrokeChips(track([key(1, 'a', 'KeyA'), key(1.01, 'a', 'KeyA')]));
    expect(chips).toHaveLength(1);
    expect(chips[0]?.keyCount).toBe(1);
  });

  it('caps chips, keeping shortcuts first', () => {
    const events: TelemetryEvent[] = [0, 2, 4, 6, 8].map((t) => key(t, 'a', 'KeyA'));
    events.push(key(10, 'S', 'KeyS', { meta: true }));
    events.push(key(11, 'C', 'KeyC', { ctrl: true }));
    events.push(key(12, 'V', 'KeyV', { ctrl: true }));
    const chips = buildKeystrokeChips(track(events), { maxChips: 3 });
    expect(chips).toHaveLength(3);
    expect(chips.every((chip) => chip.kind === 'shortcut')).toBe(true);
  });

  it('describes modifiers and normalizes manual edits', () => {
    expect(describeModifiers({ ...NO_MODS, ctrl: true, alt: true })).toBe('Ctrl+Alt');
    const chip = {
      id: 'key-0',
      start: -2,
      end: 10,
      text: 'a',
      kind: 'typing' as const,
      keys: ['a'],
      modifiers: NO_MODS,
      keyCount: 1,
    };
    const normalized = normalizeChip(chip, 4);
    expect(normalized.start).toBe(0);
    expect(normalized.end).toBe(4);
  });
});
