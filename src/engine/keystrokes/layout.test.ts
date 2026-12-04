import { describe, expect, it } from 'vitest';
import type { KeystrokeChip } from '@/state/schema';
import {
  activeKeystrokes,
  displayKeystrokeText,
  keystrokesOpacityAt,
  layoutKeystrokeChips,
  resolveKeystrokeStyle,
} from './index';

function chip(id: string, start: number, end: number, text: string): KeystrokeChip {
  return {
    id,
    start,
    end,
    text,
    kind: 'shortcut',
    keys: [text],
    modifiers: { ctrl: false, shift: false, alt: false, meta: false },
    keyCount: 1,
  };
}

/** Monospace-ish fake: 10px per character at font size 30, scaled linearly. */
function measure(text: string, fontSize = 30): number {
  return text.length * fontSize * 0.6;
}

describe('displayKeystrokeText', () => {
  it('spaces modifier glyphs away from the key', () => {
    expect(displayKeystrokeText('⌘K')).toBe('⌘ K');
    expect(displayKeystrokeText('⌃⇧P')).toBe('⌃ ⇧ P');
  });

  it('leaves words and named keys untouched', () => {
    expect(displayKeystrokeText('Ctrl+P')).toBe('Ctrl+P');
    expect(displayKeystrokeText('Enter')).toBe('Enter');
    expect(displayKeystrokeText('hello there')).toBe('hello there');
  });
});

describe('resolveKeystrokeStyle', () => {
  it('scales the authored size against the 1080p reference', () => {
    const full = resolveKeystrokeStyle(
      { enabled: true, position: 'bottom-left', size: 30, opacity: 1 },
      1920,
    );
    const half = resolveKeystrokeStyle(
      { enabled: true, position: 'bottom-left', size: 30, opacity: 1 },
      960,
    );
    expect(full.size).toBe(30);
    expect(half.size).toBe(15);
  });

  it('falls back to the bottom-left defaults', () => {
    const style = resolveKeystrokeStyle(undefined);
    expect(style.position).toBe('bottom-left');
    expect(style.size).toBe(30);
    expect(style.opacity).toBeCloseTo(0.92, 5);
  });
});

describe('activeKeystrokes / keystrokesOpacityAt', () => {
  const blocks = [chip('a', 1, 2, 'A'), chip('b', 2, 4, 'B')];

  it('treats the end as exclusive', () => {
    expect(activeKeystrokes(blocks, 1).map((block) => block.id)).toEqual(['a']);
    expect(activeKeystrokes(blocks, 2).map((block) => block.id)).toEqual(['b']);
    expect(activeKeystrokes(blocks, 4)).toEqual([]);
  });

  it('fades at both edges', () => {
    expect(keystrokesOpacityAt(blocks, 1.04)).toBeCloseTo(0.5, 5);
    expect(keystrokesOpacityAt(blocks, 1.5)).toBe(1);
    expect(keystrokesOpacityAt(blocks, 1.96)).toBeCloseTo(0.5, 5);
  });
});

describe('layoutKeystrokeChips', () => {
  const style = resolveKeystrokeStyle(
    { enabled: true, position: 'bottom-left', size: 30, opacity: 1 },
    1920,
  );

  it('stacks bottom-left with the newest chip nearest the edge', () => {
    const chips = layoutKeystrokeChips([chip('a', 1, 10, 'A'), chip('b', 2, 10, 'B')], style, {
      canvasWidth: 1920,
      canvasHeight: 1080,
      measureText: (text) => measure(text),
    });
    expect(chips).toHaveLength(2);
    const [newest, oldest] = chips;
    expect(newest?.block.id).toBe('b');
    expect(oldest?.block.id).toBe('a');
    expect(newest?.x).toBeCloseTo(1920 * 0.06, 5);
    expect(newest?.y).toBeGreaterThan(oldest?.y ?? 0);
  });

  it('keeps only the most recent chips', () => {
    const chips = layoutKeystrokeChips(
      [chip('a', 1, 5, 'A'), chip('b', 2, 5, 'B'), chip('c', 3, 5, 'C')],
      style,
      { canvasWidth: 1920, canvasHeight: 1080, maxChips: 2, measureText: measure },
    );
    expect(chips.map((entry) => entry.block.id).sort()).toEqual(['b', 'c']);
  });

  it('stacks top-right downward and aligns to the right margin', () => {
    const topStyle = resolveKeystrokeStyle(
      { enabled: true, position: 'top-right', size: 30, opacity: 1 },
      1920,
    );
    const chips = layoutKeystrokeChips(
      [chip('a', 1, 5, '⌘K'), chip('b', 2, 5, 'Enter')],
      topStyle,
      { canvasWidth: 1920, canvasHeight: 1080, measureText: measure },
    );
    const [newest, oldest] = chips;
    expect(newest?.block.id).toBe('b');
    expect(newest?.y).toBeLessThan(oldest?.y ?? 0);
    expect((newest?.x ?? 0) + (newest?.width ?? 0)).toBeCloseTo(1920 * (1 - 0.06), 5);
  });

  it('centres and truncates long labels', () => {
    const centre = resolveKeystrokeStyle(
      { enabled: true, position: 'bottom-center', size: 30, opacity: 1 },
      1920,
    );
    const chips = layoutKeystrokeChips([chip('a', 1, 5, 'a'.repeat(200))], centre, {
      canvasWidth: 1920,
      canvasHeight: 1080,
      maxWidthRatio: 0.3,
      measureText: (text) => measure(text),
    });
    const entry = chips[0];
    expect(entry?.text.endsWith('…')).toBe(true);
    expect(entry?.width ?? 0).toBeLessThanOrEqual(1920 * 0.3 + 1e-6);
    expect((entry?.x ?? 0) + (entry?.width ?? 0) / 2).toBeCloseTo(960, 5);
  });
});
