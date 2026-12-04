/**
 * Keystroke overlays: turn raw key events into clean, editable chips.
 *
 * Shortcuts keep their modifier names (`Ctrl+Shift+P`), fast printable keystrokes merge into
 * words, named keys get their own chip, and modifier-only presses are never rendered.
 */

import type { KeyModifiers, TelemetryTrack } from '../telemetry/types';
import { clamp } from './motion';
import type { KeystrokeChip } from './types';

export interface KeystrokeOptions {
  /** Consecutive printable keys closer than this merge into one chip, seconds. */
  mergeGap?: number;
  /** Keep a typing chip visible this long after its last key, seconds. */
  typingHold?: number;
  /** Shortcut display time, seconds. */
  shortcutHold?: number;
  /** Named-key display time, seconds. */
  keyHold?: number;
  /** Drop plain typing chips entirely (privacy / cleaner demo). */
  hideTyping?: boolean;
  /** Hard cap on returned chips. Shortcuts win, then named keys, then typing. */
  maxChips?: number;
  /** Longest merged typing text before a new chip starts. */
  maxTypingLength?: number;
  /** Label modifier keys as glyphs instead of words. */
  modifierGlyphs?: boolean;
}

interface TypingDraft {
  start: number;
  last: number;
  chars: string[];
  modifiers: KeyModifiers;
}

const MODIFIER_KEYS = new Set([
  'Control',
  'Shift',
  'Alt',
  'Meta',
  'AltGraph',
  'CapsLock',
  'Fn',
  'FnLock',
  'Hyper',
  'Super',
  'OS',
]);

const NAMED_KEYS: Record<string, string> = {
  Enter: 'Enter',
  Escape: 'Esc',
  Backspace: 'Backspace',
  Delete: 'Delete',
  Tab: 'Tab',
  ArrowUp: '↑',
  ArrowDown: '↓',
  ArrowLeft: '←',
  ArrowRight: '→',
  Home: 'Home',
  End: 'End',
  PageUp: 'PageUp',
  PageDown: 'PageDown',
  Insert: 'Insert',
  ContextMenu: 'Menu',
  PrintScreen: 'Print',
  ScrollLock: 'Scroll',
  Pause: 'Pause',
  CapsLock: 'Caps',
  NumLock: 'Num',
};

const NO_MODIFIERS: KeyModifiers = { ctrl: false, shift: false, alt: false, meta: false };

function copyModifiers(modifiers: KeyModifiers): KeyModifiers {
  return {
    ctrl: modifiers.ctrl,
    shift: modifiers.shift,
    alt: modifiers.alt,
    meta: modifiers.meta,
  };
}

function isModifierKey(key: string): boolean {
  return MODIFIER_KEYS.has(key);
}

function isPrintable(key: string): boolean {
  return key.length === 1 && key !== '\u0000';
}

function keyLabel(key: string, code: string, upper: boolean): string {
  if (key === ' ') return 'Space';
  const named = NAMED_KEYS[key];
  if (named) return named;
  if (key.length === 1) return upper ? key.toUpperCase() : key;
  // Fallback for media keys / IME descriptions: prefer the physical code.
  const fromCode = /^Key([A-Z])$/.exec(code)?.[1] ?? /^Digit([0-9])$/.exec(code)?.[1];
  if (fromCode) return upper ? fromCode.toUpperCase() : fromCode;
  return key.length <= 8 ? key : key.slice(0, 8);
}

function modifierLabels(modifiers: KeyModifiers, glyphs: boolean): string[] {
  const labels: string[] = [];
  if (modifiers.ctrl) labels.push(glyphs ? '⌃' : 'Ctrl');
  if (modifiers.shift) labels.push(glyphs ? '⇧' : 'Shift');
  if (modifiers.alt) labels.push(glyphs ? '⌥' : 'Alt');
  if (modifiers.meta) labels.push(glyphs ? '⌘' : 'Cmd');
  return labels;
}

function shortcutText(
  event: Extract<TelemetryTrack['events'][number], { kind: 'key' }>,
  glyphs: boolean,
): string {
  const labels = modifierLabels(event.modifiers, glyphs);
  labels.push(keyLabel(event.key, event.code, true));
  return labels.join(glyphs ? '' : '+');
}

function flushTyping(
  draft: TypingDraft | null,
  chips: KeystrokeChip[],
  options: Required<Pick<KeystrokeOptions, 'typingHold' | 'hideTyping' | 'maxTypingLength'>>,
): null {
  if (!draft) return null;
  const text = draft.chars.join('').replace(/\s+/g, ' ').trim();
  if (!text || options.hideTyping) return null;
  const start = draft.start;
  const end = Math.max(start + 0.4, draft.last + options.typingHold);
  chips.push({
    id: `key-${chips.length}`,
    start,
    end,
    text:
      text.length > options.maxTypingLength
        ? `${text.slice(0, options.maxTypingLength - 1)}…`
        : text,
    kind: 'typing',
    keys: draft.chars,
    modifiers: draft.modifiers,
    keyCount: draft.chars.length,
  });
  return null;
}

