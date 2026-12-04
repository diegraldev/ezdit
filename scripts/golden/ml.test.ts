import { describe, test } from 'vitest';
import { editCaptionText, mergeCaptions, splitCaption } from '@/ml/captionEdit';
import {
  DEFAULT_CAPTION_LAYOUT,
  groupCaptionWords,
  layoutCaptions,
  layoutLines,
} from '@/ml/captionLayout';
import {
  estimateWordDuration,
  isSpeechWord,
  mergeOverlapWords,
  normalizeWordChunks,
  wordsToText,
} from '@/ml/transcript';
import { detectIdle, detectSpeech } from '@/ml/vad';
import type { Caption } from '@/state/schema';
import { golden } from './harness';

const SR = 16_000;

function tone(
  durationSeconds: number,
  amplitude = 0.3,
  frequency = 220,
  sampleRate = SR,
): Float32Array {
  const length = Math.round(durationSeconds * sampleRate);
  const data = new Float32Array(length);
  for (let index = 0; index < length; index += 1) {
    data[index] = Math.sin((2 * Math.PI * frequency * index) / sampleRate) * amplitude;
  }
  return data;
}

function silence(durationSeconds: number, sampleRate = SR): Float32Array {
  return new Float32Array(Math.round(durationSeconds * sampleRate));
}

