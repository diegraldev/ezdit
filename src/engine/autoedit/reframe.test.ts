import { describe, expect, it } from 'vitest';
import type { TelemetryEvent, TelemetryTrack } from '../telemetry/types';
import { planReframe, reframeRect, reframeSize, sampleReframe } from './reframe';
import type { CameraKeyframe } from './types';

function track(events: TelemetryEvent[]): TelemetryTrack {
  return {
    version: 1,
    source: 'tab',
    width: 1920,
    height: 1080,
    events: [...events].sort((a, b) => a.t - b.t),
  };
}

function sweep(fromX: number, toX: number, from: number, to: number): TelemetryEvent[] {
  const events: TelemetryEvent[] = [];
  for (let index = 0; index <= 60; index += 1) {
    const progress = index / 60;
    events.push({
      kind: 'move',
      t: from + (to - from) * progress,
      x: fromX + (toX - fromX) * progress,
      y: 0.5,
    });
  }
  return events;
}

describe('reframeSize', () => {
  it('fits a 9:16 crop inside a 16:9 source', () => {
    const size = reframeSize(1920, 1080, 9 / 16);
    expect(size.h).toBe(1);
    expect(size.w).toBeCloseTo(9 / 16 / (16 / 9), 5);
  });

  it('fits a 1:1 crop inside a 16:9 source', () => {
    const size = reframeSize(1920, 1080, 1);
    expect(size.h).toBe(1);
    expect(size.w).toBeCloseTo(0.5625, 5);
  });

  it('does not upscale beyond the source', () => {
    const size = reframeSize(1000, 1000, 9 / 16);
    expect(size.h).toBe(1);
    expect(size.w).toBeLessThan(1);
  });
});

describe('planReframe', () => {
  it('follows the cursor with a clamped, smooth crop path', () => {
    const frames = planReframe(track(sweep(0.1, 0.9, 0, 2)), { endTime: 3 });
    expect(frames.length).toBeGreaterThan(20);
    const first = frames[0];
    const last = frames.at(-1);
    if (!first || !last) throw new Error('missing frames');
    expect(last.cx).toBeGreaterThan(first.cx + 0.1);
    for (const frame of frames) {
      expect(frame.cx).toBeGreaterThanOrEqual(frame.w / 2 - 1e-9);
      expect(frame.cx).toBeLessThanOrEqual(1 - frame.w / 2 + 1e-9);
      expect(frame.h).toBeCloseTo(1, 6);
    }
    expect(
      frames.every((frame, index) => index === 0 || frame.t > (frames[index - 1]?.t ?? 0)),
    ).toBe(true);
  });

  it('returns nothing without duration', () => {
    expect(planReframe(track([]))).toEqual([]);
  });

  it('uses the zoom camera as focus while zoomed', () => {
    const camera: CameraKeyframe[] = [
      { t: 0, scale: 1, cx: 0.5, cy: 0.5 },
      { t: 1, scale: 1.5, cx: 0.9, cy: 0.5 },
      { t: 2, scale: 1, cx: 0.5, cy: 0.5 },
    ];
    const frames = planReframe(track(sweep(0.2, 0.2, 0, 2)), { endTime: 2.5, camera });
    const maximum = Math.max(...frames.map((frame) => frame.cx));
    expect(maximum).toBeGreaterThan(0.6);
  });

  it('supports a square crop', () => {
    const frames = planReframe(track(sweep(0.2, 0.8, 0, 2)), {
      endTime: 2.5,
      targetAspect: 1,
    });
    expect(frames[0]?.w).toBeCloseTo(0.5625, 5);
    expect(frames[0]?.h).toBe(1);
  });

  it('samples between keys and clamps outside the range', () => {
    const frames = planReframe(track(sweep(0.2, 0.8, 0, 2)), { endTime: 3, sampleRate: 10 });
    const middle = sampleReframe(frames, 1.55);
    const first = sampleReframe(frames, -10);
    const last = sampleReframe(frames, 100);
    expect(middle.w).toBeCloseTo(frames[0]?.w ?? 0, 6);
    expect(first.cx).toBeCloseTo(frames[0]?.cx ?? 0, 6);
    expect(last.cx).toBeCloseTo(frames.at(-1)?.cx ?? 0, 6);
  });

  it('converts a keyframe to a crop rectangle', () => {
    const rect = reframeRect({ t: 0, cx: 0.5, cy: 0.5, w: 0.4, h: 0.8 });
    expect(rect.x).toBeCloseTo(0.3, 6);
    expect(rect.y).toBeCloseTo(0.1, 6);
    expect(rect.w).toBe(0.4);
    expect(rect.h).toBe(0.8);
  });
});
