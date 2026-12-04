import { describe, expect, it } from 'vitest';
import type { TelemetryEvent, TelemetryTrack } from '../telemetry/types';
import {
  createSpeedMap,
  detectSpeechRanges,
  planIdleSpeedup,
  planSpeedSegments,
} from './idleSpeedup';
import type { SpeedSegment } from './types';

function track(events: TelemetryEvent[]): TelemetryTrack {
  return {
    version: 1,
    source: 'tab',
    width: 1920,
    height: 1080,
    events: [...events].sort((a, b) => a.t - b.t),
  };
}

function moves(times: number[]): TelemetryEvent[] {
  return times.map((t, index) => ({ kind: 'move', t, x: 0.3 + index * 0.01, y: 0.4 }));
}

function audioOf(bursts: readonly (readonly [number, number])[], duration: number): Float32Array {
  const sampleRate = 1000;
  const samples = new Float32Array(Math.round(duration * sampleRate));
  for (const [start, end] of bursts) {
    for (
      let index = Math.round(start * sampleRate);
      index < Math.round(end * sampleRate);
      index += 1
    ) {
      samples[index] = 0.5;
    }
  }
  return samples;
}

describe('detectSpeechRanges', () => {
  it('finds an energy burst in silence', () => {
    const ranges = detectSpeechRanges(audioOf([[1, 1.5]], 3), 1000, {
      minSpeech: 0.2,
      minSilence: 0.2,
    });
    expect(ranges).toHaveLength(1);
    const range = ranges[0];
    expect(range?.start ?? 0).toBeLessThan(1.15);
    expect(range?.end ?? 0).toBeGreaterThan(1.4);
  });

  it('returns nothing for silence', () => {
    expect(detectSpeechRanges(new Float32Array(3000), 1000)).toEqual([]);
  });

  it('accepts an AudioBuffer-like object', () => {
    const samples = audioOf([[0.5, 1]], 2);
    const ranges = detectSpeechRanges({
      sampleRate: 1000,
      getChannelData: () => samples,
    });
    expect(ranges.length).toBe(1);
  });

  it('merges a small gap between two bursts', () => {
    const ranges = detectSpeechRanges(
      audioOf(
        [
          [1, 1.3],
          [1.5, 1.8],
        ],
        3,
      ),
      1000,
      {
        minSpeech: 0.2,
        minSilence: 0.15,
        mergeGap: 0.3,
      },
    );
    expect(ranges).toHaveLength(1);
  });
});

describe('planSpeedSegments', () => {
  const events = track([
    ...moves([0, 0.5, 1, 6, 6.5]),
    {
      kind: 'key',
      t: 6.2,
      key: 'a',
      code: 'KeyA',
      modifiers: { ctrl: false, shift: false, alt: false, meta: false },
      down: true,
    },
  ]);

  it('speeds up the idle gap between activity bursts', () => {
    const segments = planSpeedSegments(events, { endTime: 8 });
    expect(segments).toHaveLength(1);
    const segment = segments[0];
    expect(segment?.start).toBeCloseTo(1.25, 5);
    expect(segment?.end).toBeCloseTo(5.75, 5);
    expect(segment?.speed).toBe(6);
    expect(segment?.rampIn).toBeGreaterThan(0);
    expect(segment?.rampIn).toBeCloseTo(segment?.rampOut ?? -1, 5);
  });

  it('does not speed through speech', () => {
    const segments = planSpeedSegments(events, { endTime: 8, speech: [[1, 6]] });
    expect(segments).toEqual([]);
  });

  it('ignores gaps shorter than the minimum', () => {
    const short = track([...moves([0, 0.5]), ...moves([2, 2.5])]);
    expect(planSpeedSegments(short, { endTime: 3, minInactive: 2 })).toEqual([]);
  });

  it('uses the VAD when no speech ranges are supplied', () => {
    const map = planIdleSpeedup(events, {
      endTime: 8,
      audio: audioOf([[2, 5]], 8),
      audioSampleRate: 1000,
    });
    expect(map.segments).toEqual([]);
  });

  it('scales the speed with the gap length', () => {
    const long = track([...moves([0]), ...moves([20])]);
    const segments = planSpeedSegments(long, { endTime: 24, edgeGuard: 0.4 });
    expect(segments[0]?.speed).toBe(8);
  });
});

describe('createSpeedMap', () => {
  it('is the identity without segments', () => {
    const map = createSpeedMap([], 10);
    expect(map.outputDuration).toBe(10);
    expect(map.sourceToOutput(3)).toBe(3);
    expect(map.outputToSource(3)).toBeCloseTo(3, 6);
    expect(map.speedAt(5)).toBe(1);
  });

  it('maps a flat speed-up exactly', () => {
    const segments: SpeedSegment[] = [
      { id: 'a', start: 2, end: 4, speed: 2, rampIn: 0, rampOut: 0 },
    ];
    const map = createSpeedMap(segments, 6);
    expect(map.outputDuration).toBeCloseTo(5, 6);
    expect(map.sourceToOutput(2)).toBeCloseTo(2, 6);
    expect(map.sourceToOutput(3)).toBeCloseTo(2.5, 6);
    expect(map.sourceToOutput(4)).toBeCloseTo(3, 6);
    expect(map.sourceToOutput(5)).toBeCloseTo(4, 6);
    expect(map.sourceToOutput(6)).toBeCloseTo(5, 6);
    expect(map.outputToSource(4)).toBeCloseTo(5, 6);
    expect(map.outputToSource(5)).toBeCloseTo(6, 6);
    expect(map.speedAt(3)).toBe(2);
    expect(map.speedAt(1)).toBe(1);
  });

  it('stays monotonic and round-trips with eased ramps', () => {
    const segments: SpeedSegment[] = [
      { id: 'a', start: 2, end: 6, speed: 4, rampIn: 0.5, rampOut: 0.5 },
    ];
    const map = createSpeedMap(segments, 8);
    expect(map.outputDuration).toBeGreaterThan(4);
    expect(map.outputDuration).toBeLessThan(6);

    let previous = -1;
    for (let t = 0; t <= 8; t += 0.05) {
      const output = map.sourceToOutput(t);
      expect(output).toBeGreaterThanOrEqual(previous);
      previous = output;
    }
    for (let t = 0; t <= 8; t += 0.25) {
      const roundTrip = map.outputToSource(map.sourceToOutput(t));
      expect(roundTrip).toBeCloseTo(t, 4);
    }
    expect(map.speedAt(2.25)).toBeGreaterThan(1);
    expect(map.speedAt(2.25)).toBeLessThan(4);
    expect(map.speedAt(4)).toBeCloseTo(4, 6);
    expect(map.speedAt(5.9)).toBeGreaterThan(1);
    expect(map.speedAt(5.9)).toBeLessThan(4);
  });

  it('clips overlapping segments instead of double-compressing', () => {
    const segments: SpeedSegment[] = [
      { id: 'a', start: 2, end: 6, speed: 2, rampIn: 0, rampOut: 0 },
      { id: 'b', start: 5, end: 8, speed: 2, rampIn: 0, rampOut: 0 },
    ];
    const map = createSpeedMap(segments, 8);
    expect(map.segments).toHaveLength(2);
    expect(map.segments[1]?.start).toBeCloseTo(6, 6);
    expect(map.sourceToOutput(8)).toBeCloseTo(5, 6);
  });
});
