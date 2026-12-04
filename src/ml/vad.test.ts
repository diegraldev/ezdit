import { describe, expect, it } from 'vitest';
import { detectIdle, detectSpeech } from './vad';

const SR = 16_000;

function tone(durationSeconds: number, amplitude = 0.3, frequency = 220, sampleRate = SR) {
  const length = Math.round(durationSeconds * sampleRate);
  const data = new Float32Array(length);
  for (let index = 0; index < length; index += 1) {
    data[index] = Math.sin((2 * Math.PI * frequency * index) / sampleRate) * amplitude;
  }
  return data;
}

function silence(durationSeconds: number, sampleRate = SR) {
  return new Float32Array(Math.round(durationSeconds * sampleRate));
}

function noise(durationSeconds: number, amplitude: number, sampleRate = SR) {
  const length = Math.round(durationSeconds * sampleRate);
  const data = new Float32Array(length);
  let seed = 123456789;
  for (let index = 0; index < length; index += 1) {
    seed = (seed * 1103515245 + 12345) % 2147483648;
    data[index] = ((seed / 2147483648) * 2 - 1) * amplitude;
  }
  return data;
}

function concat(...parts: Float32Array[]): Float32Array {
  const output = new Float32Array(parts.reduce((total, part) => total + part.length, 0));
  let offset = 0;
  for (const part of parts) {
    output.set(part, offset);
    offset += part.length;
  }
  return output;
}

describe('detectSpeech', () => {
  it('returns no segments for silence', () => {
    expect(detectSpeech(silence(2), SR)).toEqual([]);
  });

  it('returns no segments for low-level noise', () => {
    expect(detectSpeech(noise(2, 0.001), SR)).toEqual([]);
  });

  it('finds two spoken phrases separated by a pause', () => {
    const audio = concat(silence(0.3), tone(0.5), silence(0.6), tone(0.4), silence(0.3));
    const ranges = detectSpeech(audio, SR);
    expect(ranges).toHaveLength(2);
    const [first, second] = ranges;
    expect(first?.[0]).toBeLessThan(0.3);
    expect(first?.[1]).toBeGreaterThan(0.75);
    expect(first?.[1]).toBeLessThan(1.05);
    expect(second?.[0]).toBeGreaterThan(1.15);
    expect(second?.[0]).toBeLessThan(1.45);
    expect(second?.[1]).toBeGreaterThan(1.75);
    expect(second?.[1]).toBeLessThan(2);
  });

  it('treats padded ranges as sorted and non-overlapping', () => {
    const audio = concat(tone(0.4), silence(0.3), tone(0.4));
    const ranges = detectSpeech(audio, SR);
    expect(ranges.length).toBeGreaterThanOrEqual(1);
    for (let index = 1; index < ranges.length; index += 1) {
      expect(ranges[index]?.[0]).toBeGreaterThanOrEqual(ranges[index - 1]?.[1] ?? 0);
    }
  });

  it('drops very short blips', () => {
    const audio = concat(silence(0.2), tone(0.05), silence(0.5));
    expect(detectSpeech(audio, SR)).toEqual([]);
  });

  it('merges phrases separated by less than the minimum gap', () => {
    const audio = concat(silence(0.2), tone(0.4), silence(0.25), tone(0.4), silence(0.2));
    expect(detectSpeech(audio, SR)).toHaveLength(1);
  });

  it('works at other sample rates', () => {
    const audio = concat(silence(0.2, 48_000), tone(0.5, 0.3, 180, 48_000), silence(0.2, 48_000));
    const ranges = detectSpeech(audio, 48_000);
    expect(ranges).toHaveLength(1);
    expect(ranges[0]?.[1]).toBeGreaterThan(0.5);
  });

  it('handles invalid input', () => {
    expect(detectSpeech(new Float32Array(0), SR)).toEqual([]);
    expect(detectSpeech(tone(1), 0)).toEqual([]);
    expect(detectSpeech(tone(1), Number.NaN)).toEqual([]);
  });
});

describe('detectIdle', () => {
  it('returns the gaps between speech', () => {
    const audio = concat(silence(0.3), tone(0.4), silence(0.6), tone(0.4), silence(0.3));
    const idle = detectIdle(audio, SR, { paddingMs: 0, minIdleMs: 200 });
    expect(idle).toHaveLength(3);
    expect(idle[0]?.[0]).toBe(0);
    expect(idle[0]?.[1]).toBeCloseTo(0.3, 1);
    expect(idle[1]?.[0]).toBeCloseTo(0.7, 1);
    expect(idle[1]?.[1]).toBeCloseTo(1.3, 1);
    expect(idle[2]?.[0]).toBeCloseTo(1.7, 1);
    expect(idle[2]?.[1]).toBeCloseTo(2, 1);
  });

  it('returns nothing for an invalid or fully spoken clip', () => {
    expect(detectIdle(new Float32Array(0), SR)).toEqual([]);
    const spoken = concat(tone(0.5), tone(0.5));
    expect(detectIdle(spoken, SR, { minIdleMs: 100 })).toEqual([]);
  });
});
