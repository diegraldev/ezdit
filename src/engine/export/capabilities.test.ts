import { afterEach, describe, expect, it } from 'vitest';
import {
  detectExportCapabilities,
  planCodecCandidates,
  resetCapabilityCache,
  selectSupportedPlan,
} from './capabilities';
import type { ProbedCodecPlan } from './types';

function probed(overrides: Partial<ProbedCodecPlan>): ProbedCodecPlan {
  return {
    container: 'mp4',
    videoCodec: 'avc',
    audioCodec: 'aac',
    label: 'MP4 · H.264 + AAC',
    videoSupported: true,
    audioSupported: true,
    hardwareAcceleration: 'prefer-hardware',
    ...overrides,
  };
}

afterEach(() => {
  resetCapabilityCache();
});

describe('planCodecCandidates', () => {
  it('prefers MP4/H.264 and falls back to WebM', () => {
    const labels = planCodecCandidates('auto', true).map((plan) => plan.label);
    expect(labels[0]).toBe('MP4 · H.264 + AAC');
    expect(labels).toContain('WebM · VP9 + Opus');
  });

  it('restricts to the requested container', () => {
    expect(planCodecCandidates('mp4', true).every((plan) => plan.container === 'mp4')).toBe(true);
    expect(planCodecCandidates('webm', true).every((plan) => plan.container === 'webm')).toBe(true);
  });

  it('drops audio codecs when audio is off', () => {
    expect(planCodecCandidates('auto', false).every((plan) => plan.audioCodec === null)).toBe(true);
  });
});

describe('selectSupportedPlan', () => {
  it('picks the first fully supported candidate', () => {
    const chosen = selectSupportedPlan([
      probed({ videoSupported: false }),
      probed({ container: 'webm', videoCodec: 'vp9', audioCodec: 'opus', label: 'webm' }),
    ]);
    expect(chosen?.container).toBe('webm');
  });

  it('skips candidates whose audio encoder is missing', () => {
    const chosen = selectSupportedPlan([
      probed({ audioSupported: false }),
      probed({ container: 'webm', videoCodec: 'vp9', audioCodec: 'opus', label: 'webm' }),
    ]);
    expect(chosen?.container).toBe('webm');
  });

  it('accepts a video-only candidate when audio is disabled', () => {
    const chosen = selectSupportedPlan([probed({ audioCodec: null, audioSupported: false })]);
    expect(chosen?.videoCodec).toBe('avc');
  });
});

describe('detectExportCapabilities', () => {
  it('reports a readable, non-throwing result without WebCodecs', async () => {
    const capabilities = await detectExportCapabilities({ width: 1920, height: 1080, fps: 60 });
    expect(capabilities.webCodecs).toBe(typeof VideoEncoder !== 'undefined');
    expect(capabilities.offscreenCanvas).toBe(typeof OffscreenCanvas !== 'undefined');
    expect(capabilities.candidates.length).toBeGreaterThan(0);
    expect(capabilities.notes.length).toBeGreaterThan(0);
    if (typeof VideoEncoder === 'undefined' || typeof OffscreenCanvas === 'undefined') {
      expect(capabilities.available).toBe(false);
      expect(capabilities.chosen).toBeNull();
    }
  });

  it('caches probes for the same settings', async () => {
    const first = await detectExportCapabilities({ width: 1280, height: 720, fps: 30 });
    const second = await detectExportCapabilities({ width: 1280, height: 720, fps: 30 });
    expect(second).toBe(first);
  });
});
