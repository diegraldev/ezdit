import { describe, expect, it } from 'vitest';
import type { Caption } from '@/state/schema';
import { CAPTION_FONT_STACKS, DEFAULT_CAPTION_THEME, resolveCaptionStyle } from './index';

const caption: Caption = {
  id: 'c',
  start: 0,
  end: 1,
  text: 'Hello',
  words: [{ text: 'Hello', start: 0, end: 1 }],
};

describe('caption theme', () => {
  it('uses the Graphite & Bone palette and no mint', () => {
    expect(DEFAULT_CAPTION_THEME.text).toBe('#e9e4d8');
    expect(DEFAULT_CAPTION_THEME.activeWord).toBe('#a9bcc9');
    expect(DEFAULT_CAPTION_THEME.activeWord).not.toMatch(/6ee7b7|34d399/i);
  });

  it('prefers Geist/Geist Mono with system fallbacks', () => {
    expect(CAPTION_FONT_STACKS.sans.startsWith('"Geist"')).toBe(true);
    expect(CAPTION_FONT_STACKS.sans).toContain('ui-sans-serif');
    expect(CAPTION_FONT_STACKS.mono.startsWith('"Geist Mono"')).toBe(true);
    expect(CAPTION_FONT_STACKS.mono).toContain('ui-monospace');
    expect(resolveCaptionStyle(caption).fontFamily).toBe(CAPTION_FONT_STACKS.sans);
  });
});
