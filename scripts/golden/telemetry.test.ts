import { describe, test } from 'vitest';
import { fuseTrack, type VisionSample } from '@/engine/telemetry/fuse';
import type { CompanionEvent } from '@/engine/telemetry/protocol';
import { normalizePoint, resolveMonitor } from '@/engine/telemetry/screenMap';
import { click } from './fixtures';
import { golden } from './harness';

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

function relativePath(duration: number, width = 1280, height = 720): CompanionEvent[] {
  const events: CompanionEvent[] = [];
  const step = 0.01;
  for (let t = step; t < duration; t += step) {
    const from = truth(t - step);
    const to = truth(t);
    events.push({
      kind: 'rel',
      t,
      dx: (to.x - from.x) * width * 1.06,
      dy: (to.y - from.y) * height * 1.06,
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

describe('engine/telemetry/fuse golden', () => {
  test('fusion', () => {
    const inputs = [
      ...relativePath(0.6),
      ...click(0.3, 0.35, 0.5).map((event) => ({
        kind: 'down' as const,
        t: event.t,
        button: 'left' as const,
      })),
    ];
    const vision = visionPath(0.6);
    const fused = fuseTrack(inputs, vision, { width: 1280, height: 720 });
    const relativeOnly = fuseTrack(inputs, [], { width: 1280, height: 720 });
    const summarize = (events: typeof fused.events) => ({
      count: events.length,
      first: events.slice(0, 4),
      last: events.slice(-4),
      down: events.find((event) => event.kind === 'down') ?? null,
    });
    golden('telemetry-fuse', [
      {
        name: 'fused',
        input: { duration: 0.6, vision: true, width: 1280, height: 720 },
        output: {
          events: summarize(fused.events),
          stats: fused.stats,
        },
      },
      {
        name: 'relativeOnly',
        input: { duration: 0.6, vision: false, width: 1280, height: 720 },
        output: {
          events: summarize(relativeOnly.events),
          stats: relativeOnly.stats,
        },
      },
      {
        name: 'absolutePoints',
        input: { event: { kind: 'move', t: 0, x: 0.5, y: 0.5 } },
        output: fuseTrack([{ kind: 'move', t: 0, x: 0.5, y: 0.5 }], [], {
          width: 1000,
          height: 500,
        }),
      },
    ]);
  });
});

describe('engine/telemetry/screenMap golden', () => {
  test('screen mapping', () => {
    const monitor = { x: 100, y: 50, width: 1000, height: 500 };
    const displays = [
      { x: 0, y: 0, width: 1920, height: 1080, scale: 1 },
      { x: 1920, y: 0, width: 1280, height: 800, scale: 1 },
    ];
    golden('telemetry-screenMap', [
      {
        name: 'normalizePoint',
        input: {
          monitor,
          points: [
            [100, 50],
            [600, 300],
            [1100, 550],
            [4000, 100],
            [Number.NaN, 100],
          ],
        },
        output: {
          points: [
            [100, 50],
            [600, 300],
            [1100, 550],
            [4000, 100],
            [Number.NaN, 100],
          ].map(([x, y]) => normalizePoint(x as number, y as number, monitor)),
          zeroWidth: normalizePoint(100, 100, { x: 0, y: 0, width: 0, height: 100 }),
        },
      },
      {
        name: 'resolveMonitor',
        input: { displays },
        output: {
          second: resolveMonitor(displays, { width: 1280, height: 800 }),
          first: resolveMonitor(displays, { width: 1920, height: 1080 }),
          retina: resolveMonitor([{ x: 0, y: 0, width: 1440, height: 900, scale: 2 }], {
            width: 2880,
            height: 1800,
          }),
          empty: resolveMonitor([], { width: 800, height: 600 }),
          noSurface: [resolveMonitor([], null), resolveMonitor(displays.slice(1), null)],
        },
      },
    ]);
  });
});
