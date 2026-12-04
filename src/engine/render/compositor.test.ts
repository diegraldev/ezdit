import { describe, expect, it } from 'vitest';
import { blurLevelsFor } from './compositor';

describe('background blur levels', () => {
  it('skips the blur pass for zero or negligible blur', () => {
    expect(blurLevelsFor(0)).toBe(0);
    expect(blurLevelsFor(0.5)).toBe(0);
  });

  it('scales 1..100 onto one to three dual-Kawase levels', () => {
    expect(blurLevelsFor(1)).toBe(1);
    expect(blurLevelsFor(34)).toBe(1);
    expect(blurLevelsFor(50)).toBe(2);
    expect(blurLevelsFor(100)).toBe(3);
  });

  it('clamps out-of-range strengths', () => {
    expect(blurLevelsFor(-20)).toBe(0);
    expect(blurLevelsFor(500)).toBe(3);
  });
});
