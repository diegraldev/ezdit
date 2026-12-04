import { describe, expect, it } from 'vitest';
import { sampleMatteAlpha } from './matteFrame';
import type { MatteFrame } from './types';

function frame(alpha: number[], width = 2): MatteFrame {
  return { width, height: alpha.length / width, alpha: Uint8Array.from(alpha) };
}

describe('matte sampling', () => {
  it('returns the alpha at the corners in top-left UV space', () => {
    const mask = frame([0, 255, 255, 255]);
    expect(sampleMatteAlpha(mask, 0, 0)).toBe(0);
    expect(sampleMatteAlpha(mask, 1, 0)).toBe(1);
    expect(sampleMatteAlpha(mask, 0, 1)).toBe(1);
    expect(sampleMatteAlpha(mask, 1, 1)).toBe(1);
  });

  it('bilinearly blends between mask texels', () => {
    const mask = frame([0, 255, 255, 255]);
    expect(sampleMatteAlpha(mask, 0.5, 0.5)).toBeCloseTo(0.75, 5);
    expect(sampleMatteAlpha(mask, 0.25, 0.25)).toBeCloseTo(0.4375, 5);
  });

  it('clamps UVs and tolerates empty masks', () => {
    const mask = frame([0, 255, 255, 255]);
    expect(sampleMatteAlpha(mask, -2, -3)).toBe(0);
    expect(sampleMatteAlpha(mask, 4, 5)).toBe(1);
    expect(sampleMatteAlpha({ width: 0, height: 0, alpha: new Uint8Array(0) }, 0.5, 0.5)).toBe(0);
  });
});
