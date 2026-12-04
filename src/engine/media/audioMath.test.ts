import { describe, expect, it } from 'vitest';
import { estimateAudioBytes, placeAudioChunk, planAudioRange } from './audioMath';

describe('audio range math', () => {
  it('plans a clamped frame range', () => {
    expect(planAudioRange(10, 48000, 1, 2)).toEqual({
      start: 1,
      end: 2,
      frameStart: 48000,
      frameEnd: 96000,
      length: 48000,
    });
    expect(planAudioRange(10, 48000, -1, 20)).toEqual({
      start: 0,
      end: 10,
      frameStart: 0,
      frameEnd: 480000,
      length: 480000,
    });
    expect(planAudioRange(0, 48000)).toEqual({
      start: 0,
      end: 0,
      frameStart: 0,
      frameEnd: 0,
      length: 0,
    });
  });

  it('places chunks that start inside the destination', () => {
    expect(placeAudioChunk(1, 100, 1000, 1000, 3000)).toEqual({
      sourceStart: 0,
      sourceEnd: 100,
      destinationStart: 0,
    });
  });

  it('places chunks that start before the destination', () => {
    expect(placeAudioChunk(0.9, 300, 1000, 1000, 3000)).toEqual({
      sourceStart: 100,
      sourceEnd: 300,
      destinationStart: 0,
    });
  });

  it('clips chunks that overlap the end', () => {
    expect(placeAudioChunk(1.5, 1000, 1000, 0, 2000)).toEqual({
      sourceStart: 0,
      sourceEnd: 500,
      destinationStart: 1500,
    });
  });

  it('rejects chunks fully outside the window', () => {
    expect(placeAudioChunk(5, 100, 1000, 0, 1000)).toBeNull();
    expect(placeAudioChunk(-5, 100, 1000, 1000, 2000)).toBeNull();
    expect(placeAudioChunk(0, 0, 1000, 0, 1000)).toBeNull();
  });

  it('estimates decoded PCM bytes', () => {
    expect(estimateAudioBytes(1, 2, 48000)).toBe(384_000);
    expect(estimateAudioBytes(0, 2, 48000)).toBe(0);
  });
});
