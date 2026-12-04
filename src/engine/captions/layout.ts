import type { Caption, CaptionStyle, CaptionWord } from '@/state/schema';
import { captionFont, type ResolvedCaptionStyle, resolveCaptionStyle } from './style';

export interface CaptionToken {
  text: string;
  /** Timeline seconds from the matching `Caption.words` entry. */
  start: number;
  end: number;
  /** Index into `caption.words`, or `-1` for generated punctuation/ellipsis. */
  wordIndex: number;
  /** Offset from the start of the line, in layout pixels. */
  x: number;
  width: number;
}

export interface CaptionLine {
  tokens: CaptionToken[];
  width: number;
}

export interface CaptionBlock {
  caption: Caption;
  style: ResolvedCaptionStyle;
  lines: CaptionLine[];
  /** Block rect in layout pixels, including the plate padding. */
  x: number;
  y: number;
  width: number;
  height: number;
  paddingX: number;
  paddingY: number;
  lineHeight: number;
  radius: number;
}

export type CaptionMeasure = (text: string, style: ResolvedCaptionStyle) => number;

export interface CaptionLayoutOptions {
  canvasWidth: number;
  canvasHeight: number;
  /** Multiplies the authored caption size. Defaults to 1. */
  scale?: number;
  /** Maximum block width as a fraction of the canvas. Defaults to 0.8. */
  maxWidthRatio?: number;
  /** Horizontal safe margin as a fraction of the canvas. Defaults to 0.06. */
  safeMarginX?: number;
  /** Top/bottom safe margin as a fraction of the canvas. Defaults to 0.08. */
  safeMarginY?: number;
  /** Maximum rendered lines. Defaults to 3. */
  maxLines?: number;
  measureText: CaptionMeasure;
}

const DEFAULT_MAX_LINES = 3;

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, value));
}

