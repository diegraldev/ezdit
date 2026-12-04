import { describe, expect, it } from 'vitest';
import {
  chunkAudio,
  normalizeAudio,
  planChunks,
  resampleLinear,
  resampleTo16k,
  WHISPER_SAMPLE_RATE,
} from './audio';

describe('resampleTo16k', () => {
  it('returns a copy at the target rate', () => {
    const input = new Float32Array([0, 0.5, -0.5]);
    const output = resampleTo16k(input, 16_000);
    expect(Array.from(output)).toEqual([0, 0.5, -0.5]);
    expect(output).not.toBe(input);
  });

  it('scales length by the rate ratio', () => {
    const input = new Float32Array(48_000);
    expect(resampleTo16k(input, 48_000)).toHaveLength(16_000);
    expect(resampleTo16k(input, 44_100)).toHaveLength(17_414);
  });

  it('interpolates between samples', () => {
    const input = new Float32Array([0, 1, 0, -1]);
    const output = resampleLinear(input, 4, 8);
    expect(output).toHaveLength(8);
    expect(output[0]).toBeCloseTo(0);
    expect(output[1]).toBeCloseTo(0.5);
    expect(output[2]).toBeCloseTo(1);
  });

  it('handles empty or invalid input', () => {
    expect(resampleTo16k(new Float32Array(0), 48_000)).toHaveLength(0);
    expect(resampleTo16k(new Float32Array(100), 0)).toHaveLength(0);
    expect(resampleLinear(new Float32Array(100), 16_000, 0)).toHaveLength(0);
  });
});

describe('planChunks', () => {
  it('covers long audio with overlap', () => {
    const chunks = planChunks(65 * WHISPER_SAMPLE_RATE, WHISPER_SAMPLE_RATE, {
      chunkSeconds: 30,
      overlapSeconds: 2,
    });
    expect(chunks.length).toBe(3);
    expect(chunks[0]).toMatchObject({ start: 0, end: 30, offset: 0 });
    expect(chunks[1]?.start).toBe(28);
    expect(chunks[2]?.end).toBe(65);
    expect(chunks[2]?.length).toBeGreaterThan(0);
  });

  it('returns a single chunk for short audio', () => {
    const chunks = planChunks(5 * WHISPER_SAMPLE_RATE, WHISPER_SAMPLE_RATE);
    expect(chunks).toHaveLength(1);
    expect(chunks[0]?.length).toBe(5 * WHISPER_SAMPLE_RATE);
  });

  it('returns nothing for empty audio', () => {
    expect(planChunks(0, 16_000)).toEqual([]);
    expect(planChunks(100, 0)).toEqual([]);
  });

  it('clamps overlap so it cannot swallow a chunk', () => {
    const chunks = planChunks(40 * 16_000, 16_000, { chunkSeconds: 10, overlapSeconds: 20 });
    expect(chunks[1]?.start).toBeGreaterThan(0);
    expect(chunks[1]?.start).toBeLessThan(chunks[0]?.end ?? 0);
  });
});

describe('chunkAudio', () => {
  it('slices the source buffer', () => {
    const audio = new Float32Array(10);
    audio[9] = 1;
    const chunks = chunkAudio(audio, 2, { chunkSeconds: 2, overlapSeconds: 0.5 });
    expect(chunks[0]?.audio[0]).toBe(0);
    expect(chunks[chunks.length - 1]?.audio.at(-1)).toBe(1);
    expect(chunks[0]?.audio).toBeInstanceOf(Float32Array);
  });
});

describe('normalizeAudio', () => {
  it('boosts quiet audio to the target peak', () => {
    const input = new Float32Array([0, 0.25, -0.25]);
    const output = normalizeAudio(input, 0.8);
    expect(Math.max(...output.map(Math.abs))).toBeCloseTo(0.8);
    expect(input[1]).toBe(0.25);
  });

  it('leaves silence and loud audio untouched', () => {
    const silence = new Float32Array(4);
    expect(Array.from(normalizeAudio(silence))).toEqual([0, 0, 0, 0]);
    const loud = new Float32Array([0, 1]);
    expect(Array.from(normalizeAudio(loud))).toEqual([0, 1]);
  });
});
