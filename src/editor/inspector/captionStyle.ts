import type { Caption, CaptionStyle } from '@/state/schema';

export const DEFAULT_CAPTION_STYLE: CaptionStyle = {
  font: 'sans',
  size: 42,
  position: 'bottom',
  highlightWord: false,
};

export const CAPTION_FONT_STACKS: Record<CaptionStyle['font'], string> = {
  sans: 'ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif',
  serif: 'ui-serif, Georgia, Cambria, "Times New Roman", serif',
  mono: 'ui-monospace, "SF Mono", SFMono-Regular, Menlo, monospace',
};

export function resolveCaptionStyle(caption: Caption): CaptionStyle {
  return { ...DEFAULT_CAPTION_STYLE, ...caption.style };
}

/** CSS `justify-content` mapping for the three caption anchors. */
export function captionPositionClass(position: CaptionStyle['position']): string {
  if (position === 'top') return 'items-start pt-[8%]';
  if (position === 'middle') return 'items-center';
  return 'items-end pb-[8%]';
}
