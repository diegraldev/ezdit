/**
 * Recording-time preferences for the Keys features.
 *
 * Both default to on: a new take gets the keystroke overlay and click/typing
 * SFX generated from its telemetry in the same undo entry. The overlay can be
 * switched off per project from the inspector at any time.
 */

import type { KeyValueStorage } from './companion';

export const KEYS_OVERLAY_KEY = 'ezdit.recording.keys';
export const KEYS_SFX_KEY = 'ezdit.recording.sfx';

export interface KeysPreferences {
  /** Generate keystroke overlay blocks when a recording lands. */
  overlay: boolean;
  /** Generate click/typing SFX clips when a recording lands. */
  sfx: boolean;
}

export const DEFAULT_KEYS_PREFERENCES: KeysPreferences = { overlay: true, sfx: true };

function defaultStorage(): KeyValueStorage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}

function readFlag(storage: KeyValueStorage | null, key: string, fallback: boolean): boolean {
  if (!storage) return fallback;
  try {
    const value = storage.getItem(key);
    return value === null ? fallback : value === 'true';
  } catch {
    return fallback;
  }
}

export function loadKeysPreferences(
  storage: KeyValueStorage | null = defaultStorage(),
): KeysPreferences {
  return {
    overlay: readFlag(storage, KEYS_OVERLAY_KEY, DEFAULT_KEYS_PREFERENCES.overlay),
    sfx: readFlag(storage, KEYS_SFX_KEY, DEFAULT_KEYS_PREFERENCES.sfx),
  };
}

export function saveKeysPreferences(
  preferences: KeysPreferences,
  storage: KeyValueStorage | null = defaultStorage(),
): void {
  if (!storage) return;
  try {
    storage.setItem(KEYS_OVERLAY_KEY, String(preferences.overlay));
    storage.setItem(KEYS_SFX_KEY, String(preferences.sfx));
  } catch {
    // Private mode or a full quota: preferences stay in memory for this session.
  }
}
