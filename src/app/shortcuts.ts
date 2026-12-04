export type ShortcutPlatform = 'mac' | 'other';

export interface ShortcutItem {
  keys: string[];
  label: string;
}

export interface ShortcutGroup {
  title: string;
  items: ShortcutItem[];
}

/**
 * Canonical shortcut map. `Mod` renders as ⌘ on macOS and Ctrl elsewhere;
 * `Shift` and `Alt` get the Apple glyphs on macOS.
 */
export const SHORTCUT_GROUPS: ShortcutGroup[] = [
  {
    title: 'Playback',
    items: [
      { keys: ['Space'], label: 'Play / pause' },
      { keys: ['J'], label: 'Step back one second' },
      { keys: ['K'], label: 'Pause' },
      { keys: ['L'], label: 'Play forward' },
      { keys: ['←', '→'], label: 'Step one frame' },
      { keys: ['Shift', '←', '→'], label: 'Step one second' },
      { keys: ['Home', 'End'], label: 'Jump to start / end' },
    ],
  },
  {
    title: 'Editing',
    items: [
      { keys: ['S'], label: 'Split clip at playhead' },
      { keys: ['Del'], label: 'Delete selected clip' },
      { keys: ['M'], label: 'Mute / unmute clip' },
      { keys: ['Esc'], label: 'Deselect' },
      { keys: ['Mod', 'Z'], label: 'Undo' },
      { keys: ['Mod', 'Shift', 'Z'], label: 'Redo' },
    ],
  },
  {
    title: 'Project',
    items: [
      { keys: ['I'], label: 'Import media' },
      { keys: ['Mod', 'E'], label: 'Export MP4' },
      { keys: ['?'], label: 'Show this cheatsheet' },
      { keys: ['Enter'], label: 'Commit a numeric field' },
      { keys: ['Shift'], label: 'Scrub values ×10' },
      { keys: ['Alt'], label: 'Scrub values ÷10' },
    ],
  },
];

export function detectPlatform(): ShortcutPlatform {
  if (typeof navigator === 'undefined') return 'other';
  const source = `${navigator.platform} ${navigator.userAgent}`;
  return /mac|iphone|ipad|ipod/i.test(source) ? 'mac' : 'other';
}

/** Turn a token array into display caps for the cheatsheet and tooltips. */
export function formatShortcut(keys: string[], platform: ShortcutPlatform): string[] {
  const map: Record<string, string> =
    platform === 'mac'
      ? { Mod: '⌘', Shift: '⇧', Alt: '⌥', Del: '⌫', Enter: '↵' }
      : { Mod: 'Ctrl', Shift: 'Shift', Alt: 'Alt', Del: 'Del', Enter: 'Enter' };
  return keys.map((key) => map[key] ?? key);
}

export function shortcutLabel(keys: string[], platform: ShortcutPlatform): string {
  return formatShortcut(keys, platform).join(platform === 'mac' ? '' : '+');
}
