import { describe, expect, it } from 'vitest';
import type { Caption } from '@/state/schema';
import { editCaptionText, mergeCaptions, splitCaption } from './captionEdit';

function caption(id: string, start: number, end: number, words: Caption['words']): Caption {
  return { id, start, end, text: words.map((word) => word.text).join(' '), words };
}

function spoken(start: number, texts: string[], step = 1): Caption['words'] {
  return texts.map((text, index) => ({
    text,
    start: start + index * step,
    end: start + (index + 1) * step,
  }));
}

describe('editCaptionText', () => {
  const original = caption('c1', 10, 11, [
    { text: 'Ship', start: 10, end: 10.5 },
    { text: 'faster', start: 10.5, end: 11 },
  ]);

  it('keeps the block timing and id', () => {
    const edited = editCaptionText(original, 'Ship it now');
    expect(edited.id).toBe('c1');
    expect(edited.start).toBe(10);
    expect(edited.end).toBe(11);
    expect(edited.text).toBe('Ship it now');
  });

  it('spreads the duration proportionally to word length', () => {
    const edited = editCaptionText(original, 'Ship it now');
    expect(edited.words).toHaveLength(3);
    const [ship, it, now] = edited.words;
    expect(ship?.start).toBe(10);
    expect(ship?.end).toBeCloseTo(10 + 4 / 9);
    expect(it?.start).toBeCloseTo(ship?.end ?? 0);
    expect(it?.end).toBeCloseTo(10 + 6 / 9);
    expect(now?.start).toBeCloseTo(10 + 6 / 9);
    expect(now?.end).toBe(11);
    expect(it?.end ?? 0).toBeGreaterThan(it?.start ?? 0);
  });

  it('keeps words contiguous and inside the caption', () => {
    const edited = editCaptionText(original, 'one two three four five six');
    expect(edited.words[0]?.start).toBe(10);
    expect(edited.words.at(-1)?.end).toBe(11);
    for (let index = 1; index < edited.words.length; index += 1) {
      expect(edited.words[index]?.start).toBeCloseTo(edited.words[index - 1]?.end ?? 0);
    }
  });

  it('normalises whitespace', () => {
    const edited = editCaptionText(original, '  Ship   it\nnow  ');
    expect(edited.text).toBe('Ship it now');
    expect(edited.words.map((word) => word.text)).toEqual(['Ship', 'it', 'now']);
  });

  it('clears words when the text is empty but keeps the block', () => {
    const edited = editCaptionText(original, '   ');
    expect(edited).toMatchObject({ id: 'c1', start: 10, end: 11, text: '', words: [] });
  });

  it('handles zero-length captions without negative timings', () => {
    const edited = editCaptionText(caption('c2', 5, 5, []), 'hello world');
    expect(edited.words.every((word) => word.start === 5 && word.end === 5)).toBe(true);
  });

  it('does not mutate the source caption', () => {
    const before = JSON.stringify(original);
    editCaptionText(original, 'Completely different');
    expect(JSON.stringify(original)).toBe(before);
  });
});

describe('splitCaption', () => {
  const original = caption('c1', 0, 4, spoken(0, ['one', 'two', 'three', 'four']));

  it('splits at the first word past the playhead', () => {
    const [first, second] = splitCaption(original, 2);
    expect(first).toBeDefined();
    expect(second).toBeDefined();
    if (!first || !second) return;
    expect(first.id).toBe('c1-a');
    expect(second.id).toBe('c1-b');
    expect(first.start).toBe(0);
    expect(first.end).toBe(2);
    expect(second.start).toBe(2);
    expect(second.end).toBe(4);
    expect(first.words.map((word) => word.text)).toEqual(['one', 'two']);
    expect(second.words.map((word) => word.text)).toEqual(['three', 'four']);
    expect(first.text.length).toBeGreaterThan(0);
    expect(second.text.length).toBeGreaterThan(0);
  });

  it('is a no-op outside the caption or with one word', () => {
    expect(splitCaption(original, 0)).toEqual([original]);
    expect(splitCaption(original, 4)).toEqual([original]);
    expect(splitCaption(original, Number.NaN)).toEqual([original]);
    const single = caption('solo', 0, 1, spoken(0, ['hello']));
    expect(splitCaption(single, 0.5)).toEqual([single]);
  });

  it('derives words for a text-only caption', () => {
    const textOnly: Caption = {
      id: 'text',
      start: 0,
      end: 4,
      text: 'one two three four',
      words: [],
    };
    const [first, second] = splitCaption(textOnly, 2);
    expect(first?.words.length).toBeGreaterThan(0);
    expect(second?.words.length).toBeGreaterThan(0);
    expect(first?.start).toBe(0);
    expect(second?.end).toBe(4);
  });

  it('does not leave a gap between the two blocks', () => {
    const [first, second] = splitCaption(original, 1.5);
    expect(first?.end).toBe(second?.start);
  });
});

describe('mergeCaptions', () => {
  it('combines words and the timeline range', () => {
    const first = caption('a', 0, 2, spoken(0, ['hello', 'world']));
    const second = caption('b', 2, 3, spoken(2, ['again']));
    const merged = mergeCaptions(first, second);
    expect(merged.id).toBe('a');
    expect(merged.start).toBe(0);
    expect(merged.end).toBe(3);
    expect(merged.words.map((word) => word.text)).toEqual(['hello', 'world', 'again']);
    expect(merged.text).toContain('hello');
    expect(merged.text).toContain('again');
  });

  it('keeps a gap-free range with reordered input', () => {
    const first = caption('a', 3, 4, spoken(3, ['later']));
    const second = caption('b', 0, 2, spoken(0, ['earlier']));
    const merged = mergeCaptions(first, second);
    expect(merged.start).toBe(0);
    expect(merged.end).toBe(4);
    expect(merged.words.map((word) => word.text)).toEqual(['earlier', 'later']);
  });

  it('falls back to text when neither caption has words', () => {
    const first: Caption = { id: 'a', start: 0, end: 1, text: 'Hi', words: [] };
    const second: Caption = { id: 'b', start: 1, end: 2, text: 'there', words: [] };
    expect(mergeCaptions(first, second)).toMatchObject({
      id: 'a',
      start: 0,
      end: 2,
      text: 'Hi there',
      words: [],
    });
  });
});