function limitChips(chips: KeystrokeChip[], maxChips: number): KeystrokeChip[] {
  if (chips.length <= maxChips) return chips;
  const rank = (chip: KeystrokeChip): number => {
    if (chip.kind === 'shortcut') return 3;
    if (chip.kind === 'key') return 2;
    return 1;
  };
  return [...chips]
    .sort((a, b) => rank(b) - rank(a) || a.start - b.start)
    .slice(0, maxChips)
    .sort((a, b) => a.start - b.start);
}

/**
 * Build overlay chips from key-down events. Times are source seconds; `end` already includes the
 * display hold, so the renderer only needs to fade at the edges.
 */
export function buildKeystrokeChips(
  track: TelemetryTrack,
  options: KeystrokeOptions = {},
): KeystrokeChip[] {
  const mergeGap = Math.max(0.05, options.mergeGap ?? 0.8);
  const typingHold = Math.max(0.05, options.typingHold ?? 0.3);
  const shortcutHold = Math.max(0.2, options.shortcutHold ?? 1.4);
  const keyHold = Math.max(0.2, options.keyHold ?? 0.9);
  const maxChips = Math.max(1, Math.floor(options.maxChips ?? 12));
  const maxTypingLength = Math.max(4, Math.floor(options.maxTypingLength ?? 32));
  const glyphs = options.modifierGlyphs ?? false;
  const hideTyping = options.hideTyping ?? false;

  const chips: KeystrokeChip[] = [];
  let typing: TypingDraft | null = null;
  let lastKey = '';
  let lastKeyTime = Number.NEGATIVE_INFINITY;

  const flushOptions = { typingHold, hideTyping, maxTypingLength };

  for (const event of track.events) {
    if (event.kind !== 'key' || !event.down) continue;
    if (!Number.isFinite(event.t)) continue;
    // Ignore OS key-repeat storms; a real double press is >50 ms apart.
    if (event.key === lastKey && event.t - lastKeyTime < 0.05) continue;
    lastKey = event.key;
    lastKeyTime = event.t;
    if (isModifierKey(event.key)) continue;

    const modifiers = event.modifiers ?? NO_MODIFIERS;
    const shortcut = modifiers.ctrl || modifiers.meta || modifiers.alt;

    if (shortcut) {
      typing = flushTyping(typing, chips, flushOptions);
      chips.push({
        id: `key-${chips.length}`,
        start: event.t,
        end: event.t + shortcutHold,
        text: shortcutText(event, glyphs),
        kind: 'shortcut',
        keys: [keyLabel(event.key, event.code, true)],
        modifiers: copyModifiers(modifiers),
        keyCount: 1,
      });
      continue;
    }

    if (isPrintable(event.key)) {
      if (typing && event.t - typing.last <= mergeGap && typing.chars.length < maxTypingLength) {
        typing.chars.push(event.key);
        typing.last = event.t;
      } else {
        typing = flushTyping(typing, chips, flushOptions);
        typing = {
          start: event.t,
          last: event.t,
          chars: [event.key],
          modifiers: copyModifiers(modifiers),
        };
      }
      continue;
    }

    typing = flushTyping(typing, chips, flushOptions);
    const label = keyLabel(event.key, event.code, true);
    chips.push({
      id: `key-${chips.length}`,
      start: event.t,
      end: event.t + keyHold,
      text: label,
      kind: 'key',
      keys: [label],
      modifiers: copyModifiers(modifiers),
      keyCount: 1,
    });
  }

  flushTyping(typing, chips, flushOptions);
  chips.sort((a, b) => a.start - b.start);
  return limitChips(chips, maxChips);
}

/** Human-readable modifier summary, shared by the inspector. */
export function describeModifiers(modifiers: KeyModifiers, glyphs = false): string {
  const labels = modifierLabels(modifiers, glyphs);
  return labels.length > 0 ? labels.join(glyphs ? '' : '+') : 'None';
}

/** Clamp a chip after a manual timeline edit, keeping it valid and non-negative. */
export function normalizeChip(chip: KeystrokeChip, duration: number): KeystrokeChip {
  const start = clamp(chip.start, 0, Math.max(0, duration));
  const end = clamp(Math.max(chip.end, start + 0.1), start, Math.max(start + 0.1, duration));
  return { ...chip, start, end };
}
