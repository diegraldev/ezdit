import { describe, expect, it } from 'vitest';
import type { Clip } from '@/state/schema';
import {
  downsampleAlpha,
  matteSampleIndex,
  planMatteSamples,
  prepareProjectMattes,
  prepareWebcamMatte,
} from './mattePipeline';

const FRAME_BYTES = 256 * 256;

function clip(overrides: Partial<Clip> = {}): Clip {
  return {
    id: 'webcam',
    name: 'Webcam',
    kind: 'webcam',
    start: 2,
    duration: 27,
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
    effects: { cursor: false, motionBlur: 0, matte: true, matteSoftness: 0.35 },
    ...overrides,
  };
}

describe('matte sample planning', () => {
  it('keeps 24 fps when the clip fits the memory budget', () => {
    const plan = planMatteSamples(27, 24, FRAME_BYTES, 64 * 1024 * 1024);
    expect(plan.maxFrames).toBe(1024);
    expect(plan.count).toBe(648);
    expect(plan.fps).toBeCloseTo(24, 8);
  });

  it('degrades the sample rate instead of growing memory for long clips', () => {
    const budget = 64 * 1024 * 1024;
    const plan = planMatteSamples(600, 24, FRAME_BYTES, budget);
    expect(plan.count).toBe(1024);
    expect(plan.count * FRAME_BYTES).toBeLessThanOrEqual(budget);
    expect(plan.fps).toBeCloseTo(1024 / 600, 8);
  });

  it('never returns zero samples for a positive duration', () => {
    const plan = planMatteSamples(0.1, 24, FRAME_BYTES, 1024);
    expect(plan.count).toBe(1);
    expect(plan.fps).toBeCloseTo(10, 8);
    expect(planMatteSamples(0, 24, FRAME_BYTES, 1024).count).toBe(0);
  });
});

describe('matte index selection', () => {
  it('maps source time to the nearest sample', () => {
    expect(matteSampleIndex(5, 5, 4, 10)).toBe(0);
    expect(matteSampleIndex(5.1, 5, 4, 10)).toBe(0);
    expect(matteSampleIndex(5.2, 5, 4, 10)).toBe(1);
    expect(matteSampleIndex(7.25, 5, 4, 10)).toBe(9);
  });

  it('clamps outside the cache and handles empty plans', () => {
    expect(matteSampleIndex(-10, 5, 4, 10)).toBe(0);
    expect(matteSampleIndex(100, 5, 4, 10)).toBe(9);
    expect(matteSampleIndex(5, 5, 0, 0)).toBe(-1);
  });
});

describe('alpha downsampling', () => {
  it('area-averages a 4x4 confidence mask into a 2x2 alpha texture', () => {
    const alpha = new Float32Array(16);
    for (let index = 0; index < alpha.length; index += 1) alpha[index] = index / 15;
    const result = downsampleAlpha(alpha, 4, 4, 2);
    expect(result.width).toBe(2);
    expect(result.height).toBe(2);
    expect([...result.alpha]).toEqual([43, 77, 179, 213]);
  });

  it('keeps already-small masks at their native size', () => {
    const alpha = new Float32Array([0, 0.5, 1, 1]);
    const result = downsampleAlpha(alpha, 2, 2, 256);
    expect(result.width).toBe(2);
    expect([...result.alpha]).toEqual([0, 128, 255, 255]);
  });
});

describe('prepareWebcamMatte guards', () => {
  it('rejects a clip without media before loading the model', async () => {
    const provider = {
      getFrameLease: () => Promise.reject(new Error('unused')),
    };
    await expect(prepareWebcamMatte(clip({ mediaId: undefined }), provider)).rejects.toThrow(
      /no media/,
    );
  });

  it('returns an empty cache for a zero-duration clip without loading the model', async () => {
    const provider = {
      getFrameLease: () => Promise.reject(new Error('unused')),
    };
    const prepared = await prepareWebcamMatte(clip({ duration: 0 }), provider);
    expect(prepared.frames).toHaveLength(0);
    expect(prepared.frameAt(10)).toBeNull();
    expect(prepared.source('webcam', 10)).toBeNull();
    expect(prepared.source('other', 10)).toBeNull();
  });

  it('returns a null source when a project has no matte clips', async () => {
    const project = {
      version: 1 as const,
      id: 'p',
      name: 'p',
      createdAt: '',
      updatedAt: '',
      canvas: { width: 1920, height: 1080, fps: 60 },
      background: { type: 'color' as const, from: '#000', to: '#000', angle: 0, blur: 0 },
      tracks: [],
      captions: [],
    };
    const provider = {
      getFrameLease: () => Promise.reject(new Error('unused')),
    };
    const mattes = await prepareProjectMattes(project, provider);
    expect(mattes.caches).toHaveLength(0);
    expect(mattes.source('webcam', 1)).toBeNull();
    mattes.dispose();
  });
});
