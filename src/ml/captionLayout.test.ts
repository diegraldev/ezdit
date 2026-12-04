import { describe, expect, it } from 'vitest';
import {
  DEFAULT_CAPTION_LAYOUT,
  groupCaptionWords,
  layoutCaptions,
  layoutLines,
} from './captionLayout';

function word(text: string, start: number, end: number) {
  return { text, start, end };
}

describe('layoutLines', () => {
  it('wraps on word boundaries', () => {
    const lines = layoutLines(
      [word('one', 0, 0.2), word('two', 0.2, 0.4), word('three', 0.4, 0.6)],
      7,
      3,
    );
    expect(lines).toEqual(['one two', 'three']);
  });

  it('honours the line limit and keeps trailing words', () => {
    const lines = layoutLines(
      [
        word('one', 0, 0.2),
        word('two', 0.2, 0.4),
        word('three', 0.4, 0.6),
        word('four', 0.6, 0.8),
        word('five', 0.8, 1),
      ],
      7,
      1,
    );
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain('five');
  });

  it('keeps words longer than the budget intact', () => {
    expect(layoutLines([word('supercalifragilistic', 0, 1)], 5, 2)).toEqual([
      'supercalifragilistic',
    ]);
  });
});

describe('groupCaptionWords', () => {
  it('breaks on a pause', () => {
    const groups = groupCaptionWords([word('one', 0, 0.4), word('two', 1.6, 2)]);
    expect(groups).toHaveLength(2);
  });

  it('breaks after sentence punctuation', () => {
    const groups = groupCaptionWords([
      word('Hello', 0, 0.3),
      word('world.', 0.3, 0.8),
      word('Next', 0.9, 1.2),
      word('line', 1.2, 1.5),
    ]);
    expect(groups).toHaveLength(2);
    expect(groups[0]?.map((entry) => entry.text)).toEqual(['Hello', 'world.']);
  });

  it('breaks when the character budget is exhausted', () => {
    const groups = groupCaptionWords(
      [word('one', 0, 0.2), word('two', 0.2, 0.4), word('three', 0.4, 0.6), word('four', 0.6, 0.8)],
      { maxChars: 5, maxLines: 1 },
    );
    expect(groups.map((group) => group.map((entry) => entry.text).join(' '))).toEqual([
      'one',
      'two',
      'three',
      'four',
    ]);
  });

  it('breaks on duration', () => {
    const groups = groupCaptionWords(
      [word('slow', 0, 2), word('talker', 2, 4), word('here', 4, 5)],
      { maxDuration: 2.5 },
    );
    expect(groups.length).toBeGreaterThan(1);
  });

  it('sorts words and ignores invalid entries and empty captions', () => {
    const groups = groupCaptionWords([
      word('second', 1, 1.5),
      word('   ', 1.6, 1.7),
      word('first', 0, 0.5),
      word('bad', 2, 1),
    ]);
    expect(groups.flat().map((entry) => entry.text)).toEqual(['first', 'second']);
  });
});

describe('layoutCaptions', () => {
  it('produces schema-compatible captions with karaoke words', () => {
    const words = [word('Ship', 0, 0.4), word('faster.', 0.4, 1)];
    const [caption] = layoutCaptions(words);
    expect(caption).toBeDefined();
    if (!caption) return;
    expect(caption.id).toBe('caption-0');
    expect(caption.text).toBe('Ship faster.');
    expect(caption.start).toBe(0);
    expect(caption.words).toEqual(words);
  });

  it('renders at most two lines by default', () => {
    const words = Array.from({ length: 20 }, (_, index) =>
      word(`word${index}`, index * 0.2, index * 0.2 + 0.2),
    );
    const captions = layoutCaptions(words, { maxChars: 12, maxLines: 2, maxDuration: 60 });
    for (const caption of captions) {
      expect(caption.text.split('\n').length).toBeLessThanOrEqual(2);
      for (const line of caption.text.split('\n')) {
        expect(line.length).toBeLessThanOrEqual(30);
      }
    }
  });

  it('extends short captions without overlapping the next one', () => {
    const captions = layoutCaptions([word('Hi.', 0, 0.2), word('There.', 0.3, 0.5)], {
      minDuration: 0.8,
    });
    expect(captions).toHaveLength(2);
    const first = captions[0];
    const second = captions[1];
    expect(first).toBeDefined();
    expect(second).toBeDefined();
    if (!first || !second) return;
    expect(first.end).toBeGreaterThan(0.2);
    expect(first.end).toBeLessThanOrEqual(second.start - 0.02 + 1e-9);
  });

  it('uses the configured id prefix and exposes defaults', () => {
    const captions = layoutCaptions([word('Hi.', 0, 0.3)], { idPrefix: 'sub' });
    expect(captions[0]?.id).toBe('sub-0');
    expect(DEFAULT_CAPTION_LAYOUT.maxChars).toBe(42);
  });

  it('returns no captions for no words', () => {
    expect(layoutCaptions([])).toEqual([]);
  });
});