function smoothstep(edge0: number, edge1: number, value: number): number {
  if (edge1 <= edge0) return value < edge0 ? 0 : 1;
  const t = clamp((value - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

/** Captions visible at `time` (`start <= t < end`), in project order. */
export function captionsAt(captions: readonly Caption[], time: number): Caption[] {
  const visible: Caption[] = [];
  for (const caption of captions) {
    if (time >= caption.start && time < caption.end) visible.push(caption);
  }
  return visible;
}

/** First active caption, for callers that only need one. */
export function captionAt(captions: readonly Caption[], time: number): Caption | null {
  for (const caption of captions) {
    if (time >= caption.start && time < caption.end) return caption;
  }
  return null;
}

/** Index of the word being spoken at `time`, or `-1` between words. */
export function activeWordIndex(caption: Caption, time: number): number {
  const words = caption.words;
  if (!Array.isArray(words)) return -1;
  for (let index = 0; index < words.length; index += 1) {
    const word = words[index];
    if (!word) continue;
    if (time >= word.start && time < word.end) return index;
  }
  return -1;
}

/**
 * Entrance/exit alpha. The layout never animates with the playhead; only this
 * scalar opacity does, so the caption texture stays cached across the fade.
 */
export function captionFadeAlpha(caption: Caption, time: number, fade = 0.12): number {
  if (time < caption.start || time >= caption.end) return 0;
  const duration = Math.max(0, caption.end - caption.start);
  if (duration <= 0) return 0;
  const ramp = Math.min(Math.max(fade, 0), duration * 0.5);
  if (!(ramp > 0.0001)) return 1;
  const fadeIn = smoothstep(caption.start, caption.start + ramp, time);
  const fadeOut = 1 - smoothstep(caption.end - ramp, caption.end, time);
  return clamp(Math.min(fadeIn, fadeOut), 0, 1);
}

/** Combined opacity for overlapping captions (the most transparent wins). */
export function captionsOpacityAt(captions: readonly Caption[], time: number, fade = 0.12): number {
  let opacity = 1;
  for (const caption of captions) {
    opacity = Math.min(opacity, captionFadeAlpha(caption, time, fade));
  }
  return opacity;
}

function fallbackText(caption: Caption): string {
  if (caption.text.trim().length > 0) return caption.text;
  if (!Array.isArray(caption.words)) return '';
  return caption.words.map((word) => word.text).join(' ');
}

interface RawToken {
  text: string;
  start: number;
  end: number;
  wordIndex: number;
}

function paragraphTokens(caption: Caption): RawToken[][] {
  const words: CaptionWord[] = Array.isArray(caption.words) ? caption.words : [];
  let wordCursor = 0;
  const paragraphs: RawToken[][] = [];
  for (const paragraph of fallbackText(caption).split(/\r?\n/)) {
    const tokens: RawToken[] = [];
    for (const text of paragraph.split(/\s+/)) {
      if (text.length === 0) continue;
      const word = words[wordCursor];
      tokens.push({
        text,
        start: word?.start ?? caption.start,
        end: word?.end ?? caption.end,
        wordIndex: word ? wordCursor : -1,
      });
      if (word) wordCursor += 1;
    }
    if (tokens.length > 0) paragraphs.push(tokens);
  }
  return paragraphs;
}

function makeLine(): CaptionLine {
  return { tokens: [], width: 0 };
}

function appendToken(line: CaptionLine, token: RawToken, x: number, width: number): CaptionLine {
  line.tokens.push({ ...token, x, width });
  line.width = x + width;
  return line;
}

function appendEllipsis(
  line: CaptionLine,
  style: ResolvedCaptionStyle,
  measure: CaptionMeasure,
): void {
  const text = '…';
  const width = measure(text, style);
  const space = line.tokens.length > 0 ? measure(' ', style) : 0;
  const x = line.width + space;
  line.tokens.push({
    text,
    start: line.tokens.at(-1)?.end ?? 0,
    end: line.tokens.at(-1)?.end ?? 0,
    wordIndex: -1,
    x,
    width,
  });
  line.width = x + width;
}

/**
 * Wrap one caption into at most `maxLines` measured lines. Word timings are
 * preserved so the pass can paint the active word (karaoke) without re-laying
 * out the block.
 */
export function layoutCaptionLines(
  caption: Caption,
  style: ResolvedCaptionStyle,
  maxWidth: number,
  measureText: CaptionMeasure,
  maxLines = DEFAULT_MAX_LINES,
): CaptionLine[] {
  const limit = Math.max(1, Math.floor(maxLines));
  const widthLimit = Math.max(1, maxWidth);
  const spaceWidth = measureText(' ', style);
  const lines: CaptionLine[] = [];
  let line = makeLine();

  for (const paragraph of paragraphTokens(caption)) {
    for (const token of paragraph) {
      const width = measureText(token.text, style);
      const gap = line.tokens.length > 0 ? spaceWidth : 0;
      if (line.tokens.length > 0 && line.width + gap + width > widthLimit) {
        lines.push(line);
        line = makeLine();
      }
      const x = line.tokens.length > 0 ? line.width + spaceWidth : 0;
      appendToken(line, token, x, width);
    }
    if (line.tokens.length > 0) {
      lines.push(line);
      line = makeLine();
    }
  }
  if (line.tokens.length > 0) lines.push(line);
  if (lines.length === 0) return lines;

  if (lines.length > limit) {
    const kept = lines.slice(0, limit);
    const last = kept[limit - 1];
    if (last) appendEllipsis(last, style, measureText);
    return kept;
  }
  return lines;
}

function blockWidth(lines: CaptionLine[], style: ResolvedCaptionStyle, maxWidth: number): number {
  let content = 0;
  for (const line of lines) content = Math.max(content, line.width);
  return Math.min(maxWidth, content + style.size * 1.1);
}

/**
 * Lay out every active caption into non-overlapping blocks. Captions sharing an
 * anchor (`top`, `middle`, `bottom`) stack in start order; the latest caption
 * never covers an earlier one. Pure: all measurement goes through `measureText`.
 */
export function layoutCaptionBlocks(
  captions: readonly Caption[],
  options: CaptionLayoutOptions,
): CaptionBlock[] {
  const canvasWidth = Math.max(1, options.canvasWidth);
  const canvasHeight = Math.max(1, options.canvasHeight);
  const safeX = clamp(options.safeMarginX ?? 0.06, 0, 0.45) * canvasWidth;
  const safeY = clamp(options.safeMarginY ?? 0.08, 0, 0.45) * canvasHeight;
  const ratio = clamp(options.maxWidthRatio ?? 0.8, 0.1, 1);
  const maxWidth = Math.max(1, Math.min(canvasWidth * ratio, canvasWidth - safeX * 2));
  const maxLines = Math.max(1, Math.floor(options.maxLines ?? DEFAULT_MAX_LINES));
  const scale = options.scale ?? 1;
  const blocks: CaptionBlock[] = [];

  for (const caption of captions) {
    const style = resolveCaptionStyle(caption, canvasWidth, scale);
    const paddingX = style.size * 0.55;
    const paddingY = style.size * 0.28;
    const lineHeight = style.size * 1.32;
    const lines = layoutCaptionLines(
      caption,
      style,
      maxWidth - paddingX * 2,
      options.measureText,
      maxLines,
    );
    if (lines.length === 0) continue;
    const width = blockWidth(lines, style, maxWidth);
    const height = lines.length * lineHeight + paddingY * 2;
    blocks.push({
      caption,
      style,
      lines,
      x: 0,
      y: 0,
      width,
      height,
      paddingX,
      paddingY,
      lineHeight,
      radius: Math.min(style.size * 0.55, height * 0.4),
    });
  }

  const groups: Record<CaptionStyle['position'], CaptionBlock[]> = {
    top: [],
    middle: [],
    bottom: [],
  };
  for (const block of blocks) groups[block.style.position].push(block);

  for (const position of ['top', 'middle', 'bottom'] as const) {
    const group = groups[position];
    if (group.length === 0) continue;
    group.sort((a, b) => a.caption.start - b.caption.start || a.caption.end - b.caption.end);
    const gap = Math.max(0, canvasHeight * 0.012);
    let total = 0;
    for (const block of group) total += block.height;
    total += gap * Math.max(0, group.length - 1);

    let y: number;
    if (position === 'top') y = safeY;
    else if (position === 'middle') y = Math.max(safeY, (canvasHeight - total) / 2);
    else y = Math.max(safeY, canvasHeight - safeY - total);

    for (const block of group) {
      block.x = Math.max(safeX, (canvasWidth - block.width) / 2);
      block.y = y;
      y += block.height + gap;
    }
  }

  return blocks;
}

/** Font shorthand for a block, used by the Canvas2D rasteriser. */
export function captionBlockFont(block: CaptionBlock): string {
  return captionFont(block.style);
}
