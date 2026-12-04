import { describe, expect, it } from 'vitest';
import {
  isPreviewable,
  PREVIEW_MAX_DURATION,
  PREVIEW_MIN_DURATION,
  previewLoopTarget,
  previewWindow,
} from './preview';

describe('isPreviewable', () => {
  it('previews timed media only', () => {
    expect(isPreviewable('video')).toBe(true);
    expect(isPreviewable('audio')).toBe(true);
    expect(isPreviewable('image')).toBe(false);
  });
});

describe('previewWindow', () => {
  it('returns null for images', () => {
    expect(previewWindow('image', 30)).toBeNull();
  });

  it('falls back to a short start window when the duration is unknown or invalid', () => {
    for (const duration of [undefined, Number.NaN, Number.POSITIVE_INFINITY, 0, -4]) {
      expect(previewWindow('audio', duration)).toEqual({
        start: 0,
        duration: PREVIEW_MIN_DURATION,
      });
    }
  });

  it('plays short sources in full so it never seeks past the end', () => {
    expect(previewWindow('video', 2)).toEqual({ start: 0, duration: 2 });
    expect(previewWindow('audio', 3.2)).toEqual({ start: 0, duration: 3.2 });
  });

  it('caps long sources at the maximum preview length', () => {
    expect(previewWindow('audio', 60)).toEqual({ start: 0, duration: PREVIEW_MAX_DURATION });
    expect(previewWindow('video', 60)).toEqual({ start: 4.8, duration: PREVIEW_MAX_DURATION });
  });

  it('starts video slightly past the first frame and stays inside the source', () => {
    const window = previewWindow('video', 12);
    expect(window).not.toBeNull();
    expect(window?.start).toBeCloseTo(0.96);
    expect(window?.duration).toBe(5);
    expect((window?.start ?? 0) + (window?.duration ?? 0)).toBeLessThanOrEqual(12);
  });

  it('never starts before zero when the source is exactly the maximum length', () => {
    expect(previewWindow('video', 5)).toEqual({ start: 0, duration: 5 });
  });

  it('rounds floating point noise in the start offset', () => {
    const window = previewWindow('video', 62.5);
    expect(window?.start).toBe(5);
    expect(window?.duration).toBe(5);
  });
});

describe('previewLoopTarget', () => {
  const window = { start: 4, duration: 3 };

  it('returns null while playback is inside the window', () => {
    expect(previewLoopTarget(4, window)).toBeNull();
    expect(previewLoopTarget(6.9, window)).toBeNull();
  });

  it('rewinds to the window start at or just before the end', () => {
    expect(previewLoopTarget(6.95, window)).toBe(4);
    expect(previewLoopTarget(8.2, window)).toBe(4);
  });

  it('ignores a non-finite playhead', () => {
    expect(previewLoopTarget(Number.NaN, window)).toBeNull();
  });
});
