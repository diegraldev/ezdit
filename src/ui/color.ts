/** Colour helpers for the design system. Pure so both the UI and tests share them. */

export interface Rgb {
  r: number;
  g: number;
  b: number;
}

const HEX_PATTERN = /^#?[0-9a-fA-F]{3}$|^#?[0-9a-fA-F]{6}$/;

/** Expand `#abc` → `#aabbcc`, lowercase, or return null when the value is not a hex colour. */
export function normalizeHex(value: string): string | null {
  const trimmed = value.trim();
  if (!HEX_PATTERN.test(trimmed)) return null;
  const clean = trimmed.replace('#', '').toLowerCase();
  if (clean.length === 3) {
    const [r, g, b] = clean;
    return `#${r}${r}${g}${g}${b}${b}`;
  }
  return `#${clean}`;
}

export function hexToRgb(value: string): Rgb | null {
  const hex = normalizeHex(value);
  if (!hex) return null;
  const parsed = Number.parseInt(hex.slice(1), 16);
  if (Number.isNaN(parsed)) return null;
  return { r: (parsed >> 16) & 255, g: (parsed >> 8) & 255, b: parsed & 255 };
}

/** Perceived luminance (0..1) using Rec. 709 weights. */
export function luminance(value: string): number {
  const rgb = hexToRgb(value);
  if (!rgb) return 0;
  const channel = (component: number): number => {
    const normalized = component / 255;
    return normalized <= 0.03928 ? normalized / 12.92 : ((normalized + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(rgb.r) + 0.7152 * channel(rgb.g) + 0.0722 * channel(rgb.b);
}

/** Ink colour that stays readable on top of the given swatch. */
export function contrastingInk(value: string): '#080807' | '#f2efe9' {
  return luminance(value) > 0.45 ? '#080807' : '#f2efe9';
}

/** `#aabbcc` → `rgb(170 187 204)`, used for soft accent tints. */
export function rgbChannels(value: string): string {
  const rgb = hexToRgb(value);
  return rgb ? `${rgb.r} ${rgb.g} ${rgb.b}` : '255 255 255';
}
