import { describe, expect, it } from 'vitest';
import type { DecodedAudio } from '@/engine/audio/chunks';
import { createEmptyProject } from '@/state/factory';
import type { Clip, Project } from '@/state/schema';
import { mixProjectAudio, ProjectAudioError, summarizeProjectAudio } from './projectAudio';

function projectWithAudio(
  start = 2,
  options: { muted?: boolean; mediaId?: string | null } = {},
): Project {
  const base = createEmptyProject();
  const track = base.tracks.find((candidate) => candidate.kind === 'audio');
  if (!track) throw new Error('The blank project has no audio track.');
  const mediaId = options.mediaId === null ? undefined : (options.mediaId ?? 'asset-voice');
  const clip: Clip = {
    id: 'clip-voice',
    name: 'Voice',
    kind: 'audio',
    start,
    duration: 1,
    sourceIn: 0,
    ...(mediaId ? { mediaId } : {}),
    transform: { x: 0, y: 0, width: 0, height: 0, scale: 1, rotation: 0, opacity: 1, radius: 0 },
    keyframes: {},
    volume: 1,
    fadeIn: 0,
    fadeOut: 0,
    videoFadeIn: 0,
    videoFadeOut: 0,
    muted: options.muted ?? false,
    effects: { cursor: false, motionBlur: 0 },
  };
  return {
    ...base,
    tracks: base.tracks.map((candidate) =>
      candidate.id === track.id ? { ...candidate, clips: [clip] } : candidate,
    ),
  };
}

function tone(seconds: number, sampleRate = 16_000, amplitude = 0.4): Float32Array {
  const samples = new Float32Array(Math.round(seconds * sampleRate));
  for (let index = 0; index < samples.length; index += 1) {
    samples[index] = Math.sin((index / sampleRate) * Math.PI * 2 * 220) * amplitude;
  }
  return samples;
}

function loader(samples: Float32Array, sampleRate = 16_000) {
  return async (): Promise<DecodedAudio> => ({
    sampleRate,
    numberOfChannels: 1,
    duration: samples.length / sampleRate,
    getChannelData: () => samples,
  });
}

describe('summarizeProjectAudio', () => {
  it('reports the audible span and clip count', () => {
    expect(summarizeProjectAudio(projectWithAudio(2))).toEqual({
      clips: 1,
      start: 2,
      end: 3,
      duration: 1,
    });
  });

  it('ignores silent, muted and media-less clips', () => {
    expect(summarizeProjectAudio(createEmptyProject())).toBeNull();
    expect(summarizeProjectAudio(projectWithAudio(2, { muted: true }))).toBeNull();
    expect(summarizeProjectAudio(projectWithAudio(2, { mediaId: null }))).toBeNull();
  });
});

describe('mixProjectAudio', () => {
  it('mixes to 16 kHz mono and reports the timeline offset', async () => {
    const progress: number[] = [];
    const mixed = await mixProjectAudio(projectWithAudio(2), {
      load: loader(tone(1)),
      onProgress: (ratio) => progress.push(ratio),
    });
    expect(mixed.sampleRate).toBe(16_000);
    expect(mixed.offset).toBe(2);
    expect(mixed.samples.length).toBe(16_000);
    expect(mixed.samples[0]).toBeCloseTo(0, 2);
    expect(mixed.samples[1]).toBeGreaterThan(0);
    expect(progress.at(-1)).toBe(1);
  });

  it('rejects a timeline with no audible media', async () => {
    await expect(
      mixProjectAudio(createEmptyProject(), { load: loader(tone(1)) }),
    ).rejects.toMatchObject({ code: 'empty' } satisfies Partial<ProjectAudioError>);
  });

  it('rejects digital silence instead of sending it to Whisper', async () => {
    await expect(
      mixProjectAudio(projectWithAudio(0), { load: loader(new Float32Array(16_000)) }),
    ).rejects.toMatchObject({ code: 'silent' } satisfies Partial<ProjectAudioError>);
  });

  it('reports a decode warning and still rejects an all-silent mix', async () => {
    const warnings: string[] = [];
    const mixed = await mixProjectAudio(projectWithAudio(2), {
      load: async () => {
        throw new Error('This file has no audio track.');
      },
      onWarning: (message) => warnings.push(message),
    }).catch((error: unknown) => error);
    // A failed decode yields silence; the mix reports it as silent, not as a crash.
    expect(mixed).toBeInstanceOf(ProjectAudioError);
    expect((mixed as ProjectAudioError).code).toBe('silent');
    expect(warnings.length).toBeGreaterThan(0);
  });
});
