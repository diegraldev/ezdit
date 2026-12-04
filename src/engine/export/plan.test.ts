import { describe, expect, it } from 'vitest';
import type { ZoomSegment } from '@/engine/autoedit/types';
import { createDemoProject } from '@/state/schema';
import { ExportError } from './errors';
import {
  applyCodecSelection,
  aspectRatio,
  buildAutoReframe,
  createCropSampler,
  ensureExportExtension,
  estimateExportBytes,
  estimateVideoBitrate,
  exportFilename,
  frameCount,
  normalizeFps,
  planExport,
  resolveAudioSettings,
  resolveExportRange,
  resolveExportSize,
} from './plan';

describe('resolveExportSize', () => {
  const project = createDemoProject();

  it('keeps the source aspect and resolution', () => {
    expect(resolveExportSize(project, {})).toEqual({ width: 1920, height: 1080, aspect: 16 / 9 });
    expect(resolveExportSize(project, { aspect: '16:9' })).toEqual({
      width: 1920,
      height: 1080,
      aspect: 16 / 9,
    });
  });

  it('derives vertical and square sizes from the project short side', () => {
    expect(resolveExportSize(project, { aspect: '9:16' })).toEqual({
      width: 1080,
      height: 1920,
      aspect: 9 / 16,
    });
    expect(resolveExportSize(project, { aspect: '1:1' })).toEqual({
      width: 1080,
      height: 1080,
      aspect: 1,
    });
  });

  it('matches the shell resolution cards for fixed aspects', () => {
    expect(resolveExportSize(project, { resolution: '720p', aspect: '9:16' })).toEqual({
      width: 720,
      height: 1280,
      aspect: 9 / 16,
    });
    expect(resolveExportSize(project, { resolution: '4k', aspect: '16:9' })).toEqual({
      width: 3840,
      height: 2160,
      aspect: 16 / 9,
    });
    expect(resolveExportSize(project, { resolution: '4k', aspect: '1:1' })).toEqual({
      width: 2160,
      height: 2160,
      aspect: 1,
    });
  });

  it('derives the missing dimension and rounds to even pixels', () => {
    const size = resolveExportSize(project, { width: 1280, aspect: '9:16' });
    expect(size.width).toBe(1280);
    expect(size.height % 2).toBe(0);
    expect(size.height).toBe(2276);
    const even = resolveExportSize(project, { width: 1001, height: 563 });
    expect(even.width).toBe(1000);
    expect(even.height).toBe(562);
  });
});

describe('aspectRatio', () => {
  it('falls back to the project canvas', () => {
    expect(aspectRatio(undefined, createDemoProject())).toBeCloseTo(16 / 9, 6);
  });
});

describe('resolveExportRange', () => {
  it('clamps to the project and rejects an empty range', () => {
    const project = createDemoProject();
    expect(resolveExportRange(project, { start: -1, end: 100 })).toEqual({
      start: 0,
      end: 27,
      duration: 27,
    });
    expect(resolveExportRange(project, { start: 2, end: 5 })).toEqual({
      start: 2,
      end: 5,
      duration: 3,
    });
    expect(() => resolveExportRange(project, { start: 5, end: 5 })).toThrow(ExportError);
    try {
      resolveExportRange(project, { start: 5, end: 5 });
    } catch (error) {
      expect(error).toMatchObject({ code: 'invalid-range' });
    }
  });
});

describe('timing helpers', () => {
  it('counts exact and fractional frame rates without drift', () => {
    expect(frameCount(10, 30)).toBe(300);
    expect(frameCount(10, 29.97)).toBe(300);
    expect(frameCount(10, 59.94)).toBe(600);
    expect(frameCount(0.01, 60)).toBe(1);
  });

  it('normalizes frame rate to three decimals', () => {
    expect(normalizeFps(29.97, 60)).toBe(29.97);
    expect(normalizeFps(undefined, 60)).toBe(60);
    expect(() => normalizeFps(0, 60)).toThrow(ExportError);
  });
});

describe('resolveAudioSettings', () => {
  it('defaults to stereo 48 kHz and 192 kbps', () => {
    expect(resolveAudioSettings(undefined)).toMatchObject({
      enabled: true,
      sampleRate: 48_000,
      channels: 2,
      bitrate: 192_000,
    });
  });

  it('uses a mono default bitrate and respects overrides', () => {
    expect(resolveAudioSettings({ channels: 1 }).bitrate).toBe(128_000);
    expect(resolveAudioSettings({ bitrate: 96_000, sampleRate: 44_100 }).bitrate).toBe(96_000);
    expect(resolveAudioSettings(false).enabled).toBe(false);
  });
});

describe('createCropSampler', () => {
  const project = createDemoProject();

  it('centres a 9:16 crop with no stretching', () => {
    const sampler = createCropSampler(project, 1080, 1920);
    const crop = sampler(0);
    expect(crop.width / crop.height).toBeCloseTo(9 / 16, 6);
    expect(crop.height).toBe(1080);
    expect(crop.width).toBeCloseTo(607.5, 6);
    expect(crop.x).toBeCloseTo((1920 - crop.width) / 2, 6);
    expect(crop.y).toBeCloseTo(0, 6);
    expect(crop.x).toBeGreaterThanOrEqual(0);
    expect(crop.x + crop.width).toBeLessThanOrEqual(1920);
  });

  it('samples a reframe path and clamps the crop inside the canvas', () => {
    const sampler = createCropSampler(project, 1080, 1920, [
      { t: 0, cx: 0.8, cy: 0.5, w: 0.3, h: 1 },
    ]);
    const crop = sampler(1);
    expect(crop.width / crop.height).toBeCloseTo(9 / 16, 6);
    expect(crop.x).toBeCloseTo(1536 - crop.width / 2, 6);
    expect(crop.x + crop.width).toBeLessThanOrEqual(1920 + 1e-6);
  });
});

