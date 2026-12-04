import type { Caption, CaptionStyle } from '@/state/schema';

/**
 * Renderer-side defaults. Kept in sync with the inspector's caption style
 * (`src/editor/inspector/captionStyle.ts`); engine modules never import UI code.
 */
export const DEFAULT_CAPTION_STYLE: CaptionStyle = {
  font: 'sans',
  size: 42,
  position: 'bottom',
  highlightWord: false,
};

/** Font stacks shared by the burned-in caption pass in preview and export. */
export const CAPTION_FONT_STACKS: Record<CaptionStyle['font'], string> = {
  sans: '"Geist", ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif',
  serif: 'ui-serif, Georgia, Cambria, "Times New Roman", serif',
  mono: '"Geist Mono", ui-monospace, "SF Mono", SFMono-Regular, Menlo, monospace',
};

/**
 * Graphite & Bone palette for burned-in captions. The UI can override any field
 * through `RenderOptions.captionTheme`; the defaults live here so preview,
 * export and the caption pass share one source of truth.
 */
export interface CaptionTheme {
  /** Inactive words. */
  text: string;
  /** Karaoke word; steel keeps the bone palette without a new hue. */
  activeWord: string;
  /** Translucent plate behind the block. */
  plate: string;
  /** Hairline around the plate. */
  plateStroke: string;
}

export const DEFAULT_CAPTION_THEME: CaptionTheme = {
  text: '#e9e4d8',
  activeWord: '#a9bcc9',
  plate: 'rgba(8, 10, 13, 0.78)',
  plateStroke: 'rgba(233, 228, 216, 0.1)',
};

const FONT_WEIGHTS: Record<CaptionStyle['font'], number> = {
  sans: 600,
  serif: 500,
  mono: 600,
};

/** Caption sizes are authored against a 1080p reference frame. */
export const CAPTION_REFERENCE_WIDTH = 1920;

export interface ResolvedCaptionStyle {
  font: CaptionStyle['font'];
  /** Font size in layout pixels for the target canvas. */
  size: number;
  position: CaptionStyle['position'];
  highlightWord: boolean;
  fontFamily: string;
  fontWeight: number;
}

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, value));
}

/**
 * Resolve a caption's optional style into concrete layout values. `referenceWidth`
 * is the project canvas width (or an internally capped caption canvas), and
 * `scale` is the caller's `captionScale` multiplier.
 */
export function resolveCaptionStyle(
  caption: Caption,
  referenceWidth = CAPTION_REFERENCE_WIDTH,
  scale = 1,
): ResolvedCaptionStyle {
  const base = { ...DEFAULT_CAPTION_STYLE, ...caption.style };
  const widthScale = Math.max(0.01, referenceWidth) / CAPTION_REFERENCE_WIDTH;
  const userScale = clamp(scale, 0.1, 4);
  const size = clamp(base.size, 8, 400) * widthScale * userScale;
  return {
    font: base.font,
    size: Math.max(6, size),
    position: base.position,
    highlightWord: base.highlightWord,
    fontFamily: CAPTION_FONT_STACKS[base.font],
    fontWeight: FONT_WEIGHTS[base.font],
  };
}

/** CSS/Canvas font shorthand for a resolved caption style. */
export function captionFont(style: ResolvedCaptionStyle): string {
  return `${style.fontWeight} ${style.size}px ${style.fontFamily}`;
}
