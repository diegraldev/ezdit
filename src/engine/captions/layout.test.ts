import { describe, expect, it } from 'vitest';
import type { Caption, CaptionStyle } from '@/state/schema';
import {
  activeWordIndex,
  type CaptionMeasure,
  captionAt,
  captionFadeAlpha,
  captionsAt,
  layoutCaptionBlocks,
  layoutCaptionLines,
  type ResolvedCaptionStyle,
  resolveCaptionStyle,
} from './index';

function makeCaption(overrides: Partial<Caption> = {}): Caption {
  return {
    id: 'caption-1',
    start: 1,
    end: 4,
    text: 'Hello world again',
    words: [
      { text: 'Hello', start: 1, end: 1.4 },
      { text: 'world', start: 1.4, end: 1.8 },
      { text: 'again', start: 1.8, end: 2.2 },
    ],
    ...overrides,
  };
}

/** Deterministic stand-in for Canvas2D: each glyph is half an em wide. */
const measure: CaptionMeasure = (text, style) => text.length * style.size * 0.5;

function style(overrides: Partial<CaptionStyle> = {}): CaptionStyle {
  return {
    font: 'sans',
    size: 42,
    position: 'bottom',
    highlightWord: false,
    ...overrides,
  };
}

describe('caption activity', () => {
  const captions = [
    makeCaption({ id: 'a', start: 1, end: 2 }),
    makeCaption({ id: 'b', start: 2, end: 3 }),
    makeCaption({ id: 'c', start: 2.5, end: 4 }),
  ];

  it('uses start <= t < end and supports simultaneous captions', () => {
    expect(captionsAt(captions, 0.99).map((c) => c.id)).toEqual([]);
    expect(captionsAt(captions, 1).map((c) => c.id)).toEqual(['a']);
    expect(captionsAt(captions, 2).map((c) => c.id)).toEqual(['b']);
    expect(captionsAt(captions, 2.5).map((c) => c.id)).toEqual(['b', 'c']);
    expect(captionsAt(captions, 3).map((c) => c.id)).toEqual(['c']);
    expect(captionAt(captions, 2)?.id).toBe('b');
    expect(captionAt(captions, 4)).toBeNull();
  });

  it('exposes the active karaoke word without matching gaps', () => {
    const caption = makeCaption({
      words: [
        { text: 'Hello', start: 1, end: 1.4 },
        { text: 'world', start: 1.6, end: 2 },
      ],
    });
    expect(activeWordIndex(caption, 1.1)).toBe(0);
    expect(activeWordIndex(caption, 1.5)).toBe(-1);
    expect(activeWordIndex(caption, 1.9)).toBe(1);
    expect(activeWordIndex(caption, 2.1)).toBe(-1);
  });

  it('fades in and out over 120 ms while keeping the layout static', () => {
    const caption = makeCaption({ start: 1, end: 4 });
    expect(captionFadeAlpha(caption, 0.99)).toBe(0);
    expect(captionFadeAlpha(caption, 1)).toBe(0);
    expect(captionFadeAlpha(caption, 1.06)).toBeCloseTo(0.5, 5);
    expect(captionFadeAlpha(caption, 1.5)).toBe(1);
    expect(captionFadeAlpha(caption, 3.94)).toBeCloseTo(0.5, 5);
    expect(captionFadeAlpha(caption, 4)).toBe(0);
  });
});

describe('caption style resolution', () => {
  it('scales the 1080p reference size to the layout canvas', () => {
    const caption = makeCaption({ style: style({ size: 48 }) });
    expect(resolveCaptionStyle(caption, 1920).size).toBe(48);
    expect(resolveCaptionStyle(caption, 960).size).toBe(24);
    expect(resolveCaptionStyle(caption, 1280).size).toBe(32);
  });

  it('applies the user caption scale and defaults', () => {
    const caption = makeCaption({ style: undefined });
    const resolved = resolveCaptionStyle(caption, 1920, 1.5);
    expect(resolved.size).toBe(63);
    expect(resolved.font).toBe('sans');
    expect(resolved.position).toBe('bottom');
    expect(resolved.highlightWord).toBe(false);
  });
});

