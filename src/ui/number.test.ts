import { describe, expect, it } from 'vitest';
import {
  clamp,
  decimalsForStep,
  formatNumber,
  parseNumericInput,
  percentOf,
  roundToStep,
  scrubValue,
} from './number';

describe('clamp', () => {
  it('bounds values and sanitises NaN', () => {
    expect(clamp(5, 0, 10)).toBe(5);
    expect(clamp(-5, 0, 10)).toBe(0);
    expect(clamp(15, 0, 10)).toBe(10);
    expect(clamp(Number.NaN, 0, 10)).toBe(0);
  });
});

describe('step helpers', () => {
  it('derives decimal places from the step', () => {
    expect(decimalsForStep(1)).toBe(0);
    expect(decimalsForStep(0.01)).toBe(2);
    expect(decimalsForStep(0.005)).toBe(3);
  });

  it('rounds to the nearest step without float dust', () => {
    expect(roundToStep(0.30000000000000004, 0.1)).toBe(0.3);
    expect(roundToStep(17, 5)).toBe(15);
    expect(roundToStep(2.4, 0.5)).toBe(2.5);
  });

  it('formats with the step precision and suffix', () => {
    expect(formatNumber(1.2, 0.05, 's')).toBe('1.20s');
    expect(formatNumber(12, 1, 'px')).toBe('12px');
  });
});

describe('scrubValue', () => {
  const bounds = { step: 0.01, min: 0, max: 1 };

  it('moves one step per pixel', () => {
    expect(scrubValue(0.5, 10, bounds)).toBeCloseTo(0.6);
  });

  it('accelerates with shift and slows with alt', () => {
    expect(scrubValue(0.5, 10, { ...bounds, modifier: 'coarse' })).toBeCloseTo(1);
    expect(scrubValue(0.5, 10, { ...bounds, modifier: 'fine' })).toBeCloseTo(0.51);
  });

  it('clamps to the range', () => {
    expect(scrubValue(0.95, 100, bounds)).toBe(1);
    expect(scrubValue(0.05, -100, bounds)).toBe(0);
  });
});

describe('input helpers', () => {
  it('parses commas as decimal separators and falls back safely', () => {
    expect(parseNumericInput('1,5', 0)).toBe(1.5);
    expect(parseNumericInput('nope', 7)).toBe(7);
  });

  it('computes percentages', () => {
    expect(percentOf(5, 0, 10)).toBe(50);
    expect(percentOf(5, 10, 10)).toBe(0);
  });
});
