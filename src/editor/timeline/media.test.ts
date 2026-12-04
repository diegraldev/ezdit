import { describe, expect, it } from 'vitest';
import type { Waveform } from '@/engine/media';
import { filmstripFrameUrl, fromEngineFilmstrip, fromEngineWaveform } from './media';

describe('media adapters', () => {
  it('turns interleaved min/max peaks into positive amplitudes', () => {
    const peaks = new Float32Array([-0.2, 0.4, -0.9, 0.1, 0, 0]);
    const waveform: Waveform = {
      sampleRate: 48_000,
      channels: 2,
      duration: 1,
      start: 0,
      buckets: 3,
      peaks,
    };
    const adapted = fromEngineWaveform(waveform).peaks;
    expect(adapted).toHaveLength(3);
    expect(adapted[0]).toBeCloseTo(0.4);
    expect(adapted[1]).toBeCloseTo(0.9);
    expect(adapted[2]).toBe(0);
  });

  it('adapts engine filmstrips into timeline frames', () => {
    const blob = new Blob(['x']);
    const adapted = fromEngineFilmstrip({
      width: 160,
      height: 90,
      frames: [{ time: 1.5, blob }],
    });
    expect(adapted.width).toBe(160);
    expect(adapted.frames[0]?.time).toBe(1.5);
    expect(adapted.frames[0]?.blob).toBe(blob);
  });

  it('prefers an explicit frame URL', () => {
    expect(filmstripFrameUrl({ time: 0, url: 'blob:test' })).toBe('blob:test');
    expect(filmstripFrameUrl({ time: 0 })).toBeUndefined();
  });
});
