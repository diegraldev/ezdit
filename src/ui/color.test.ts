import { describe, expect, it } from 'vitest';
import { contrastingInk, hexToRgb, luminance, normalizeHex } from './color';

describe('normalizeHex', () => {
  it('expands shorthand and lowercases', () => {
    expect(normalizeHex('#ABC')).toBe('#aabbcc');
    expect(normalizeHex('34d399')).toBe('#34d399');
  });

  it('rejects malformed values', () => {
    expect(normalizeHex('')).toBeNull();
    expect(normalizeHex('#12')).toBeNull();
    expect(normalizeHex('rebeccapurple')).toBeNull();
    expect(normalizeHex('#12345g')).toBeNull();
  });
});

describe('hexToRgb', () => {
  it('splits channels', () => {
    expect(hexToRgb('#34d399')).toEqual({ r: 52, g: 211, b: 153 });
  });

  it('returns null for invalid input', () => {
    expect(hexToRgb('nope')).toBeNull();
  });
});

describe('contrast', () => {
  it('picks dark ink on light swatches and light ink on dark ones', () => {
    expect(contrastingInk('#ffffff')).toBe('#05070a');
    expect(contrastingInk('#05070a')).toBe('#f8fafc');
    expect(luminance('#ffffff')).toBeCloseTo(1, 5);
  });
});
