import { describe, expect, it } from 'vitest';
import type { MouseButton, TelemetryEvent, TelemetryTrack } from '../telemetry/types';
import { cameraAt, planAutoZoom, sampleCameraAt } from './autoZoom';
import type { ZoomSegment } from './types';

function track(events: TelemetryEvent[]): TelemetryTrack {
  return {
    version: 1,
    source: 'tab',
    width: 1920,
    height: 1080,
    events: [...events].sort((a, b) => a.t - b.t),
  };
}

function click(t: number, x: number, y: number, button: MouseButton = 'left'): TelemetryEvent[] {
  return [
    { kind: 'down', t, x, y, button },
    { kind: 'up', t: t + 0.08, x, y, button },
  ];
}

function drag(t: number, fromX: number, fromY: number, toX: number, toY: number): TelemetryEvent[] {
  return [
    { kind: 'down', t, x: fromX, y: fromY, button: 'left' },
    { kind: 'move', t: t + 0.1, x: (fromX + toX) / 2, y: (fromY + toY) / 2 },
    { kind: 'up', t: t + 0.2, x: toX, y: toY, button: 'left' },
  ];
}

describe('planAutoZoom', () => {
  it('returns an empty plan without clicks', () => {
    const plan = planAutoZoom(track([]));
    expect(plan.segments).toEqual([]);
    expect(plan.keyframes).toEqual([]);
    expect(plan.duration).toBe(0);
  });

  it('zooms around a click and returns to 1:1', () => {
    const plan = planAutoZoom(track(click(2, 0.5, 0.5)));
    expect(plan.segments).toHaveLength(1);
    const segment = plan.segments[0];
    if (!segment) throw new Error('missing segment');
    expect(segment.clicks).toBe(1);
    expect(segment.scale).toBeCloseTo(1.8, 5);
    expect(segment.start).toBeCloseTo(1, 5);
    expect(segment.end).toBeCloseTo(3, 5);
    expect(segment.rampIn).toBeCloseTo(1, 5);
    expect(segment.rampOut).toBeCloseTo(1, 5);
    expect(plan.keyframes.length).toBeGreaterThan(20);

    const maxScale = Math.max(...plan.keyframes.map((frame) => frame.scale));
    expect(maxScale).toBeGreaterThan(1.7);
    expect(plan.keyframes.at(-1)?.scale).toBeCloseTo(1, 1);

    const pose = sampleCameraAt(plan.keyframes, (segment.start + segment.end) / 2);
    expect(pose.scale).toBeCloseTo(1.8, 1);
    expect(pose.cx).toBeCloseTo(0.5, 2);
    expect(
      plan.keyframes.every(
        (frame, index) => index === 0 || frame.t > (plan.keyframes[index - 1]?.t ?? 0),
      ),
    ).toBe(true);
  });

  it('lands at full zoom on the click instead of after it', () => {
    const plan = planAutoZoom(track(click(3, 0.5, 0.5)));
    const segment = plan.segments[0];
    if (!segment) throw new Error('missing segment');
    const before = cameraAt(plan.segments, undefined, segment.start);
    const onClick = cameraAt(plan.segments, undefined, 3);
    const after = cameraAt(plan.segments, undefined, segment.end);
    expect(before.scale).toBeCloseTo(1, 5);
    expect(onClick.scale).toBeCloseTo(segment.scale, 5);
    expect(onClick.cx).toBeCloseTo(0.5, 5);
    expect(onClick.cy).toBeCloseTo(0.5, 5);
    expect(after.scale).toBeCloseTo(1, 5);
  });

  it('keeps the camera on the click while the smoothed pointer is still moving', () => {
    const source = track([...sweep(0.1, 0.9, 0, 3), ...click(2, 0.55, 0.45)]);
    const plan = planAutoZoom(source);
    const segment = plan.segments[0];
    if (!segment) throw new Error('missing segment');
    const onClick = cameraAt(plan.segments, source, 2);
    expect(onClick.scale).toBeCloseTo(segment.scale, 5);
    expect(onClick.cx).toBeCloseTo(segment.focus.x, 5);
    expect(onClick.cy).toBeCloseTo(segment.focus.y, 5);
  });

  it('honours a custom lead and tail', () => {
    const plan = planAutoZoom(track(click(4, 0.5, 0.5)), { leadIn: 0.5, tail: 2 });
    const segment = plan.segments[0];
    if (!segment) throw new Error('missing segment');
    expect(segment.start).toBeCloseTo(3.5, 5);
    expect(segment.end).toBeCloseTo(6, 5);
    expect(segment.rampIn).toBeCloseTo(0.5, 5);
    expect(segment.rampOut).toBeCloseTo(2, 5);
    expect(cameraAt(plan.segments, undefined, 4).scale).toBeCloseTo(segment.scale, 5);
    expect(cameraAt(plan.segments, undefined, 6).scale).toBeCloseTo(1, 5);
  });

  it('groups nearby clicks into one shot', () => {
    const plan = planAutoZoom(track([...click(2, 0.48, 0.5), ...click(4.4, 0.52, 0.52)]));
    expect(plan.segments).toHaveLength(1);
    expect(plan.segments[0]?.clicks).toBe(2);
  });

  it('creates separate zooms for far-apart bursts', () => {
    const plan = planAutoZoom(track([...click(2, 0.3, 0.4), ...click(12, 0.7, 0.6)]), {
      endTime: 20,
    });
    expect(plan.segments).toHaveLength(2);
    expect(plan.segments[0]?.clicks).toBe(1);
    expect(plan.segments[1]?.clicks).toBe(1);
  });

  it('picks the shallowest auto depth that fits the click bbox', () => {
    const plan = planAutoZoom(track([...click(2, 0.2, 0.5), ...click(3, 0.8, 0.5)]));
    expect(plan.segments[0]?.scale).toBeCloseTo(1.25, 5);
  });

  it('splits a shot when the click bbox no longer fits', () => {
    const plan = planAutoZoom(track([...click(2, 0.05, 0.5), ...click(3.4, 0.95, 0.5)]), {
      endTime: 10,
      clusterGap: 3,
      minHold: 0.2,
      tail: 0.1,
      wideGap: 0,
    });
    expect(plan.segments.length).toBeGreaterThanOrEqual(2);
  });

  it('chains close zooms instead of zooming out', () => {
    const plan = planAutoZoom(track([...click(2, 0.3, 0.5), ...click(5.5, 0.7, 0.5)]), {
      endTime: 10,
    });
    expect(plan.segments).toHaveLength(1);
    let minimum = Number.POSITIVE_INFINITY;
    for (let t = 2.2; t <= 5.8; t += 0.1) {
      minimum = Math.min(minimum, sampleCameraAt(plan.keyframes, t).scale);
    }
    expect(minimum).toBeGreaterThan(1.2);
  });

  it('drops a trailing Stop-button click when a duration is known', () => {
    const plan = planAutoZoom(track([...click(4.6, 0.5, 0.5)]), {
      endTime: 5,
      stopGuard: 1,
    });
    expect(plan.segments).toEqual([]);
  });

  it('drops drags that look like slider presses', () => {
    const plan = planAutoZoom(track(drag(2, 0.2, 0.2, 0.6, 0.6)));
    expect(plan.segments).toEqual([]);
  });

  it('keeps the zoomed viewport inside the frame', () => {
    const plan = planAutoZoom(track([...click(2, 0.04, 0.03)]), { endTime: 10 });
    for (const frame of plan.keyframes) {
      const half = 0.5 / frame.scale;
      expect(frame.cx).toBeGreaterThanOrEqual(half - 1e-6);
      expect(frame.cx).toBeLessThanOrEqual(1 - half + 1e-6);
      expect(frame.cy).toBeGreaterThanOrEqual(half - 1e-6);
      expect(frame.cy).toBeLessThanOrEqual(1 - half + 1e-6);
    }
  });

  it('is deterministic', () => {
    const events = track([...click(2, 0.25, 0.4), ...click(9, 0.7, 0.6)]);
    expect(planAutoZoom(events)).toEqual(planAutoZoom(events));
  });

  it('samples identity before and after the camera track', () => {
    const empty = sampleCameraAt([], 5);
    expect(empty).toEqual({ scale: 1, cx: 0.5, cy: 0.5 });

    const plan = planAutoZoom(track(click(2, 0.5, 0.5)));
    const before = sampleCameraAt(plan.keyframes, -1);
    expect(before.scale).toBeCloseTo(1, 1);
    const after = sampleCameraAt(plan.keyframes, 100);
    expect(after.scale).toBeCloseTo(1, 1);
  });
});

