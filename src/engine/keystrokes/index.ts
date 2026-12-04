/**
 * Pure keystroke-overlay math shared by the WebGL pass.
 *
 * No DOM, no WebGL, no React: the compositor measures text through a callback,
 * so preview and export rasterise exactly the same chips.
 */

import type { KeystrokeChip, KeystrokeOverlayStyle, KeystrokePosition } from '@/state/schema';

/** Overlay sizes are authored against the 1080p reference width. */
export const KEYSTROKE_REFERENCE_WIDTH = 1920;

export const KEYSTROKE_FONT_STACK =
  '"Geist Mono", ui-monospace, "SF Mono", SFMono-Regular, Menlo, monospace';

export const DEFAULT_KEYSTROKE_OPACITY = 0.92;

export interface ResolvedKeystrokeStyle {
  position: KeystrokePosition;
  /** Font size in layout pixels for the target canvas. */
  size: number;
  opacity: number;
}

/** Graphite & Bone chips: bone type on a translucent graphite plate. */
export interface KeystrokeTheme {
  text: string;
  /** Glyph spacing hint is rendered as a dimmer separator; kept for parity with captions. */
  muted: string;
  plate: string;
  plateStroke: string;
}

export const DEFAULT_KEYSTROKE_THEME: KeystrokeTheme = {
  text: '#f2efe9',
  muted: '#ada79d',
  plate: 'rgba(8, 8, 7, 0.74)',
  plateStroke: 'rgba(233, 228, 216, 0.14)',
};

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, value));
}

/** Resolve the authored overlay style for a concrete canvas width. */
export function resolveKeystrokeStyle(
  style: KeystrokeOverlayStyle | undefined,
  referenceWidth = KEYSTROKE_REFERENCE_WIDTH,
): ResolvedKeystrokeStyle {
  const scale = Math.max(0.01, referenceWidth) / KEYSTROKE_REFERENCE_WIDTH;
  return {
    position: style?.position ?? 'bottom-left',
    size: Math.max(6, clamp(style?.size ?? 30, 10, 120) * scale),
    opacity: clamp(style?.opacity ?? DEFAULT_KEYSTROKE_OPACITY, 0, 1),
  };
}

/** Canvas font shorthand for a resolved overlay style. */
export function keystrokeFont(style: ResolvedKeystrokeStyle): string {
  return `500 ${style.size}px ${KEYSTROKE_FONT_STACK}`;
}

const MODIFIER_GLYPHS = new Set(['⌘', '⌃', '⌥', '⇧', '⌫', '⏎']);

/**
 * Space out modifier glyphs so a shortcut reads as separate keys: `⌘K` becomes
 * `⌘ K`. Text without glyphs (`Ctrl+P`, `Enter`, `hello`) is untouched.
 */
export function displayKeystrokeText(text: string): string {
  if (text.length === 0) return text;
  let out = '';
  for (const character of text) {
    if (out.length > 0 && !out.endsWith(' ') && character !== ' ') {
      const previous = out.at(-1);
      if (
        previous !== undefined &&
        (MODIFIER_GLYPHS.has(previous) || MODIFIER_GLYPHS.has(character))
      ) {
        out += ' ';
      }
    }
    out += character;
  }
  return out;
}

/** Blocks visible at `time` (`start <= t < end`). */
export function activeKeystrokes(blocks: readonly KeystrokeChip[], time: number): KeystrokeChip[] {
  const active: KeystrokeChip[] = [];
  for (const block of blocks) {
    if (time >= block.start && time < block.end) active.push(block);
  }
  return active;
}

function edgeAlpha(start: number, end: number, time: number, fade: number): number {
  const span = Math.max(0.001, end - start);
  const edge = Math.min(Math.max(0.001, fade), span / 2);
  if (time < start + edge) return clamp((time - start) / edge, 0, 1);
  if (time > end - edge) return clamp((end - time) / edge, 0, 1);
  return 1;
}

/** Smallest edge fade of the active blocks; `0` when nothing is visible. */
export function keystrokesOpacityAt(
  blocks: readonly KeystrokeChip[],
  time: number,
  fade = 0.08,
): number {
  let opacity = 1;
  for (const block of blocks) {
    if (time < block.start || time >= block.end) continue;
    opacity = Math.min(opacity, edgeAlpha(block.start, block.end, time, fade));
  }
  return opacity;
}

