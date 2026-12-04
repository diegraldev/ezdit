import { describe, expect, it } from 'vitest';
import {
  estimateWordDuration,
  isSpeechWord,
  mergeOverlapWords,
  normalizeWordChunks,
  wordsToText,
} from './transcript';

describe('isSpeechWord', () => {
  it('rejects control tokens and sound tags', () => {
    expect(isSpeechWord('<|endoftext|>')).toBe(false);
    expect(isSpeechWord(' [BLANK_AUDIO] ')).toBe(false);
    expect(isSpeechWord('(music)')).toBe(false);
    expect(isSpeechWord('hello')).toBe(true);
  });
});

describe('normalizeWordChunks', () => {
  it('applies a chunk offset and keeps timings', () => {
    const words = normalizeWordChunks(
      [
        { text: ' Hello', timestamp: [0, 0.4] },
        { text: ' world', timestamp: [0.4, 0.9] },
      ],
      30,
    );
    expect(words).toEqual([
      { text: 'Hello', start: 30, end: 30.4 },
      { text: 'world', start: 30.4, end: 30.9 },
    ]);
  });

  it('fills missing and partial timestamps in order', () => {
    const words = normalizeWordChunks([
      { text: 'one', timestamp: [0, null] },
      { text: 'two' },
      { text: 'three', timestamp: [null, 0.9] },
    ]);
    expect(words).toHaveLength(3);
    for (let index = 1; index < words.length; index += 1) {
      expect(words[index]?.start).toBeGreaterThanOrEqual(words[index - 1]?.end ?? 0);
    }
    expect(words[2]?.end).toBeCloseTo(0.9);
  });

  it('skips empty and annotation chunks', () => {
    expect(
      normalizeWordChunks([
        { text: '   ' },
        { text: '<|nospeech|>', timestamp: [0, 1] },
        { text: 'word', timestamp: [1, 1.2] },
      ]),
    ).toEqual([{ text: 'word', start: 1, end: 1.2 }]);
  });
});

describe('mergeOverlapWords', () => {
  it('drops duplicates inside the overlap window', () => {
    const existing = [
      { text: 'hello', start: 28, end: 28.4 },
      { text: 'world', start: 28.4, end: 29 },
    ];
    const incoming = [
      { text: 'Hello', start: 28.1, end: 28.5 },
      { text: 'again', start: 29.1, end: 29.6 },
    ];
    const merged = mergeOverlapWords(existing, incoming, 28, 30);
    expect(merged).toEqual([incoming[1]]);
  });

  it('keeps different words at nearly the same time', () => {
    const existing = [{ text: 'hello', start: 28, end: 28.4 }];
    const incoming = [{ text: 'yellow', start: 28.1, end: 28.5 }];
    expect(mergeOverlapWords(existing, incoming, 28, 30)).toEqual(incoming);
  });

  it('returns incoming words when there is no history', () => {
    const incoming = [{ text: 'hello', start: 0, end: 0.4 }];
    expect(mergeOverlapWords([], incoming, 0, 2)).toEqual(incoming);
  });
});

describe('wordsToText', () => {
  it('joins trimmed words', () => {
    expect(
      wordsToText([
        { text: ' Hello ', start: 0, end: 0.3 },
        { text: 'world', start: 0.3, end: 0.6 },
      ]),
    ).toBe('Hello world');
  });
});

describe('estimateWordDuration', () => {
  it('stays inside sane bounds', () => {
    expect(estimateWordDuration('a')).toBeGreaterThanOrEqual(0.18);
    expect(estimateWordDuration('a'.repeat(100))).toBeLessThanOrEqual(1.2);
  });
});