function sweep(fromX: number, toX: number, from: number, to: number): TelemetryEvent[] {
  const events: TelemetryEvent[] = [];
  for (let index = 0; index <= 120; index += 1) {
    const progress = index / 120;
    events.push({
      kind: 'move',
      t: from + (to - from) * progress,
      x: fromX + (toX - fromX) * progress,
      y: 0.5,
    });
  }
  return events;
}

describe('cameraAt', () => {
  const fixed: ZoomSegment = {
    id: 'z',
    start: 2,
    end: 6,
    scale: 1.6,
    focus: { mode: 'fixed', x: 0.3, y: 0.4 },
    ease: 'linear',
  };
  const auto: ZoomSegment = {
    id: 'a',
    start: 2,
    end: 7,
    scale: 1.5,
    focus: { mode: 'auto', x: 0.5, y: 0.5 },
  };

  it('honours a fixed focus', () => {
    const source = track(sweep(0.9, 0.9, 0, 7));
    const middle = cameraAt([fixed], source, 4);
    expect(middle.scale).toBeCloseTo(1.6, 5);
    expect(middle.cx).toBeCloseTo(0.3125, 5);
    expect(middle.cy).toBeCloseTo(0.4, 5);
    expect(middle.velocity).toBe(0);
  });

  it('follows the cursor in auto mode', () => {
    const source = track(sweep(0.1, 0.9, 0, 7));
    const late = cameraAt([auto], source, 5.5);
    expect(late.cx).toBeGreaterThan(0.6);
    expect(late.velocity).toBeGreaterThan(0);
    const anchored = cameraAt([auto], source, 2.01);
    expect(anchored.cx).toBeCloseTo(0.5, 1);
  });

  it('is identity outside a block and at its edges', () => {
    const source = track(sweep(0.5, 0.5, 0, 7));
    expect(cameraAt([fixed], source, 1.9).scale).toBe(1);
    expect(cameraAt([fixed], source, 2).scale).toBeCloseTo(1, 5);
    expect(cameraAt([fixed], source, 6).scale).toBe(1);
  });

  it('ramps spotlight intensity with the zoom envelope', () => {
    const source = track(sweep(0.5, 0.6, 0, 7));
    const spotlighted: ZoomSegment = {
      ...auto,
      ease: 'linear',
      spotlight: { enabled: true, dim: 0.8, radius: 0.4, feather: 0.2 },
    };
    const middle = cameraAt([spotlighted], source, 4.5);
    expect(middle.spotlight.intensity).toBeCloseTo(0.8, 5);
    expect(middle.spotlight.radius).toBe(0.4);
    expect(middle.spotlight.feather).toBe(0.2);
    const edge = cameraAt([spotlighted], source, 2.1);
    expect(edge.spotlight.intensity).toBeGreaterThan(0);
    expect(edge.spotlight.intensity).toBeLessThan(0.8);
    expect(cameraAt([spotlighted], source, 1).spotlight.intensity).toBe(0);
  });

  it('reuses the output state when requested', () => {
    const source = track(sweep(0.5, 0.5, 0, 4));
    const state = cameraAt([fixed], source, 4);
    expect(cameraAt([fixed], source, 4, { out: state })).toBe(state);
  });

  it('picks the strongest block when edits overlap', () => {
    const source = track(sweep(0.5, 0.5, 0, 7));
    const strong: ZoomSegment = { ...fixed, id: 'strong', scale: 1.9 };
    const result = cameraAt([fixed, strong], source, 4);
    expect(result.scale).toBeCloseTo(1.9, 5);
  });
});