export type KeystrokeMeasure = (text: string) => number;

export interface KeystrokeChipLayout {
  block: KeystrokeChip;
  /** Display text after glyph spacing and truncation. */
  text: string;
  /** Chip rect in layout pixels. */
  x: number;
  y: number;
  width: number;
  height: number;
  fontSize: number;
  paddingX: number;
  paddingY: number;
  radius: number;
}

export interface KeystrokeLayoutOptions {
  canvasWidth: number;
  canvasHeight: number;
  /** Multiplies the authored size; defaults to 1. */
  scale?: number;
  /** Maximum chips on screen at once; the most recent win. Defaults to 3. */
  maxChips?: number;
  /** Horizontal safe margin as a fraction of the canvas. Defaults to 0.06. */
  marginX?: number;
  /** Vertical safe margin as a fraction of the canvas. Defaults to 0.08. */
  marginY?: number;
  /** Maximum chip width as a fraction of the canvas. Defaults to 0.46. */
  maxWidthRatio?: number;
  measureText: KeystrokeMeasure;
}

function truncate(
  text: string,
  maxWidth: number,
  measureText: KeystrokeMeasure,
  ellipsis = '…',
): string {
  if (measureText(text) <= maxWidth) return text;
  const ellipsisWidth = measureText(ellipsis);
  let low = 0;
  let high = text.length;
  while (low < high) {
    const middle = Math.ceil((low + high) / 2);
    if (measureText(text.slice(0, middle)) + ellipsisWidth <= maxWidth) low = middle;
    else high = middle - 1;
  }
  return `${text.slice(0, Math.max(0, low)).trimEnd()}${ellipsis}`;
}

/**
 * Lay out the visible chips. Bottom anchors stack upward with the newest chip
 * nearest the edge; top anchors stack downward. Chips are centred or aligned to
 * the left/right margin depending on `position`.
 */
export function layoutKeystrokeChips(
  blocks: readonly KeystrokeChip[],
  style: ResolvedKeystrokeStyle,
  options: KeystrokeLayoutOptions,
): KeystrokeChipLayout[] {
  if (blocks.length === 0) return [];
  const canvasWidth = Math.max(1, options.canvasWidth);
  const canvasHeight = Math.max(1, options.canvasHeight);
  const scale = options.scale && options.scale > 0 ? options.scale : 1;
  const fontSize = Math.max(6, style.size * scale);
  const paddingX = fontSize * 0.62;
  const paddingY = fontSize * 0.3;
  const height = fontSize + paddingY * 2;
  const gap = fontSize * 0.34;
  const radius = Math.min(fontSize * 0.34, height / 2);
  const marginX = clamp(options.marginX ?? 0.06, 0, 0.45) * canvasWidth;
  const marginY = clamp(options.marginY ?? 0.08, 0, 0.45) * canvasHeight;
  const maxChipWidth = Math.max(
    fontSize * 4,
    clamp(options.maxWidthRatio ?? 0.46, 0.1, 1) * canvasWidth,
  );
  const maxChips = Math.max(1, Math.floor(options.maxChips ?? 3));

  const measure = options.measureText;
  const recent = blocks
    .slice()
    .sort((a, b) => a.start - b.start)
    .slice(-maxChips);

  const chips: KeystrokeChipLayout[] = [];
  const top = style.position.startsWith('top');
  const centred = style.position.endsWith('center');
  const alignRight = style.position.endsWith('right');

  // Newest sits nearest the anchor edge; older chips stack inward.
  const ordered = [...recent].reverse();
  for (let index = 0; index < ordered.length; index += 1) {
    const block = ordered[index];
    if (!block) continue;
    const text = truncate(displayKeystrokeText(block.text), maxChipWidth - paddingX * 2, measure);
    const width = Math.min(maxChipWidth, measure(text) + paddingX * 2);
    const x = centred
      ? (canvasWidth - width) / 2
      : alignRight
        ? canvasWidth - marginX - width
        : marginX;
    const offset = index * (height + gap);
    const y = top ? marginY + offset : canvasHeight - marginY - height - offset;
    chips.push({
      block,
      text,
      x,
      y,
      width,
      height,
      fontSize,
      paddingX,
      paddingY,
      radius,
    });
  }
  return chips;
}
