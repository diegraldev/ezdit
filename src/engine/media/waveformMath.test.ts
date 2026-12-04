import { describe, expect, it } from 'vitest';
import {
  defaultPeakBuckets,
  MAX_PEAK_BUCKETS,
  MIN_PEAK_BUCKETS,
  normalizePeakRange,
  PeakAccumulator,
} from './waveformMath';

describe('waveform math', () => {
  it('clamps ranges to the media duration', () => {
    expect(normalizePeakRange(10, -2, 20)).toEqual({ start: 0, end: 10, duration: 10 });
    expect(normalizePeakRange(10, 4, 2)).toEqual({ start: 4, end: 4, duration: 0 });
    expect(normalizePeakRange(0)).toEqual({ start: 0, end: 0, duration: 0 });
  });

  it('plans a sensible bucket count', () => {
    expect(defaultPeakBuckets(0)).toBe(MIN_PEAK_BUCKETS);
    expect(defaultPeakBuckets(1)).toBe(MIN_PEAK_BUCKETS);
    expect(defaultPeakBuckets(10)).toBe(320);
    expect(defaultPeakBuckets(10_000)).toBe(MAX_PEAK_BUCKETS);
  });

  it('tracks per-bucket min/max for one channel', () => {
    const accumulator = new PeakAccumulator({
      start: 0,
      end: 1,
      sampleRate: 4,
      buckets: 4,
    });
    accumulator.pushChannels([new Float32Array([1, -1, 0.5, -0.5])], 0);
    expect(Array.from(accumulator.finish())).toEqual([1, 1, -1, -1, 0.5, 0.5, -0.5, -0.5]);
  });

  it('accumulates across chunks with absolute timestamps', () => {
    const accumulator = new PeakAccumulator({
      start: 0,
      end: 1,
      sampleRate: 4,
      buckets: 4,
    });
    accumulator.pushChannels([new Float32Array([0.5])], 0);
    accumulator.pushChannels([new Float32Array([-0.25, 0.75])], 0.5);

    const peaks = accumulator.finish();
    expect(peaks[0]).toBe(0.5);
    expect(peaks[1]).toBe(0.5);
    expect(peaks[2]).toBe(0);
    expect(peaks[3]).toBe(0);
    expect(peaks[4]).toBe(-0.25);
    expect(peaks[5]).toBe(-0.25);
    expect(peaks[6]).toBe(0.75);
    expect(peaks[7]).toBe(0.75);
  });

  it('averages channels to mono', () => {
    const accumulator = new PeakAccumulator({
      start: 0,
      end: 1,
      sampleRate: 2,
      buckets: 2,
    });
    accumulator.pushChannels([new Float32Array([1, -1]), new Float32Array([0, 1])], 0);
    expect(Array.from(accumulator.finish())).toEqual([0.5, 0.5, 0, 0]);
  });

  it('ignores samples outside the requested window', () => {
    const accumulator = new PeakAccumulator({
      start: 0.25,
      end: 0.75,
      sampleRate: 4,
      buckets: 2,
    });
    accumulator.pushChannels([new Float32Array([1, -1, 0.5, -0.5])], 0);
    const peaks = accumulator.finish();
    expect(peaks[0]).toBe(-1);
    expect(peaks[1]).toBe(-1);
    expect(peaks[2]).toBe(0.5);
    expect(peaks[3]).toBe(0.5);
  });
});
