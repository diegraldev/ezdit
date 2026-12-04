import { describe, expect, it } from 'vitest';
import type { Keyframe } from '@/state/schema';
import {
  cameraAt,
  clamp,
  easeInOut,
  evaluateKeyframes,
  logLerp,
  motionBlurSample,
  smoothstep,
  writeCamera,
  writeZoomCamera,
  writeZoomState,
} from './math';
import { identityCamera, type ZoomSegmentLike } from './types';

function frames(values: Array<[number, number]>): Keyframe[] {
  return values.map(([time, value]) => ({ time, value }));
}

describe('math primitives', () => {
  it('clamps and eases', () => {
    expect(clamp(5, 0, 1)).toBe(1);
    expect(clamp(-5, 0, 1)).toBe(0);
    expect(easeInOut(0)).toBe(0);
    expect(easeInOut(0.5)).toBeCloseTo(0.5, 6);
    expect(smoothstep(0, 1, 0.25)).toBeCloseTo(0.15625, 6);
  });

  it('interpolates scale in log space', () => {
    expect(logLerp(1, 4, 0.5)).toBeCloseTo(2, 6);
    expect(logLerp(2, 2, 0.7)).toBeCloseTo(2, 6);
  });
});

describe('evaluateKeyframes', () => {
  const track = frames([
    [0, 1],
    [1, 3],
    [2, 5],
  ]);

  it('falls back when no keyframes exist', () => {
    expect(evaluateKeyframes(undefined, 0.5, 7)).toBe(7);
  });

  it('clamps outside the track', () => {
    expect(evaluateKeyframes(track, -1, 0)).toBe(1);
    expect(evaluateKeyframes(track, 9, 0)).toBe(5);
  });

  it('interpolates linearly and in log space', () => {
    const scaling = frames([
      [0, 1],
      [1, 9],
    ]);
    expect(evaluateKeyframes(scaling, 0.5, 1, 'linear')).toBeCloseTo(5, 6);
    expect(evaluateKeyframes(scaling, 0.5, 1, 'log')).toBeCloseTo(3, 6);
  });

  it('applies the left keyframe easing', () => {
    const eased: Keyframe[] = [
      { time: 0, value: 0, easing: 'easeInOut' },
      { time: 1, value: 10 },
    ];
    expect(evaluateKeyframes(eased, 0.25, 0)).toBeCloseTo(1.5625, 5);
  });
});

describe('camera', () => {
  const keyframes = {
    scale: frames([
      [0, 1],
      [1, 2],
    ]),
    x: frames([
      [0, 0],
      [1, 100],
    ]),
    y: frames([
      [0, 100],
      [1, 200],
    ]),
  };

  it('samples a log-scale zoom around an interpolated centre', () => {
    const camera = cameraAt(keyframes, 0.5, 1920, 1080);
    expect(camera.scale).toBeCloseTo(Math.SQRT2, 5);
    expect(camera.centerX).toBeCloseTo(50, 5);
    expect(camera.centerY).toBeCloseTo(150, 5);
  });

  it('derives deterministic velocity from the previous frame', () => {
    const camera = cameraAt(keyframes, 0.5, 1920, 1080, 0.25);
    expect(camera.velocityX).toBeCloseTo(100, 5);
    expect(camera.velocityY).toBeCloseTo(100, 5);
    expect(camera.velocityScale).toBeGreaterThan(0);
  });

  it('reports no velocity when held still', () => {
    const target = identityCamera(0, 0);
    writeCamera(target, undefined, 1, 1920, 1080, 0.5);
    expect(target.velocityX).toBe(0);
    expect(target.scale).toBe(1);
  });
});

describe('zoom segments', () => {
  const zooms: ZoomSegmentLike[] = [
    {
      start: 2,
      end: 4,
      scale: 2,
      focusX: 400,
      focusY: 200,
      rampIn: 0.5,
      rampOut: 0.5,
      spotlight: { enabled: true, dim: 0.6 },
    },
  ];

  it('ramps zoom in at start and back out at end', () => {
    const state = { scale: 1, focusX: 0, focusY: 0, weight: 0, spotlight: null };
    expect(writeZoomState(state, zooms, 1.4, 800, 600).weight).toBe(0);
    expect(writeZoomState(state, zooms, 2, 800, 600).weight).toBe(0);
    expect(writeZoomState(state, zooms, 2.25, 800, 600).weight).toBeCloseTo(0.5, 5);
    expect(writeZoomState(state, zooms, 3, 800, 600).scale).toBeCloseTo(2, 5);
    expect(writeZoomState(state, zooms, 3, 800, 600).focusX).toBeCloseTo(400, 5);
    expect(writeZoomState(state, zooms, 3.75, 800, 600).weight).toBeCloseTo(0.5, 5);
    expect(writeZoomState(state, zooms, 4, 800, 600).weight).toBe(0);
    expect(writeZoomState(state, zooms, 5, 800, 600).weight).toBe(0);
  });

  it('exposes the segment spotlight and derives camera velocity', () => {
    const current = { scale: 1, focusX: 0, focusY: 0, weight: 0, spotlight: null };
    const previous = { scale: 1, focusX: 0, focusY: 0, weight: 0, spotlight: null };
    const camera = identityCamera(0, 0);
    const moving: ZoomSegmentLike[] = [
      {
        start: 2,
        end: 4,
        scale: 2,
        focusX: 600,
        focusY: 300,
        rampIn: 0.5,
        rampOut: 0.5,
        spotlight: { enabled: true, dim: 0.6 },
      },
    ];
    const state = writeZoomCamera(camera, current, previous, moving, 2.25, 800, 600, 2);
    expect(state.spotlight?.dim).toBeCloseTo(0.6, 5);
    expect(camera.velocityX).toBeGreaterThan(0);
    expect(camera.scale).toBeCloseTo(Math.SQRT2, 3);
  });
});

describe('motion blur gate', () => {
  it('keeps a still camera perfectly sharp', () => {
    const sample = motionBlurSample(identityCamera(0, 0), 1 / 60, 1, 1, 1920, 1080, 1);
    expect(sample.strength).toBe(0);
    expect(sample.u).toBe(0);
  });

  it('produces an opposing UV offset when the camera pushes right', () => {
    const camera = identityCamera(0, 0);
    camera.velocityX = 600;
    const sample = motionBlurSample(camera, 1 / 60, 1, 1, 1920, 1080, 1);
    expect(sample.strength).toBeGreaterThan(0);
    expect(sample.u).toBeLessThan(0);
    expect(Math.abs(sample.u)).toBeLessThanOrEqual(16 / 1920);
  });

  it('honours the per-clip gain', () => {
    const camera = identityCamera(0, 0);
    camera.velocityX = 600;
    expect(motionBlurSample(camera, 1 / 60, 1, 1, 1920, 1080, 0).strength).toBe(0);
  });
});
