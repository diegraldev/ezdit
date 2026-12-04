import { describe, expect, it } from 'vitest';
import { formatShortcut, SHORTCUT_GROUPS, shortcutLabel } from './shortcuts';

describe('formatShortcut', () => {
  it('uses glyphs on macOS', () => {
    expect(formatShortcut(['Mod', 'Shift', 'Z'], 'mac')).toEqual(['⌘', '⇧', 'Z']);
    expect(shortcutLabel(['Mod', 'Z'], 'mac')).toBe('⌘Z');
  });

  it('spells modifiers elsewhere', () => {
    expect(formatShortcut(['Mod', 'Shift', 'Z'], 'other')).toEqual(['Ctrl', 'Shift', 'Z']);
    expect(shortcutLabel(['Mod', 'Z'], 'other')).toBe('Ctrl+Z');
  });

  it('passes unknown keys through', () => {
    expect(formatShortcut(['Space', '?'], 'other')).toEqual(['Space', '?']);
  });
});

describe('shortcut map', () => {
  it('has no duplicate labels inside a group', () => {
    for (const group of SHORTCUT_GROUPS) {
      const labels = group.items.map((item) => item.label);
      expect(new Set(labels).size).toBe(labels.length);
    }
  });

  it('documents split, undo and the cheatsheet', () => {
    const labels = SHORTCUT_GROUPS.flatMap((group) => group.items.map((item) => item.label));
    expect(labels).toContain('Split clip at playhead');
    expect(labels).toContain('Undo');
    expect(labels).toContain('Show this cheatsheet');
  });
});
