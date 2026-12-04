import { describe, expect, it } from 'vitest';

import { fuseTrack, type VisionSample } from './fuse';
import type { CompanionEvent } from './protocol';

const WIDTH = 1280;
const HEIGHT = 720;

function mulberry32(seed: number): () => number {
  let state = seed;
  return () => {
    state |= 0;
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function truth(t: number): { x: number; y: number } {
  return { x: 0.2 + 0.05 * t, y: 0.35 + 0.028 * t };
}

/** Relative deltas with a 6% scale bias, as unaccelerated evdev counts have. */
function relativePath(duration: number): CompanionEvent[] {
  const events: CompanionEvent[] = [];
  const step = 0.008;
  for (let t = step; t < duration; t += step) {
    const from = truth(t - step);
    const to = truth(t);
    events.push({
      kind: 'rel',
      t,
      dx: (to.x - from.x) * WIDTH * 1.06,
      dy: (to.y - from.y) * HEIGHT * 1.06,
    });
  }
  return events;
}

function visionPath(duration: number, seed = 7, noise = 0.003): VisionSample[] {
  const random = mulberry32(seed);
  const samples: VisionSample[] = [];
  for (let t = 0; t < duration; t += 1 / 30) {
    const point = truth(t);
    samples.push({
      t,
      x: point.x + (random() - 0.5) * noise,
      y: point.y + (random() - 0.5) * noise,
      confidence: 0.9,
      shape: 'arrow',
    });
  }
  return samples;
}

function clickAt(t: number): CompanionEvent[] {
  return [
    { kind: 'down', t, button: 'left' },
    { kind: 'up', t: t + 0.06, button: 'left' },
  ];
}

describe('fuseTrack', () => {
  it('corrects dead-reckoning drift with vision and lands clicks accurately', () => {
    const inputs = [...relativePath(10), ...clickAt(6)];
    const vision = visionPath(10);
    const fused = fuseTrack(inputs, vision, { width: WIDTH, height: HEIGHT });
    const down = fused.events.find((event) => event.kind === 'down');
    expect(down).toBeDefined();
    if (down?.kind !== 'down') return;
    const expected = truth(6);
    const fusedError = Math.hypot(down.x - expected.x, down.y - expected.y);

    const relOnly = fuseTrack(inputs, [], { width: WIDTH, height: HEIGHT });
    const relDown = relOnly.events.find((event) => event.kind === 'down');
    expect(relDown).toBeDefined();
    if (relDown?.kind !== 'down') return;
    const relError = Math.hypot(relDown.x - expected.x, relDown.y - expected.y);

    expect(relError).toBeGreaterThan(0.01);
    expect(fusedError).toBeLessThan(0.006);
    expect(fusedError).toBeLessThan(relError * 0.5);
    expect(fused.stats.visionCoverage).toBe(1);
    expect(fused.stats.relativeEvents).toBe(inputs.filter((input) => input.kind === 'rel').length);
  });

  it('tracks the true path better than relative deltas alone', () => {
    const inputs = relativePath(8);
    const truthAt = new Map<number, { x: number; y: number }>();
    for (const input of inputs) truthAt.set(input.t, truth(input.t));

    const fused = fuseTrack(inputs, visionPath(8), { width: WIDTH, height: HEIGHT });
    const relOnly = fuseTrack(inputs, [], { width: WIDTH, height: HEIGHT });
    const error = (events: typeof fused.events): number => {
      let total = 0;
      let count = 0;
      for (const event of events) {
        if (event.kind !== 'move') continue;
        const target = truthAt.get(event.t);
        if (!target) continue;
        total += Math.hypot(event.x - target.x, event.y - target.y);
        count += 1;
      }
      return count > 0 ? total / count : Number.POSITIVE_INFINITY;
    };
    expect(error(fused.events)).toBeLessThan(error(relOnly.events));
    expect(error(fused.events)).toBeLessThan(0.01);
  });

  it('keeps keys, wheel and cursor shapes in order', () => {
    const inputs: CompanionEvent[] = [
      { kind: 'move', t: 0, x: 500, y: 400 },
      {
        kind: 'key',
        t: 0.2,
        key: 'a',
        code: 'KeyA',
        modifiers: { ctrl: false, shift: false, alt: false, meta: false },
        down: true,
      },
      { kind: 'wheel', t: 0.3, dx: 0, dy: -1, x: 500, y: 400 },
      { kind: 'down', t: 0.4, button: 'right', x: 500, y: 400 },
    ];
    const vision: VisionSample[] = [
      { t: 0.31, x: 0.4, y: 0.5, confidence: 0.8, shape: 'pointer' },
      { t: 0.32, x: 0.41, y: 0.5, confidence: 0.8, shape: 'pointer' },
    ];
    const fused = fuseTrack(inputs, vision, {
      width: 1000,
      height: 500,
      monitor: { x: 0, y: 0, width: 1000, height: 500 },
    });
    const keys = fused.events.filter((event) => event.kind === 'key');
    const wheels = fused.events.filter((event) => event.kind === 'wheel');
    const cursors = fused.events.filter((event) => event.kind === 'cursor');
    expect(keys).toHaveLength(1);
    expect(wheels).toHaveLength(1);
    expect(cursors).toHaveLength(1);
    expect(cursors[0]?.shape).toBe('pointer');
    for (let index = 1; index < fused.events.length; index += 1) {
      const previous = fused.events[index - 1];
      const current = fused.events[index];
      if (previous && current) expect(current.t).toBeGreaterThanOrEqual(previous.t);
    }
  });

  it('drops clicks outside the captured monitor', () => {
    const inputs: CompanionEvent[] = [
      { kind: 'move', t: 0, x: 500, y: 250 },
      { kind: 'down', t: 0.1, button: 'left', x: 4000, y: 250 },
      { kind: 'down', t: 0.2, button: 'left', x: 500, y: 250 },
    ];
    const fused = fuseTrack(inputs, [], {
      width: 1000,
      height: 500,
      monitor: { x: 0, y: 0, width: 1000, height: 500 },
    });
    const downs = fused.events.filter((event) => event.kind === 'down');
    expect(downs).toHaveLength(1);
    expect(downs[0]?.t).toBeCloseTo(0.2, 6);
  });

  it('falls back to dead reckoning when vision is stale', () => {
    const inputs: CompanionEvent[] = [...relativePath(3), { kind: 'down', t: 3.5, button: 'left' }];
    const fused = fuseTrack(inputs, visionPath(1), { width: WIDTH, height: HEIGHT });
    const down = fused.events.find((event) => event.kind === 'down');
    expect(down).toBeDefined();
    if (down?.kind !== 'down') return;
    expect(Number.isFinite(down.x)).toBe(true);
    expect(down.x).toBeGreaterThan(0.2);
    expect(down.x).toBeLessThan(1);
    expect(fused.stats.visionCoverage).toBe(0);
  });

  it('ignores low-confidence vision', () => {
    const inputs = relativePath(2);
    const noisy: VisionSample[] = visionPath(2).map((sample) => ({ ...sample, confidence: 0.1 }));
    const fused = fuseTrack(inputs, noisy, {
      width: WIDTH,
      height: HEIGHT,
      confidenceFloor: 0.4,
    });
    expect(fused.stats.visionSamples).toBe(0);
  });
});
