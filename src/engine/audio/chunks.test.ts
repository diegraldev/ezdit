import { describe, expect, it, vi } from 'vitest';
import type { Clip, Project, Transform } from '@/state/schema';
import { type AudioChunk, type DecodedAudio, renderMixdownChunks } from './chunks';

const transform: Transform = {
  x: 0,
  y: 0,
  width: 0,
  height: 0,
  scale: 1,
  rotation: 0,
  opacity: 1,
  radius: 0,
};

function makeClip(overrides: Partial<Clip> = {}): Clip {
  return {
    id: 'voice',
    name: 'Voice',
    kind: 'audio',
    start: 0,
    duration: 1,
    sourceIn: 0,
    mediaId: 'asset-voice',
    transform,
    keyframes: {},
    volume: 1,
    fadeIn: 0,
    fadeOut: 0,
    videoFadeIn: 0,
    videoFadeOut: 0,
    muted: false,
    effects: { cursor: false, motionBlur: 0 },
    ...overrides,
  };
}

function makeProject(clip: Clip | null): Project {
  return {
    version: 1,
    id: 'project',
    name: 'Project',
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    canvas: { width: 1920, height: 1080, fps: 60 },
    background: { type: 'color', from: '#000000', to: '#000000', angle: 0, blur: 0 },
    tracks: [
      {
        id: 'audio',
        kind: 'audio',
        name: 'Audio',
        muted: false,
        locked: false,
        clips: clip ? [clip] : [],
      },
    ],
    captions: [],
  };
}

function decoded(value: number, duration: number, sampleRate = 8000, channels = 2): DecodedAudio {
  const frames = Math.ceil(duration * sampleRate);
  const data = Array.from({ length: channels }, () => new Float32Array(frames).fill(value));
  return {
    sampleRate,
    numberOfChannels: channels,
    duration,
    getChannelData(index) {
      return data[Math.min(index, channels - 1)] ?? data[0] ?? new Float32Array(0);
    },
  };
}

async function collect(
  project: Project,
  settings: Parameters<typeof renderMixdownChunks>[1],
  loader: Parameters<typeof renderMixdownChunks>[2],
): Promise<AudioChunk[]> {
  const chunks: AudioChunk[] = [];
  for await (const chunk of renderMixdownChunks(project, settings, loader)) chunks.push(chunk);
  return chunks;
}

describe('renderMixdownChunks', () => {
  it('streams bounded chunks with the master gain applied', async () => {
    const load = vi.fn(async () => decoded(1, 1));
    const chunks = await collect(
      makeProject(makeClip()),
      { sampleRate: 8000, channels: 2, chunkSeconds: 0.25, decodeSeconds: 0.5, masterVolume: 0.5 },
      load,
    );

    expect(chunks).toHaveLength(4);
    expect(chunks.map((chunk) => chunk.frames)).toEqual([2000, 2000, 2000, 2000]);
    expect(chunks.map((chunk) => chunk.timestamp)).toEqual([0, 0.25, 0.5, 0.75]);
    for (const chunk of chunks) {
      expect(chunk.sampleRate).toBe(8000);
      expect(chunk.channels).toHaveLength(2);
      expect(chunk.channels[0]?.[0]).toBeCloseTo(0.5, 6);
      expect(chunk.channels[1]?.[1999]).toBeCloseTo(0.5, 6);
    }
    // Two 0.5 s decode windows cover the one-second clip.
    expect(load).toHaveBeenCalledTimes(2);
  });

  it('maps an export range onto a zero-based output timeline', async () => {
    const seen: Array<[number, number]> = [];
    const chunks = await collect(
      makeProject(makeClip({ start: 0, duration: 2, sourceIn: 0.5 })),
      { range: { start: 0.5, end: 1.5 }, sampleRate: 8000, chunkSeconds: 0.25 },
      async (_assetId, start, end) => {
        seen.push([start, end]);
        return decoded(0.25, 1);
      },
    );
    expect(chunks).toHaveLength(4);
    expect(chunks[0]?.timestamp).toBe(0);
    expect(chunks[0]?.channels[0]?.[0]).toBeCloseTo(0.25, 6);
    expect(seen[0]?.[0]).toBeCloseTo(1, 6);
    expect(seen[0]?.[1]).toBeCloseTo(2, 6);
  });

  it('skips assets the media engine reports as silent', async () => {
    const load = vi.fn(async () => decoded(1, 1));
    const chunks = await collect(
      makeProject(makeClip()),
      { sampleRate: 8000, hasAudio: () => false },
      load,
    );
    expect(chunks).toEqual([]);
    expect(load).not.toHaveBeenCalled();
  });

  it('keeps going with silence when a decoder fails, and reports it once', async () => {
    const warnings: string[] = [];
    const chunks = await collect(
      makeProject(makeClip()),
      { sampleRate: 8000, chunkSeconds: 0.5, onWarning: (message) => warnings.push(message) },
      async () => {
        throw new Error('decode failed');
      },
    );
    expect(chunks).toHaveLength(2);
    expect(chunks[0]?.channels[0]?.[0]).toBe(0);
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toContain('Could not mix audio');
  });

  it('cancels before decoding when the signal is already aborted', async () => {
    const controller = new AbortController();
    controller.abort();
    const iterator = renderMixdownChunks(
      makeProject(makeClip()),
      { signal: controller.signal },
      async () => decoded(1, 1),
    );
    await expect(iterator.next()).rejects.toMatchObject({ name: 'AbortError' });
  });

  it('yields nothing when no clip is audible', async () => {
    const chunks = await collect(makeProject(null), { sampleRate: 8000 }, async () =>
      decoded(1, 1),
    );
    expect(chunks).toEqual([]);
  });
});
