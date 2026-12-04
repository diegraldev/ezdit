import { describe, expect, it } from 'vitest';
import { decayLevel, rmsOf, rmsToLevel } from './audioLevel';

describe('audio level', () => {
  it('reports silence as zero and a full-scale sine near one', () => {
    expect(rmsOf(new Float32Array(128))).toBe(0);
    expect(rmsToLevel(0)).toBe(0);
    const fullScale = new Float32Array(128).fill(1);
    expect(rmsOf(fullScale)).toBeCloseTo(1, 5);
    expect(rmsToLevel(1)).toBe(1);
  });

  it('is monotonic and bounded', () => {
    const quiet = rmsToLevel(0.001);
    const speech = rmsToLevel(0.05);
    const loud = rmsToLevel(0.5);
    expect(quiet).toBeLessThan(speech);
    expect(speech).toBeLessThan(loud);
    expect(rmsToLevel(0.000001)).toBeGreaterThanOrEqual(0);
    expect(rmsToLevel(10)).toBe(1);
  });

  it('decays towards silence', () => {
    expect(decayLevel(1, 0)).toBe(1);
    expect(decayLevel(1, 0.12)).toBeCloseTo(0.5, 5);
    expect(decayLevel(0.5, 1)).toBeLessThan(0.01);
    expect(decayLevel(0.5, -1)).toBe(0.5);
  });
});
