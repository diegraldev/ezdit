import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Clip } from '@/state/schema';

const state = vi.hoisted(() => ({ disposed: 0, processed: 0 }));

vi.mock('./matte', () => ({
  createMatteProcessor: async () => ({
    process: async (_source: unknown, time: number) => {
      state.processed += 1;
      const alpha = new Float32Array(16).fill(1);
      alpha[12] = 0;
      return { width: 4, height: 4, alpha, timestamp: time };
    },
    dispose: () => {
      state.disposed += 1;
    },
  }),
}));

const { prepareWebcamMatte } = await import('./mattePipeline');

function clip(overrides: Partial<Clip> = {}): Clip {
  return {
    id: 'webcam',
    name: 'Webcam',
    kind: 'webcam',
    start: 2,
    duration: 0.5,
    sourceIn: 1.5,
    mediaId: 'asset-webcam',
    transform: {
      x: 0,
      y: 0,
      width: 480,
      height: 360,
      scale: 1,
      rotation: 0,
      opacity: 1,
      radius: 0,
    },
    keyframes: {},
    volume: 1,
    fadeIn: 0,
    fadeOut: 0,
    videoFadeIn: 0,
    videoFadeOut: 0,
    muted: false,
    effects: { cursor: false, motionBlur: 0, matte: true },
    ...overrides,
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
  state.disposed = 0;
  state.processed = 0;
});

describe('prepareWebcamMatte with a fake processor', () => {
  it('decodes every planned sample, releases leases and indexes masks', async () => {
    vi.stubGlobal(
      'createImageBitmap',
      vi.fn(async () => ({ width: 1, height: 1 })),
    );
    let releases = 0;
    const requested: Array<{ assetId: string; sourceTime: number }> = [];
    const provider = {
      async getFrameLease(assetId: string, sourceTime: number) {
        requested.push({ assetId, sourceTime });
        return {
          image: { width: 2, height: 2 } as unknown as VideoFrame,
          timestamp: sourceTime,
          duration: 0,
          release: () => {
            releases += 1;
          },
        };
      },
    };
    const progress: Array<{ phase: string; completed: number; total: number }> = [];
    const prepared = await prepareWebcamMatte(clip(), provider, {
      fps: 24,
      onProgress: (event) => progress.push(event),
    });

    expect(prepared.frames).toHaveLength(12);
    expect(prepared.fps).toBeCloseTo(24, 8);
    expect(prepared.firstSourceTime).toBe(1.5);
    expect(prepared.width).toBe(4);
    expect(prepared.height).toBe(4);
    expect(requested).toHaveLength(12);
    expect(requested[0]).toEqual({ assetId: 'asset-webcam', sourceTime: 1.5 });
    expect(requested[11]?.sourceTime).toBeCloseTo(1.5 + 11 / 24, 8);
    expect(releases).toBe(12);
    expect(state.processed).toBe(12);
    expect(state.disposed).toBe(1);
    expect(progress.at(-1)).toMatchObject({ phase: 'ready', completed: 12, total: 12 });

    expect(prepared.frameAt(1.5 + 5 / 24)).toBe(prepared.frames[5]);
    expect(prepared.frameAt(1.5 + 5.4 / 24)).toBe(prepared.frames[5]);
    expect(prepared.frameAt(-100)).toBe(prepared.frames[0]);
    expect(prepared.source('webcam', 1.55)).toBe(prepared.frames[1]);
    expect(prepared.source('other', 1.55)).toBeNull();
  });

  it('aborts before loading the processor', async () => {
    const controller = new AbortController();
    controller.abort();
    const provider = {
      getFrameLease: () => Promise.reject(new Error('must not decode')),
    };
    await expect(
      prepareWebcamMatte(clip(), provider, { signal: controller.signal }),
    ).rejects.toMatchObject({ name: 'AbortError' });
    expect(state.processed).toBe(0);
  });
});
