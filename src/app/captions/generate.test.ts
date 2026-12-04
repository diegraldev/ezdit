import { describe, expect, it } from 'vitest';
import { captionsFromWords } from './generate';

describe('captionsFromWords', () => {
  it('offsets Whisper timings onto the timeline and keeps word timings', () => {
    const captions = captionsFromWords(
      [
        { text: 'Hello', start: 0, end: 0.4 },
        { text: 'world', start: 0.5, end: 0.9 },
        { text: 'again.', start: 1.4, end: 1.8 },
      ],
      2,
    );
    expect(captions.length).toBeGreaterThan(0);
    expect(captions[0]?.start).toBeCloseTo(2, 5);
    expect(captions[0]?.words[0]?.start).toBeCloseTo(2, 5);
    expect(captions[0]?.text).toContain('Hello');
    expect(captions.at(-1)?.end).toBeCloseTo(3.8, 5);
  });

  it('drops malformed words instead of producing broken captions', () => {
    const captions = captionsFromWords(
      [
        { text: '  ', start: 0, end: 0.2 },
        { text: 'kept', start: 0.2, end: 0.2 },
        { text: 'valid', start: 0.3, end: 0.6 },
      ],
      0,
    );
    expect(captions).toHaveLength(1);
    expect(captions[0]?.text).toBe('valid');
  });

  it('drops padded-window hallucinations past the audio duration', () => {
    const captions = captionsFromWords(
      [
        { text: 'real words', start: 0.4, end: 1.1 },
        { text: 'phantom', start: 23.9, end: 24.2 },
      ],
      2,
      {},
      6,
    );
    expect(captions).toHaveLength(1);
    expect(captions[0]?.text).toBe('real words');
    expect(captions[0]?.end).toBeLessThanOrEqual(8);
  });

  it('returns an empty track for an empty transcript', () => {
    expect(captionsFromWords([], 4)).toEqual([]);
  });
});