function noise(durationSeconds: number, amplitude: number, sampleRate = SR): Float32Array {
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

function word(
  text: string,
  start: number,
  end: number,
): { text: string; start: number; end: number } {
  return { text, start, end };
}

function caption(id: string, start: number, end: number, words: Caption['words']): Caption {
  return { id, start, end, text: words.map((entry) => entry.text).join(' '), words };
}

function spoken(start: number, texts: string[], step = 1): Caption['words'] {
  return texts.map((text, index) => ({
    text,
    start: start + index * step,
    end: start + (index + 1) * step,
  }));
}

describe('ml/vad golden', () => {
  test('speech detection', () => {
    const phrases = concat(silence(0.3), tone(0.5), silence(0.6), tone(0.4), silence(0.3));
    const otherRate = concat(
      silence(0.2, 48_000),
      tone(0.5, 0.3, 180, 48_000),
      silence(0.2, 48_000),
    );
    golden('ml-vad', [
      {
        name: 'detectSpeech',
        input: {
          sampleRate: SR,
          cases: ['silence', 'noise', 'phrases', 'blip', 'merged', 'otherRate'],
        },
        output: {
          silence: detectSpeech(silence(2), SR),
          noise: detectSpeech(noise(2, 0.001), SR),
          phrases: detectSpeech(phrases, SR),
          blip: detectSpeech(concat(silence(0.2), tone(0.05), silence(0.5)), SR),
          merged: detectSpeech(
            concat(silence(0.2), tone(0.4), silence(0.25), tone(0.4), silence(0.2)),
            SR,
          ),
          otherRate: detectSpeech(otherRate, 48_000),
          empty: detectSpeech(new Float32Array(0), SR),
        },
      },
      {
        name: 'detectIdle',
        input: { sampleRate: SR },
        output: {
          idle: detectIdle(
            concat(silence(0.4), tone(0.4), silence(0.8), tone(0.4), silence(0.4)),
            SR,
            {
              minIdleMs: 200,
            },
          ),
        },
      },
    ]);
  });
});

describe('ml/captionLayout golden', () => {
  test('caption grouping and layout', () => {
    const words = [word('Ship', 0, 0.4), word('faster.', 0.4, 1)];
    const sentence = [
      word('Hello', 0, 0.3),
      word('world.', 0.3, 0.8),
      word('Next', 0.9, 1.2),
      word('line', 1.2, 1.5),
    ];
    golden('ml-captionLayout', [
      {
        name: 'layoutLines',
        input: { maxChars: 7, maxLines: 3 },
        output: {
          wrapped: layoutLines(
            [word('one', 0, 0.2), word('two', 0.2, 0.4), word('three', 0.4, 0.6)],
            7,
            3,
          ),
          capped: layoutLines(
            [
              word('one', 0, 0.2),
              word('two', 0.2, 0.4),
              word('three', 0.4, 0.6),
              word('four', 0.6, 0.8),
              word('five', 0.8, 1),
            ],
            7,
            1,
          ),
          long: layoutLines([word('supercalifragilistic', 0, 1)], 5, 2),
        },
      },
      {
        name: 'groupCaptionWords',
        input: { defaults: DEFAULT_CAPTION_LAYOUT },
        output: {
          pause: groupCaptionWords([word('one', 0, 0.4), word('two', 1.6, 2)]),
          punctuation: groupCaptionWords(sentence),
          chars: groupCaptionWords(
            [
              word('one', 0, 0.2),
              word('two', 0.2, 0.4),
              word('three', 0.4, 0.6),
              word('four', 0.6, 0.8),
            ],
            { maxChars: 5, maxLines: 1 },
          ),
          duration: groupCaptionWords(
            [word('slow', 0, 2), word('talker', 2, 4), word('here', 4, 5)],
            {
              maxDuration: 2.5,
            },
          ),
          sorted: groupCaptionWords([
            word('second', 1, 1.5),
            word('   ', 1.6, 1.7),
            word('first', 0, 0.5),
            word('bad', 2, 1),
          ]),
        },
      },
      {
        name: 'layoutCaptions',
        input: { words, repeat: sentence },
        output: {
          captions: layoutCaptions(words),
          sentence: layoutCaptions(sentence, { maxChars: 7, maxLines: 1, idPrefix: 'cap' }),
          empty: layoutCaptions([]),
        },
      },
    ]);
  });
});

describe('ml/captionEdit golden', () => {
  test('editing captions', () => {
    const original = caption('c1', 10, 11, [
      { text: 'Ship', start: 10, end: 10.5 },
      { text: 'faster', start: 10.5, end: 11 },
    ]);
    const four = caption('c1', 0, 4, spoken(0, ['one', 'two', 'three', 'four']));
    golden('ml-captionEdit', [
      {
        name: 'editCaptionText',
        input: {
          caption: original,
          texts: ['Ship it now', '  Ship   it\nnow  ', '   ', 'one two three four five six'],
        },
        output: {
          edited: editCaptionText(original, 'Ship it now'),
          normalized: editCaptionText(original, '  Ship   it\nnow  '),
          empty: editCaptionText(original, '   '),
          many: editCaptionText(original, 'one two three four five six'),
          zeroLength: editCaptionText(caption('c2', 5, 5, []), 'hello world'),
        },
      },
      {
        name: 'splitCaption',
        input: { caption: four, times: [0, 2, 4, Number.NaN] },
        output: {
          middle: splitCaption(four, 2),
          outside: [splitCaption(four, 0), splitCaption(four, 4), splitCaption(four, Number.NaN)],
          single: splitCaption(caption('solo', 0, 1, spoken(0, ['hello'])), 0.5),
        },
      },
      {
        name: 'mergeCaptions',
        input: {
          first: caption('a', 0, 2, spoken(0, ['one', 'two'])),
          second: caption('b', 2, 4, spoken(2, ['three'])),
        },
        output: mergeCaptions(
          caption('a', 0, 2, spoken(0, ['one', 'two'])),
          caption('b', 2, 4, spoken(2, ['three'])),
        ),
      },
    ]);
  });
});

describe('ml/transcript golden', () => {
  test('transcript helpers', () => {
    golden('ml-transcript', [
      {
        name: 'isSpeechWord',
        input: ['<|endoftext|>', ' [BLANK_AUDIO] ', '(music)', 'hello'],
        output: ['<|endoftext|>', ' [BLANK_AUDIO] ', '(music)', 'hello'].map(isSpeechWord),
      },
      {
        name: 'normalizeWordChunks',
        input: {
          chunks: [
            { text: ' Hello', timestamp: [0, 0.4] },
            { text: ' world', timestamp: [0.4, 0.9] },
          ],
          offset: 30,
        },
        output: {
          offset: normalizeWordChunks(
            [
              { text: ' Hello', timestamp: [0, 0.4] },
              { text: ' world', timestamp: [0.4, 0.9] },
            ],
            30,
          ),
          partial: normalizeWordChunks([
            { text: 'one', timestamp: [0, null] },
            { text: 'two' },
            { text: 'three', timestamp: [null, 0.9] },
          ]),
          filtered: normalizeWordChunks([
            { text: '   ' },
            { text: '<|nospeech|>', timestamp: [0, 1] },
            { text: 'word', timestamp: [1, 1.2] },
          ]),
        },
      },
      {
        name: 'mergeOverlapWords',
        input: { existing: ['hello', 'world'], incoming: ['Hello', 'again'] },
        output: {
          merged: mergeOverlapWords(
            [
              { text: 'hello', start: 28, end: 28.4 },
              { text: 'world', start: 28.4, end: 29 },
            ],
            [
              { text: 'Hello', start: 28.1, end: 28.5 },
              { text: 'again', start: 29.1, end: 29.6 },
            ],
            28,
            30,
          ),
          different: mergeOverlapWords(
            [{ text: 'hello', start: 28, end: 28.4 }],
            [{ text: 'yellow', start: 28.1, end: 28.5 }],
            28,
            30,
          ),
          none: mergeOverlapWords([], [{ text: 'hello', start: 0, end: 0.4 }], 0, 2),
        },
      },
      {
        name: 'text',
        input: { words: [' Hello ', 'world'] },
        output: {
          wordsToText: wordsToText([
            { text: ' Hello ', start: 0, end: 0.3 },
            { text: 'world', start: 0.3, end: 0.6 },
          ]),
          durations: ['a', 'a'.repeat(100), 'hello world'].map(estimateWordDuration),
        },
      },
    ]);
  });
});
