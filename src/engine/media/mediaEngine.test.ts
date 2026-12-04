import { afterEach, describe, expect, it } from 'vitest';
import { MediaEngine } from './mediaEngine';
import type { MediaAsset, MediaMetadata } from './types';

function metadata(overrides: Partial<MediaMetadata>): MediaMetadata {
  return {
    kind: 'audio',
    duration: 10,
    width: 0,
    height: 0,
    fps: null,
    videoCodec: null,
    audioCodec: 'aac',
    hasVideo: false,
    hasAudio: true,
    rotation: 0,
    sampleRate: 48000,
    channels: 2,
    bitrate: null,
    fileSize: 3,
    mimeType: 'audio/mp4',
    ...overrides,
  };
}

function asset(id: string, overrides: Partial<MediaMetadata>): MediaAsset {
  const file = new File([new Uint8Array([1, 2, 3])], `${id}.m4a`, { type: 'audio/mp4' });
  return {
    id,
    name: file.name,
    file,
    metadata: metadata(overrides),
    fingerprint: `${id}:3:0`,
  };
}

describe('MediaEngine', () => {
  let engine: MediaEngine | null = null;

  afterEach(() => {
    engine?.dispose();
    engine = null;
  });

  it('registers assets and rejects operations the asset cannot support', async () => {
    engine = new MediaEngine();
    const audio = asset('audio', {});
    const video = asset('video', {
      kind: 'video',
      hasVideo: true,
      videoCodec: 'avc',
      width: 1920,
      height: 1080,
      fps: 30,
    });
    engine.register(audio);
    engine.register(video);

    expect(engine.listAssets().map((item) => item.id)).toEqual(['audio', 'video']);
    expect(engine.getAsset('video').metadata.width).toBe(1920);
    await expect(engine.getFilmstrip(audio.id)).rejects.toMatchObject({ code: 'no-video' });
    await expect(engine.getFilmstrip(video.id)).rejects.toMatchObject({
      code: 'unsupported',
    });
  });

  it('refuses work after dispose', () => {
    engine = new MediaEngine();
    engine.dispose();
    expect(() => engine?.register(asset('audio', {}))).toThrow(/disposed/);
  });
});
