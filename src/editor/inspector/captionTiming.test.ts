import { describe, expect, it } from 'vitest';
import type { Caption } from '@/state/schema';
import { MAX_CAPTION_DURATION, MIN_CAPTION_DURATION, retimeCaption } from './captionTiming';

function caption(overrides: Partial<Caption> = {}): Caption {
  return {
    id: 'caption',
    start: 2,
    end: 6,
    text: 'ship faster',
    words: [
      { text: 'ship', start: 2, end: 3.5 },
      { text: 'faster', start: 3.8, end: 6 },
    ],
    ...overrides,
  };
}

describe('retimeCaption', () => {
  it('scales word timings with the block', () => {
    const next = retimeCaption(caption(), 4, 12);
    expect(next.start).toBe(4);
    expect(next.end).toBe(12);
    expect(next.words[0]).toEqual({ text: 'ship', start: 4, end: 7 });
    expect(next.words[1]?.start).toBeCloseTo(7.6);
    expect(next.words[1]?.end).toBe(12);
  });

  it('keeps an unchanged caption identity-stable', () => {
    const source = caption();
    expect(retimeCaption(source, 2, 6)).toBe(source);
  });

  it('enforces a minimum duration when start passes end', () => {
    const next = retimeCaption(caption(), 9, 1);
    expect(next.start).toBe(9);
    expect(next.end).toBe(9 + MIN_CAPTION_DURATION);
    expect(next.words.every((word) => word.start >= 9 && word.end <= next.end)).toBe(true);
  });

  it('clamps the block to a sane maximum and never starts before zero', () => {
    const next = retimeCaption(caption(), -5, 500);
    expect(next.start).toBe(0);
    expect(next.end).toBe(MAX_CAPTION_DURATION);
  });

  it('spreads words evenly when the source block had no duration', () => {
    const flat = caption({
      start: 3,
      end: 3,
      words: [
        { text: 'a', start: 3, end: 3 },
        { text: 'b', start: 3, end: 3 },
      ],
    });
    const next = retimeCaption(flat, 3, 5);
    expect(next.words.map((word) => word.start)).toEqual([3, 4]);
    expect(next.words.map((word) => word.end)).toEqual([4, 5]);
  });

  it('falls back to the current range for non-finite input', () => {
    const next = retimeCaption(caption(), Number.NaN, Number.NaN);
    expect(next.start).toBe(2);
    expect(next.end).toBe(6);
  });

  it('keeps word timings ordered and inside the block', () => {
    const next = retimeCaption(caption({ end: 10 }), 1, 4);
    let previous = next.start;
    for (const word of next.words) {
      expect(word.start).toBeGreaterThanOrEqual(previous);
      expect(word.end).toBeGreaterThanOrEqual(word.start);
      expect(word.end).toBeLessThanOrEqual(next.end);
      previous = word.end;
    }
  });
});
