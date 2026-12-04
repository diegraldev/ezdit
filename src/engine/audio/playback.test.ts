import { describe, expect, it } from 'vitest';
import {
  AudioBufferCache,
  audioCacheKey,
  type GainAutomation,
  scheduleGainEnvelope,
} from './playback';
import type { GainPoint } from './schedule';

interface AutomationCall {
  kind: 'cancel' | 'set' | 'ramp';
  value: number;
  time: number;
}

function fakeParam(): { param: GainAutomation; calls: AutomationCall[] } {
  const calls: AutomationCall[] = [];
  const param: GainAutomation = {
    cancelScheduledValues(startTime) {
      calls.push({ kind: 'cancel', value: 0, time: startTime });
    },
    setValueAtTime(value, startTime) {
      calls.push({ kind: 'set', value, time: startTime });
    },
    linearRampToValueAtTime(value, endTime) {
      calls.push({ kind: 'ramp', value, time: endTime });
    },
  };
  return { param, calls };
}

function fakeBuffer(seconds: number, channels = 2): AudioBuffer {
  return {
    duration: seconds,
    length: Math.round(seconds * 48_000),
    numberOfChannels: channels,
    sampleRate: 48_000,
  } as unknown as AudioBuffer;
}

const envelope: GainPoint[] = [
  { time: 0, gain: 0 },
  { time: 1, gain: 0.5 },
  { time: 2, gain: 1 },
];

describe('scheduleGainEnvelope', () => {
  it('anchors the envelope at the scheduled context time', () => {
    const { param, calls } = fakeParam();

    scheduleGainEnvelope(param, envelope, 10);

    expect(calls).toEqual([
      { kind: 'cancel', value: 0, time: 10 },
      { kind: 'set', value: 0, time: 10 },
      { kind: 'ramp', value: 0.5, time: 11 },
      { kind: 'ramp', value: 1, time: 12 },
    ]);
  });

  it('skips the part of the envelope already elapsed', () => {
    const { param, calls } = fakeParam();

    scheduleGainEnvelope(param, envelope, 10, 0.5);

    expect(calls).toEqual([
      { kind: 'cancel', value: 0, time: 10 },
      { kind: 'set', value: 0.25, time: 10 },
      { kind: 'ramp', value: 0.5, time: 10.5 },
      { kind: 'ramp', value: 1, time: 11.5 },
    ]);
  });

  it('keeps the last value when the offset is past the end', () => {
    const { param, calls } = fakeParam();

    scheduleGainEnvelope(param, envelope, 10, 5);

    expect(calls).toEqual([
      { kind: 'cancel', value: 0, time: 10 },
      { kind: 'set', value: 1, time: 10 },
    ]);
  });

  it('does nothing for an empty envelope', () => {
    const { param, calls } = fakeParam();

    scheduleGainEnvelope(param, [], 10);

    expect(calls).toEqual([]);
  });
});

describe('AudioBufferCache', () => {
  it('keeps recently used buffers and evicts the oldest', () => {
    const cache = new AudioBufferCache(2, 10_000_000);
    const first = fakeBuffer(1);
    const second = fakeBuffer(1);
    const third = fakeBuffer(1);

    cache.set('a', first);
    cache.set('b', second);
    expect(cache.size).toBe(2);

    expect(cache.get('a')).toBe(first);
    cache.set('c', third);

    expect(cache.get('a')).toBe(first);
    expect(cache.get('b')).toBeUndefined();
    expect(cache.get('c')).toBe(third);
    expect(cache.size).toBe(2);
  });

  it('respects the byte budget', () => {
    const cache = new AudioBufferCache(10, 500_000);

    cache.set('a', fakeBuffer(1));
    expect(cache.byteLength).toBe(384_000);
    cache.set('b', fakeBuffer(1));

    expect(cache.get('a')).toBeUndefined();
    expect(cache.get('b')).toBeDefined();
    expect(cache.byteLength).toBe(384_000);
  });

  it('replaces an existing entry without leaking bytes', () => {
    const cache = new AudioBufferCache();

    cache.set('a', fakeBuffer(1));
    cache.set('a', fakeBuffer(2));

    expect(cache.size).toBe(1);
    expect(cache.byteLength).toBe(768_000);
  });

  it('clears every entry', () => {
    const cache = new AudioBufferCache();
    cache.set('a', fakeBuffer(1));
    cache.clear();

    expect(cache.size).toBe(0);
    expect(cache.byteLength).toBe(0);
    expect(cache.get('a')).toBeUndefined();
  });
});

describe('audioCacheKey', () => {
  it('separates source windows of the same asset', () => {
    expect(audioCacheKey('asset', 1, 2)).not.toBe(audioCacheKey('asset', 1, 2.5));
    expect(audioCacheKey('asset', 1.0004, 2)).toBe(audioCacheKey('asset', 1, 2));
  });
});
