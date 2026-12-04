import { describe, test } from 'vitest';
import { estimateAudioBytes, placeAudioChunk, planAudioRange } from '@/engine/media/audioMath';
import { MAX_FILMSTRIP_FRAMES, planFilmstripTimes } from '@/engine/media/filmstripMath';
import {
  clampTime,
  estimateFrameBytes,
  frameCovers,
  frameKey,
  frameTimeFor,
  planPrefetchTimes,
} from '@/engine/media/frameMath';
import {
  defaultPeakBuckets,
  MAX_PEAK_BUCKETS,
  MIN_PEAK_BUCKETS,
  normalizePeakRange,
  PeakAccumulator,
} from '@/engine/media/waveformMath';
import { golden } from './harness';

describe('engine/media/*Math golden', () => {
  test('audio math', () => {
    golden('media-audioMath', [
      {
        name: 'planAudioRange',
        input: [
          [10, 48000, 1, 2],
          [10, 48000, -1, 20],
          [0, 48000],
        ],
        output: [
          planAudioRange(10, 48000, 1, 2),
          planAudioRange(10, 48000, -1, 20),
          planAudioRange(0, 48000),
        ],
      },
      {
        name: 'placeAudioChunk',
        input: [
          [1, 100, 1000, 1000, 3000],
          [0.9, 300, 1000, 1000, 3000],
          [1.5, 1000, 1000, 0, 2000],
          [5, 100, 1000, 0, 1000],
          [-5, 100, 1000, 1000, 2000],
          [0, 0, 1000, 0, 1000],
        ],
        output: [
          placeAudioChunk(1, 100, 1000, 1000, 3000),
          placeAudioChunk(0.9, 300, 1000, 1000, 3000),
          placeAudioChunk(1.5, 1000, 1000, 0, 2000),
          placeAudioChunk(5, 100, 1000, 0, 1000),
          placeAudioChunk(-5, 100, 1000, 1000, 2000),
          placeAudioChunk(0, 0, 1000, 0, 1000),
        ],
      },
      {
        name: 'estimateAudioBytes',
        input: [
          [1, 2, 48000],
          [0, 2, 48000],
        ],
        output: [estimateAudioBytes(1, 2, 48000), estimateAudioBytes(0, 2, 48000)],
      },
    ]);
  });

  test('filmstrip math', () => {
    golden('media-filmstripMath', [
      {
        name: 'default',
        input: { duration: 10 },
        output: planFilmstripTimes(10),
      },
      {
        name: 'count',
        input: { duration: 10, count: 4 },
        output: planFilmstripTimes(10, { count: 4 }),
      },
      {
        name: 'interval',
        input: { duration: 10, interval: 2 },
        output: planFilmstripTimes(10, { interval: 2 }),
      },
      {
        name: 'capsAndEdges',
        input: { duration: [3600, 3.3, 0, -4] },
        output: {
          capped: planFilmstripTimes(3600),
          maxFrames: MAX_FILMSTRIP_FRAMES,
          inside: planFilmstripTimes(3.3, { count: 50 }),
          zero: planFilmstripTimes(0),
          negative: planFilmstripTimes(-4),
        },
      },
    ]);
  });

  test('frame math', () => {
    const frame = { timestamp: 1, duration: 1 / 30 };
    golden('media-frameMath', [
      {
        name: 'bytes',
        input: [
          [1920, 1080],
          [0, 0],
          [Number.NaN, 10],
        ],
        output: [
          estimateFrameBytes(1920, 1080),
          estimateFrameBytes(0, 0),
          estimateFrameBytes(Number.NaN, 10),
        ],
      },
      {
        name: 'covers',
        input: { frame, times: [1, 1 + 1 / 60, 1.1, 0.99] },
        output: [1, 1 + 1 / 60, 1.1, 0.99].map((time) => frameCovers(frame, time)),
      },
      {
        name: 'time',
        input: { times: [-2, 20, 5, Number.NaN] },
        output: {
          clamp: [-2, 20, 5, Number.NaN].map((time) => clampTime(time, 10)),
          clampZero: clampTime(5, 0),
          frameTime: [frameTimeFor(1.02, 30), frameTimeFor(1.02, null), frameTimeFor(-1, 30)],
          prefetch: planPrefetchTimes(0.05, 30, 3),
          empty: [planPrefetchTimes(0, 0, 5), planPrefetchTimes(0, 30, 0)],
        },
      },
      {
        name: 'keys',
        input: { asset: ['a', 'b'], time: [1.0000001, 1] },
        output: {
          a: frameKey('a', 1.0000001),
          aOne: frameKey('a', 1),
          bOne: frameKey('b', 1),
        },
      },
    ]);
  });

  test('waveform math', () => {
    const first = new PeakAccumulator({ start: 0, end: 1, sampleRate: 4, buckets: 4 });
    first.pushChannels([new Float32Array([1, -1, 0.5, -0.5])], 0);
    const second = new PeakAccumulator({ start: 0, end: 1, sampleRate: 4, buckets: 4 });
    second.pushChannels([new Float32Array([0.5])], 0);
    second.pushChannels([new Float32Array([-0.25, 0.75])], 0.5);
    const mono = new PeakAccumulator({ start: 0, end: 1, sampleRate: 2, buckets: 2 });
    mono.pushChannels([new Float32Array([1, -1]), new Float32Array([0, 1])], 0);
    const windowed = new PeakAccumulator({ start: 0.25, end: 0.75, sampleRate: 4, buckets: 2 });
    windowed.pushChannels([new Float32Array([1, -1, 0.5, -0.5])], 0);
    golden('media-waveformMath', [
      {
        name: 'ranges',
        input: [[10, -2, 20], [10, 4, 2], [0]],
        output: [
          normalizePeakRange(10, -2, 20),
          normalizePeakRange(10, 4, 2),
          normalizePeakRange(0),
        ],
      },
      {
        name: 'buckets',
        input: [0, 1, 10, 10_000],
        output: {
          counts: [0, 1, 10, 10_000].map(defaultPeakBuckets),
          min: MIN_PEAK_BUCKETS,
          max: MAX_PEAK_BUCKETS,
        },
      },
      {
        name: 'accumulate',
        input: { cases: ['single', 'chunks', 'mono', 'windowed'] },
        output: {
          single: Array.from(first.finish()),
          chunks: Array.from(second.finish()),
          mono: Array.from(mono.finish()),
          windowed: Array.from(windowed.finish()),
        },
      },
    ]);
  });
});