describe('buildAutoReframe', () => {
  it('follows the fixed focus of an active zoom', () => {
    const segment: ZoomSegment = {
      id: 'zoom',
      start: 0,
      end: 5,
      scale: 2,
      focus: { mode: 'fixed', x: 0.25, y: 0.25 },
      ease: 'easeInOut',
    };
    const frames = buildAutoReframe([segment], 5, 1920, 1080, 9 / 16, 10);
    expect(frames).toHaveLength(51);
    expect(frames[25]?.cx).toBeCloseTo(0.25, 2);
    expect(frames[25]?.cy).toBeCloseTo(0.25, 2);
    expect(frames[25]?.w).toBeCloseTo(607.5 / 1920, 4);
  });

  it('returns no path without zooms', () => {
    expect(buildAutoReframe([], 5, 1920, 1080, 9 / 16)).toEqual([]);
  });
});

describe('bitrate planning', () => {
  it('scales with pixels, fps and quality', () => {
    const hd = estimateVideoBitrate(1920, 1080, 60, 'high');
    const uhd = estimateVideoBitrate(3840, 2160, 30, 'high');
    const low = estimateVideoBitrate(1920, 1080, 60, 'low');
    expect(hd).toBeGreaterThan(10_000_000);
    expect(uhd).toBeGreaterThan(hd);
    expect(low).toBeLessThan(hd);
    expect(estimateVideoBitrate(320, 180, 30, 'low')).toBeGreaterThanOrEqual(1_000_000);
  });

  it('estimates the muxed size', () => {
    const bytes = estimateExportBytes(10_000_000, 192_000, 60, true);
    expect(bytes).toBeGreaterThan((10_000_000 / 8) * 60);
    expect(estimateExportBytes(10_000_000, 192_000, 60, false)).toBeLessThan(bytes);
  });
});

describe('planExport', () => {
  it('plans a full project export', () => {
    const project = createDemoProject();
    const plan = planExport(project, {});
    expect(plan.width).toBe(1920);
    expect(plan.height).toBe(1080);
    expect(plan.fps).toBe(60);
    expect(plan.frames).toBe(1620);
    expect(plan.duration).toBe(27);
    expect(plan.audio).toBe(false);
    expect(plan.container).toBe('mp4');
    expect(plan.estimatedBytes).toBeGreaterThan(0);
  });

  it('adds audio when an audible clip has media', () => {
    const project = createDemoProject();
    const mic = project.tracks.find((track) => track.id === 'track-mic')?.clips[0];
    if (!mic) throw new Error('missing demo mic');
    mic.mediaId = 'asset-mic';
    const plan = planExport(project, { audio: { channels: 1, bitrate: 96_000 } });
    expect(plan.audio).toBe(true);
    expect(plan.audioChannels).toBe(1);
    expect(plan.audioBitrate).toBe(96_000);
  });

  it('plans a 9:16 crop', () => {
    const project = createDemoProject();
    const plan = planExport(project, { aspect: '9:16' });
    expect(plan.width).toBe(1080);
    expect(plan.height).toBe(1920);
    expect(plan.crop.width / plan.crop.height).toBeCloseTo(9 / 16, 6);
  });

  it('switches Opus audio to its native 48 kHz', () => {
    const project = createDemoProject();
    const mic = project.tracks.find((track) => track.id === 'track-mic')?.clips[0];
    if (!mic) throw new Error('missing demo mic');
    mic.mediaId = 'asset-mic';
    const plan = planExport(project, { audio: { sampleRate: 44_100 } });
    const applied = applyCodecSelection(plan, {
      container: 'webm',
      videoCodec: 'vp9',
      audioCodec: 'opus',
      hardwareAcceleration: 'no-preference',
    });
    expect(applied.audio).toBe(true);
    expect(applied.audioSampleRate).toBe(48_000);
  });

  it('drops audio when the codec selection has none', () => {
    const project = createDemoProject();
    const mic = project.tracks.find((track) => track.id === 'track-mic')?.clips[0];
    if (!mic) throw new Error('missing demo mic');
    mic.mediaId = 'asset-mic';
    const plan = planExport(project, {});
    const applied = applyCodecSelection(plan, {
      container: 'webm',
      videoCodec: 'vp9',
      audioCodec: null,
      hardwareAcceleration: 'no-preference',
    });
    expect(applied.audio).toBe(false);
    expect(applied.container).toBe('webm');
    expect(applied.estimatedBytes).toBeLessThan(plan.estimatedBytes);
  });
});

describe('exportFilename', () => {
  it('sanitizes project names and follows the container', () => {
    expect(exportFilename('Ship faster / v2', 'mp4')).toBe('Ship-faster-v2.mp4');
    expect(exportFilename('***', 'webm')).toBe('export.webm');
  });

  it('rewrites a shell-provided .mp4 name when WebM wins the fallback', () => {
    expect(ensureExportExtension('demo.mp4', 'webm')).toBe('demo.webm');
    expect(ensureExportExtension('demo', 'mp4')).toBe('demo.mp4');
    expect(ensureExportExtension('demo.mov', 'webm')).toBe('demo.webm');
  });
});
