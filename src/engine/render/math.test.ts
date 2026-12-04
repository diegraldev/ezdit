import { describe, expect, it } from 'vitest';
import { cameraAt as autoeditCameraAt } from '@/engine/autoedit/autoZoom';
import type { CameraState, ZoomSegment } from '@/engine/autoedit/types';
import type { Keyframe } from '@/state/schema';
import {
  cameraFromKeyframes,
  clamp,
  easeInOut,
  evaluateKeyframes,
  logLerp,
  motionBlurSample,
  smoothstep,
  writeCamera,
  writeZoomCamera,
} from './math';
import { identityCamera } from './types';

function frames(values: Array<[number, number]>): Keyframe[] {
  return values.map(([time, value]) => ({ time, value }));
}

function cameraState(): CameraState {
  return {
    scale: 1,
    cx: 0.5,
    cy: 0.5,
    velocity: 0,
    spotlight: { intensity: 0, radius: 0, feather: 0 },
  };
}

function zoom(overrides: Partial<ZoomSegment> = {}): ZoomSegment {
  return {
    id: 'zoom',
    start: 2,
    end: 4,
    scale: 2,
    focus: { mode: 'fixed', x: 0.5, y: 0.5 },
    ...overrides,
  };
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
    const camera = cameraFromKeyframes(keyframes, 0.5, 1920, 1080);
    expect(camera.scale).toBeCloseTo(Math.SQRT2, 5);
    expect(camera.centerX).toBeCloseTo(50, 5);
    expect(camera.centerY).toBeCloseTo(150, 5);
  });

  it('derives deterministic velocity from the previous frame', () => {
    const camera = cameraFromKeyframes(keyframes, 0.5, 1920, 1080, 0.25);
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
  it('uses the canonical cameraAt sampling', () => {
    const current = cameraState();
    const previous = cameraState();
    const camera = identityCamera();
    const zooms = [zoom()];
    const state = writeZoomCamera(camera, current, previous, zooms, 3, 1920, 1080);
    const expected = autoeditCameraAt(zooms, undefined, 3);
    expect(camera.scale).toBeCloseTo(expected.scale, 8);
    expect(camera.centerX).toBeCloseTo(expected.cx * 1920, 8);
    expect(camera.centerY).toBeCloseTo(expected.cy * 1080, 8);
    expect(state.spotlight.intensity).toBe(0);
  });

  it('ramps in and out at the segment boundaries', () => {
    const current = cameraState();
    const previous = cameraState();
    const camera = identityCamera();
    const zooms = [zoom()];
    expect(writeZoomCamera(camera, current, previous, zooms, 1.5, 1920, 1080).scale).toBe(1);
    expect(writeZoomCamera(camera, current, previous, zooms, 2, 1920, 1080).scale).toBe(1);
    expect(writeZoomCamera(camera, current, previous, zooms, 3, 1920, 1080).scale).toBeCloseTo(
      2,
      5,
    );
    expect(writeZoomCamera(camera, current, previous, zooms, 6, 1920, 1080).scale).toBe(1);
  });

  it('clamps the focus so the viewport stays inside the frame', () => {
    const current = cameraState();
    const previous = cameraState();
    const camera = identityCamera();
    const zooms = [zoom({ focus: { mode: 'fixed', x: 0.05, y: 0.95 } })];
    writeZoomCamera(camera, current, previous, zooms, 3, 1920, 1080);
    expect(camera.centerX).toBeCloseTo(0.25 * 1920, 5);
    expect(camera.centerY).toBeCloseTo(0.75 * 1080, 5);
  });

  it('exposes the canonical spotlight envelope', () => {
    const current = cameraState();
    const previous = cameraState();
    const camera = identityCamera();
    const zooms = [
      zoom({
        spotlight: { enabled: true, dim: 0.6, radius: 0.4, feather: 0.25 },
      }),
    ];
    const state = writeZoomCamera(camera, current, previous, zooms, 3, 1920, 1080);
    expect(state.spotlight.intensity).toBeCloseTo(0.6, 5);
    expect(state.spotlight.radius).toBeCloseTo(0.4, 5);
    expect(state.spotlight.feather).toBeCloseTo(0.25, 5);
    expect(
      writeZoomCamera(camera, current, previous, zooms, 1, 1920, 1080).spotlight.intensity,
    ).toBe(0);
  });

  it('derives camera velocity from the previous sample', () => {
    const current = cameraState();
    const previous = cameraState();
    const camera = identityCamera();
    const zooms = [zoom({ focus: { mode: 'fixed', x: 0.6, y: 0.5 } })];
    writeZoomCamera(camera, current, previous, zooms, 2.1, 1920, 1080, 2.0);
    expect(Math.hypot(camera.velocityX, camera.velocityY)).toBeGreaterThan(0);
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
