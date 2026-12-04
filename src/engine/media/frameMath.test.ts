import { describe, expect, it } from 'vitest';
import {
  clampTime,
  estimateFrameBytes,
  frameCovers,
  frameKey,
  frameTimeFor,
  planPrefetchTimes,
} from './frameMath';

describe('frame math', () => {
  it('estimates decoded YUV420 frame sizes', () => {
    expect(estimateFrameBytes(1920, 1080)).toBe(3_110_400);
    expect(estimateFrameBytes(0, 0)).toBe(1);
    expect(estimateFrameBytes(Number.NaN, 10)).toBe(1);
  });

  it('treats frame spans as half-open with a small tolerance', () => {
    const frame = { timestamp: 1, duration: 1 / 30 };
    expect(frameCovers(frame, 1)).toBe(true);
    expect(frameCovers(frame, 1 + 1 / 60)).toBe(true);
    expect(frameCovers(frame, 1.1)).toBe(false);
    expect(frameCovers(frame, 0.99)).toBe(false);
  });

  it('clamps times into the asset', () => {
    expect(clampTime(-2, 10)).toBe(0);
    expect(clampTime(20, 10)).toBeCloseTo(9.9999, 6);
    expect(clampTime(5, 0)).toBe(0);
    expect(clampTime(Number.NaN, 10)).toBe(0);
  });

  it('snaps to constant-frame-rate boundaries', () => {
    expect(frameTimeFor(1.02, 30)).toBeCloseTo(1, 6);
    expect(frameTimeFor(1.02, null)).toBe(1.02);
    expect(frameTimeFor(-1, 30)).toBe(0);
  });

  it('plans look-ahead from the next frame boundary', () => {
    const times = planPrefetchTimes(0.05, 30, 3);
    expect(times).toHaveLength(3);
    expect(times[0]).toBeCloseTo(2 / 30, 5);
    expect(times[1]).toBeCloseTo(3 / 30, 5);
    expect(times[2]).toBeCloseTo(4 / 30, 5);
    expect(planPrefetchTimes(0, 0, 5)).toEqual([]);
    expect(planPrefetchTimes(0, 30, 0)).toEqual([]);
  });

  it('keys frames by asset and microsecond timestamp', () => {
    expect(frameKey('a', 1.0000001)).toBe('a#1000000');
    expect(frameKey('a', 1)).not.toBe(frameKey('b', 1));
  });
});
