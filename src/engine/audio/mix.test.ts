import { describe, expect, it } from 'vitest';
import type { AudioPlacement } from './envelope';
import {
  audioFrameCount,
  mixAudioWindow,
  normalizeChunkFrames,
  type PcmWindow,
  planAudioWindows,
  sourceWindowFrames,
} from './mix';

function placement(overrides: Partial<AudioPlacement> = {}): AudioPlacement {
  return {
    clipId: 'clip',
    clipName: 'Clip',
    trackId: 'track',
    assetId: 'asset',
    kind: 'audio',
    start: 0,
    end: 1,
    sourceIn: 0,
    volume: 1,
    fadeIn: 0,
    fadeOut: 0,
    crossfadeIn: 0,
    crossfadeOut: 0,
    muted: false,
    ...overrides,
  };
}

function pcm(value: number, frames: number, channels = 1, sampleRate = 4, start = 0): PcmWindow {
  const data = Array.from({ length: channels }, () => new Float32Array(frames).fill(value));
  return { channels: data, sampleRate, start };
}

describe('planAudioWindows', () => {
  it('splits frames into a final short window', () => {
    const windows = planAudioWindows(10, 8, 4);
    expect(windows.map((window) => [window.startFrame, window.endFrame])).toEqual([
      [0, 4],
      [4, 8],
      [8, 10],
    ]);
    expect(windows[1]?.timestamp).toBeCloseTo(0.5, 9);
    expect(windows[2]?.duration).toBeCloseTo(0.25, 9);
  });

  it('returns no windows for an empty track', () => {
    expect(planAudioWindows(0, 48_000, 24_000)).toEqual([]);
  });
});

describe('mixAudioWindow', () => {
  it('applies volume and channel duplication for mono sources', () => {
    const out = [new Float32Array(4), new Float32Array(4)];
    mixAudioWindow(out, {
      outStartFrame: 0,
      sampleRate: 4,
      timelineStart: 0,
      placement: placement({ volume: 0.5 }),
      source: pcm(1, 4),
    });
    expect([...(out[0] ?? [])]).toEqual([0.5, 0.5, 0.5, 0.5]);
    expect([...(out[1] ?? [])]).toEqual([0.5, 0.5, 0.5, 0.5]);
  });

  it('resamples linearly between source and encoder rates', () => {
    const out = [new Float32Array(4)];
    mixAudioWindow(out, {
      outStartFrame: 0,
      sampleRate: 4,
      timelineStart: 0,
      placement: placement({ end: 1 }),
      source: { channels: [new Float32Array([0, 1])], sampleRate: 2, start: 0 },
    });
    expect((out[0] ?? [])[0]).toBeCloseTo(0, 6);
    expect((out[0] ?? [])[1]).toBeCloseTo(0.5, 6);
    expect((out[0] ?? [])[2]).toBeCloseTo(1, 6);
    expect((out[0] ?? [])[3]).toBeCloseTo(1, 6);
  });

  it('accounts for the placement source offset and timeline offset', () => {
    const out = [new Float32Array(2)];
    mixAudioWindow(out, {
      outStartFrame: 0,
      sampleRate: 2,
      timelineStart: 10,
      placement: placement({ start: 10, end: 11, sourceIn: 20 }),
      source: { channels: [new Float32Array([0, 0, 0, 1])], sampleRate: 2, start: 20 },
    });
    expect([...(out[0] ?? [])]).toEqual([0, 0]);
    const later = [new Float32Array(2)];
    mixAudioWindow(later, {
      outStartFrame: 2,
      sampleRate: 2,
      timelineStart: 10,
      placement: placement({ start: 10, end: 12, sourceIn: 20 }),
      source: { channels: [new Float32Array([0, 0, 0, 1])], sampleRate: 2, start: 20 },
    });
    expect([...(later[0] ?? [])]).toEqual([0, 1]);
  });

  it('applies master gain on top of the clip gain', () => {
    const out = [new Float32Array(2)];
    mixAudioWindow(out, {
      outStartFrame: 0,
      sampleRate: 2,
      timelineStart: 0,
      placement: placement({ volume: 0.5 }),
      source: pcm(1, 2, 1, 2),
      masterGain: 0.5,
    });
    expect([...(out[0] ?? [])]).toEqual([0.25, 0.25]);
  });
});

describe('audioFrameCount', () => {
  it('rounds up so the tail sample is kept', () => {
    expect(audioFrameCount(1, 48_000)).toBe(48_000);
    expect(audioFrameCount(0.73, 48_000)).toBe(35_040);
    expect(audioFrameCount(0, 48_000)).toBe(0);
  });
});

describe('sourceWindowFrames', () => {
  it('aligns to the decoder frame grid', () => {
    expect(sourceWindowFrames(0.5, 1.5, 48_000)).toBe(48_000);
  });
});

describe('normalizeChunkFrames', () => {
  it('falls back to half a second and never goes below a codec frame', () => {
    expect(normalizeChunkFrames(0, 48_000)).toBe(24_000);
    expect(normalizeChunkFrames(1, 48_000)).toBe(128);
  });
});
