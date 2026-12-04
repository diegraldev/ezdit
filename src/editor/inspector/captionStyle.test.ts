import { describe, expect, it } from 'vitest';
import type { Caption } from '@/state/schema';
import { CAPTION_FONT_STACKS, captionPositionClass, resolveCaptionStyle } from './captionStyle';

const caption: Caption = {
  id: 'cap',
  start: 0,
  end: 2,
  text: 'Hello',
  words: [],
};

describe('resolveCaptionStyle', () => {
  it('falls back to the design defaults', () => {
    expect(resolveCaptionStyle(caption)).toMatchObject({
      font: 'sans',
      size: 42,
      position: 'bottom',
      highlightWord: false,
    });
  });

  it('merges partial stored styles', () => {
    expect(
      resolveCaptionStyle({ ...caption, style: { font: 'mono', size: 60 } as never }),
    ).toMatchObject({
      font: 'mono',
      size: 60,
      position: 'bottom',
    });
  });
});

describe('caption helpers', () => {
  it('exposes a font stack per family', () => {
    expect(CAPTION_FONT_STACKS.sans).toContain('system-ui');
    expect(CAPTION_FONT_STACKS.mono).toContain('monospace');
  });

  it('maps positions to flex alignment', () => {
    expect(captionPositionClass('top')).toContain('items-start');
    expect(captionPositionClass('middle')).toContain('items-center');
    expect(captionPositionClass('bottom')).toContain('items-end');
  });
});