describe('caption line layout', () => {
  const resolved = resolveCaptionStyle(makeCaption(), 1920);

  it('wraps words while preserving word indices and timings', () => {
    const caption = makeCaption();
    const lines = layoutCaptionLines(caption, resolved, 260, measure, 3);
    expect(lines.length).toBe(2);
    expect(
      lines[0]?.tokens.map((token) => ({ text: token.text, wordIndex: token.wordIndex })),
    ).toEqual([
      { text: 'Hello', wordIndex: 0 },
      { text: 'world', wordIndex: 1 },
    ]);
    expect(lines[1]?.tokens[0]?.text).toBe('again');
    expect(lines[1]?.tokens[0]?.start).toBe(1.8);
  });

  it('honours explicit newlines and the three-line cap', () => {
    const caption = makeCaption({
      text: 'one two three four five six',
      words: [
        { text: 'one', start: 1, end: 1.1 },
        { text: 'two', start: 1.1, end: 1.2 },
        { text: 'three', start: 1.2, end: 1.3 },
        { text: 'four', start: 1.3, end: 1.4 },
        { text: 'five', start: 1.4, end: 1.5 },
        { text: 'six', start: 1.5, end: 1.6 },
      ],
    });
    const lines = layoutCaptionLines(caption, resolved, 60, measure, 3);
    expect(lines.length).toBe(3);
    expect(lines[2]?.tokens.at(-1)?.text).toBe('…');
  });

  it('respects explicit line breaks', () => {
    const caption = makeCaption({ text: 'first line\nsecond line', words: [] });
    const lines = layoutCaptionLines(caption, resolved, 1000, measure, 3);
    expect(lines.map((line) => line.tokens.map((token) => token.text).join(' '))).toEqual([
      'first line',
      'second line',
    ]);
  });
});

describe('caption block layout', () => {
  it('stacks simultaneous bottom captions without overlap', () => {
    const captions = [
      makeCaption({ id: 'a', start: 0, end: 4, text: 'First caption' }),
      makeCaption({ id: 'b', start: 1, end: 4, text: 'Second caption' }),
    ];
    const blocks = layoutCaptionBlocks(captions, {
      canvasWidth: 1920,
      canvasHeight: 1080,
      measureText: measure,
    });
    expect(blocks).toHaveLength(2);
    const [first, second] = blocks;
    expect(first && second).toBeTruthy();
    if (!first || !second) return;
    expect(first.y + first.height).toBeLessThanOrEqual(second.y);
    expect(second.y + second.height).toBeLessThanOrEqual(1080 * 0.92 + 0.01);
    expect(first.width).toBeLessThanOrEqual(1920 * 0.8);
    expect(first.x).toBeGreaterThanOrEqual(1920 * 0.06 - 0.01);
  });

  it('anchors top captions at the top safe margin', () => {
    const caption = makeCaption({ style: style({ position: 'top' }) });
    const blocks = layoutCaptionBlocks([caption], {
      canvasWidth: 1920,
      canvasHeight: 1080,
      measureText: measure,
    });
    expect(blocks[0]?.y).toBeCloseTo(1080 * 0.08, 5);
  });

  it('centres middle captions around the canvas centre', () => {
    const caption = makeCaption({ style: style({ position: 'middle' }) });
    const blocks = layoutCaptionBlocks([caption], {
      canvasWidth: 1920,
      canvasHeight: 1080,
      measureText: measure,
    });
    const block = blocks[0];
    expect(block).toBeTruthy();
    if (!block) return;
    expect(block.y + block.height / 2).toBeCloseTo(540, 5);
  });

  it('keeps every block above the bottom margin and inside the safe width', () => {
    const caption = makeCaption({
      text: 'one two three four five six seven eight nine ten',
      words: [],
      style: style({ size: 96 }),
    });
    const blocks = layoutCaptionBlocks([caption], {
      canvasWidth: 1280,
      canvasHeight: 720,
      measureText: measure,
    });
    const block = blocks[0];
    expect(block).toBeTruthy();
    if (!block) return;
    expect(block.lines.length).toBeLessThanOrEqual(3);
    expect(block.width).toBeLessThanOrEqual(1280 * 0.8 + 0.01);
    expect(block.y).toBeGreaterThanOrEqual(720 * 0.08 - 0.01);
    expect(block.y + block.height).toBeLessThanOrEqual(720 * 0.92 + 0.01);
  });
});

describe('type helper', () => {
  it('resolves a style object usable by the rasteriser', () => {
    const resolved: ResolvedCaptionStyle = resolveCaptionStyle(makeCaption());
    expect(resolved.fontFamily).toContain('sans-serif');
  });
});
