import { describe, expect, it } from 'vitest';
import type { KeyValueStorage } from './companion';
import {
  DEFAULT_KEYS_PREFERENCES,
  KEYS_OVERLAY_KEY,
  KEYS_SFX_KEY,
  loadKeysPreferences,
  saveKeysPreferences,
} from './keysPreferences';

function memoryStorage(initial: Record<string, string> = {}): KeyValueStorage {
  const data = new Map(Object.entries(initial));
  return {
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => {
      data.set(key, value);
    },
  };
}

describe('keys preferences', () => {
  it('defaults to generating both overlay and SFX', () => {
    expect(loadKeysPreferences(memoryStorage())).toEqual(DEFAULT_KEYS_PREFERENCES);
  });

  it('round-trips an explicit choice', () => {
    const storage = memoryStorage();
    saveKeysPreferences({ overlay: false, sfx: true }, storage);
    expect(storage.getItem(KEYS_OVERLAY_KEY)).toBe('false');
    expect(storage.getItem(KEYS_SFX_KEY)).toBe('true');
    expect(loadKeysPreferences(storage)).toEqual({ overlay: false, sfx: true });
  });

  it('works without storage', () => {
    expect(loadKeysPreferences(null)).toEqual(DEFAULT_KEYS_PREFERENCES);
    expect(() => saveKeysPreferences({ overlay: false, sfx: false }, null)).not.toThrow();
  });
});
