import { describe, expect, it } from 'vitest';
import {
  aspectForCanvas,
  canvasFor,
  defaultFilename,
  estimateFrameCount,
  estimateSizeBytes,
  qualityLevelFor,
  resolutionFor,
  sanitizeFilename,
} from './exportSettings';

describe('resolutionFor', () => {
  it('maps ids to pixel sizes', () => {
    expect(resolutionFor('1080p')).toMatchObject({ width: 1920, height: 1080 });
    expect(resolutionFor('4k')).toMatchObject({ width: 3840, height: 2160 });
  });
});

describe('canvasFor', () => {
  it('keeps the short side across delivery shapes', () => {
    expect(canvasFor('1080p', '16:9')).toEqual({ width: 1920, height: 1080 });
    expect(canvasFor('1080p', '9:16')).toEqual({ width: 1080, height: 1920 });
    expect(canvasFor('1080p', '1:1')).toEqual({ width: 1080, height: 1080 });
    expect(canvasFor('4k', '9:16')).toEqual({ width: 2160, height: 3840 });
    expect(canvasFor('720p', '1:1')).toEqual({ width: 720, height: 720 });
  });
});

describe('aspectForCanvas', () => {
  it('detects landscape, portrait and square projects', () => {
    expect(aspectForCanvas({ width: 1920, height: 1080 })).toBe('16:9');
    expect(aspectForCanvas({ width: 1080, height: 1920 })).toBe('9:16');
    expect(aspectForCanvas({ width: 1080, height: 1080 })).toBe('1:1');
  });
});

describe('qualityLevelFor', () => {
  it('maps to mediabunny quality levels', () => {
    expect(qualityLevelFor('draft')).toBe('low');
    expect(qualityLevelFor('balanced')).toBe('high');
    expect(qualityLevelFor('best')).toBe('very-high');
  });
});

describe('estimateSizeBytes', () => {
  const base = { resolution: '1080p', aspect: '16:9', fps: 60, quality: 'balanced' } as const;

  it('grows with duration, resolution and quality', () => {
    const short = estimateSizeBytes(base, 10);
    const long = estimateSizeBytes(base, 20);
    expect(long).toBe(short * 2);
    expect(estimateSizeBytes({ ...base, resolution: '4k' }, 10)).toBeGreaterThan(short);
    expect(estimateSizeBytes({ ...base, quality: 'best' }, 10)).toBeGreaterThan(short);
    expect(estimateSizeBytes({ ...base, quality: 'draft' }, 10)).toBeLessThan(short);
  });

  it('follows the delivery shape', () => {
    expect(estimateSizeBytes({ ...base, aspect: '9:16' }, 10)).toBe(estimateSizeBytes(base, 10));
    expect(estimateSizeBytes({ ...base, aspect: '1:1' }, 10)).toBeLessThan(
      estimateSizeBytes(base, 10),
    );
  });

  it('is zero for an empty timeline', () => {
    expect(estimateSizeBytes(base, 0)).toBe(0);
  });
});

describe('estimateFrameCount', () => {
  it('rounds up and never returns zero', () => {
    expect(estimateFrameCount(1, 30)).toBe(30);
    expect(estimateFrameCount(1.02, 60)).toBe(62);
    expect(estimateFrameCount(0, 60)).toBe(1);
  });
});

describe('sanitizeFilename', () => {
  it('strips path and control characters and forces .mp4', () => {
    expect(sanitizeFilename('Demo: Ship / faster?')).toBe('Demo-Ship-faster.mp4');
    expect(sanitizeFilename('../../etc/passwd')).toBe('etc-passwd.mp4');
    expect(sanitizeFilename('')).toBe('ezdit-export.mp4');
  });

  it('keeps an existing mp4 extension', () => {
    expect(sanitizeFilename('Launch Demo.MP4')).toBe('Launch-Demo.MP4');
  });

  it('produces a default from the project name', () => {
    expect(defaultFilename('Demo — Ship faster')).toBe('Demo-Ship-faster.mp4');
    expect(defaultFilename('   ')).toBe('ezdit-export.mp4');
  });
});
