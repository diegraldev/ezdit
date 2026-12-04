import { describe, test } from 'vitest';
import { type AudioChunk, type DecodedAudio, renderMixdownChunks } from '@/engine/audio/chunks';
import {
  audioCrossfadeSeconds,
  clipGainAt,
  collectAudioPlacements,
  normalizeAudioRange,
  placementSourceRange,
} from '@/engine/audio/envelope';
import {
  audioFrameCount,
  mixAudioWindow,
  normalizeChunkFrames,
  planAudioWindows,
  sourceWindowFrames,
} from '@/engine/audio/mix';
import {
  audioAudibilityKey,
  audioGainKey,
  audioStructureKey,
  buildClipEnvelope,
  planAudioSegment,
  planAudioWindow,
  sampleGainEnvelope,
  trackSoloed,
  trackVolume,
} from '@/engine/audio/schedule';
import type { Project } from '@/state/schema';
import { makeClip, makeProject, makeTrack } from './fixtures';
import { floats, golden } from './harness';

function audioProject(): Project {
  return makeProject([
    makeTrack('video', 'video', [
      makeClip('screen', { kind: 'screen', start: 0, duration: 4, mediaId: 'asset-screen' }),
      makeClip('still', { kind: 'image', start: 4, duration: 1, mediaId: undefined }),
    ]),
    makeTrack(
      'audio',
      'audio',
      [
        makeClip('narration', { start: 2, duration: 8, sourceIn: 1, fadeIn: 0.5, fadeOut: 0.5 }),
        makeClip('muted', { start: 10, duration: 1, muted: true }),
      ],
      { volume: 0.5 },
    ),
    makeTrack('muted-track', 'audio', [makeClip('ignored')], { muted: true }),
    makeTrack('solo', 'audio', [makeClip('solo-clip', { start: 0, duration: 2 })], {
      solo: true,
    } as never),
  ]);
}

function placement(overrides: Record<string, unknown> = {}) {
  return {
    clipId: 'clip',
    clipName: 'Clip',
    trackId: 'track',
    assetId: 'asset',
    kind: 'audio' as const,
    start: 0,
    end: 1,
    sourceIn: 0,
    volume: 1,
    fadeIn: 0,
    fadeOut: 0,
    crossfadeIn: 0,
    crossfadeOut: 0,
    muted: false,
    ...overrides,
  };
}

function pcm(value: number, frames: number, channels = 1, sampleRate = 4, start = 0) {
  return {
    channels: Array.from({ length: channels }, () => new Float32Array(frames).fill(value)),
    sampleRate,
    start,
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

async function collectChunks(project: Project): Promise<AudioChunk[]> {
  const chunks: AudioChunk[] = [];
  for await (const chunk of renderMixdownChunks(
    project,
    { sampleRate: 8000, channels: 2, chunkSeconds: 0.25, decodeSeconds: 0.5, masterVolume: 0.5 },
    async () => decoded(1, 1),
  )) {
    chunks.push(chunk);
  }
  return chunks;
}

function summarizeChunk(chunk: AudioChunk) {
  return {
    index: chunk.index,
    startFrame: chunk.startFrame,
    endFrame: chunk.endFrame,
    frames: chunk.frames,
    timestamp: chunk.timestamp,
    duration: chunk.duration,
    sampleRate: chunk.sampleRate,
    channels: chunk.channels.map((channel) => {
      let min = Number.POSITIVE_INFINITY;
      let max = Number.NEGATIVE_INFINITY;
      for (const value of channel) {
        min = Math.min(min, value);
        max = Math.max(max, value);
      }
      return {
        length: channel.length,
        first: floats(channel.slice(0, 4)),
        last: floats(channel.slice(-4)),
        min,
        max,
      };
    }),
  };
}

describe('engine/audio/envelope golden', () => {
  test('placements and gain', () => {
    const project = audioProject();
    const placements = collectAudioPlacements(project);
    golden('audio-envelope', [
      {
        name: 'placements',
        input: { project: 'audio' },
        output: {
          placements,
          ids: placements.map((item) => item.clipId),
          range: normalizeAudioRange(project),
          rangeExplicit: normalizeAudioRange(project, { start: 3, end: 4 }),
        },
      },
      {
        name: 'crossfade',
        input: { previous: [0, 2], next: [1.5, 2] },
        output: {
          explicit: audioCrossfadeSeconds(
            makeClip('a', { start: 0, duration: 2 }),
            makeClip('b', { start: 1.5, duration: 2, crossfade: 0.5 }),
          ),
          touching: audioCrossfadeSeconds(
            makeClip('a', { start: 0, duration: 2 }),
            makeClip('b', { start: 2, duration: 2 }),
          ),
        },
      },
      {
        name: 'gain',
        input: { times: [0, 0.25, 0.5, 1] },
        output: {
          gains: [0, 0.25, 0.5, 1].map((time) =>
            clipGainAt(
              placement({ start: 0, end: 1, volume: 1, fadeIn: 0.5, fadeOut: 0.5 }) as never,
              time,
            ),
          ),
          sourceRange: placementSourceRange(
            placement({ start: 0, end: 2, sourceIn: 1 }) as never,
            0.5,
            1.5,
          ),
          outside: placementSourceRange(placement({ start: 0, end: 2 }) as never, 3, 4),
        },
      },
    ]);
  });
});

describe('engine/audio/schedule golden', () => {
  test('schedule', () => {
    const project = audioProject();
    const plan = planAudioWindow(project, 4, 2);
    const segment = planAudioSegment(project, 'narration', 4, 6);
    const placements = collectAudioPlacements(project);
    const first = placements[0];
    const envelope = first ? buildClipEnvelope(first, 0, 2) : [];
    golden('audio-schedule', [
      {
        name: 'window',
        input: { from: 4, horizon: 2 },
        output: {
          plan,
          segment,
          exportRange: [0, 30].map((time) => planAudioWindow(project, time, 0.5)),
        },
      },
      {
        name: 'keys',
        input: { project: 'audio' },
        output: {
          structure: audioStructureKey(project),
          audibility: audioAudibilityKey(project),
          gain: audioGainKey(project),
          trackVolume: [
            trackVolume(project.tracks[1]),
            trackVolume(undefined),
            trackVolume(
              project.tracks[1] ? ({ ...project.tracks[1], volume: 9 } as never) : undefined,
            ),
          ],
          soloed: project.tracks.map((track) => trackSoloed(track)),
        },
      },
      {
        name: 'envelope',
        input: { times: [0, 0.25, 0.5, 1, 1.5, 2] },
        output: {
          envelope,
          sampled: [0, 0.25, 0.5, 1, 1.5, 2].map((time) => sampleGainEnvelope(envelope, time)),
        },
      },
    ]);
  });
});

describe('engine/audio/mix golden', () => {
  test('mix', () => {
    const out = [new Float32Array(4), new Float32Array(4)];
    mixAudioWindow(out, {
      outStartFrame: 0,
      sampleRate: 4,
      timelineStart: 0,
      placement: placement({ volume: 0.5 }) as never,
      source: pcm(1, 4),
    });
    const resampled = [new Float32Array(4)];
    mixAudioWindow(resampled, {
      outStartFrame: 0,
      sampleRate: 4,
      timelineStart: 0,
      placement: placement() as never,
      source: { channels: [new Float32Array([0, 1])], sampleRate: 2, start: 0 },
    });
    const later = [new Float32Array(2)];
    mixAudioWindow(later, {
      outStartFrame: 2,
      sampleRate: 2,
      timelineStart: 10,
      placement: placement({ start: 10, end: 12, sourceIn: 20 }) as never,
      source: { channels: [new Float32Array([0, 0, 0, 1])], sampleRate: 2, start: 20 },
    });
    const master = [new Float32Array(2)];
    mixAudioWindow(master, {
      outStartFrame: 0,
      sampleRate: 2,
      timelineStart: 0,
      placement: placement({ volume: 0.5 }) as never,
      source: pcm(1, 2, 1, 2),
      masterGain: 0.5,
    });
    golden('audio-mix', [
      {
        name: 'windows',
        input: { totalFrames: 10, sampleRate: 8, chunkFrames: 4 },
        output: {
          windows: planAudioWindows(10, 8, 4),
          empty: planAudioWindows(0, 48_000, 24_000),
        },
      },
      {
        name: 'mixAudioWindow',
        input: { cases: ['mono', 'resample', 'offset', 'master'] },
        output: {
          mono: out.map(floats),
          resampled: resampled.map(floats),
          later: later.map(floats),
          master: master.map(floats),
        },
      },
      {
        name: 'frames',
        input: { durations: [1, 0.73, 0] },
        output: {
          audioFrameCount: [1, 0.73, 0].map((duration) => audioFrameCount(duration, 48_000)),
          sourceWindowFrames: sourceWindowFrames(0.5, 1.5, 48_000),
          normalizeChunkFrames: [normalizeChunkFrames(0, 48_000), normalizeChunkFrames(1, 48_000)],
        },
      },
    ]);
  });
});

describe('engine/audio/chunks golden', () => {
  test('mixdown chunks', async () => {
    const project = makeProject([
      makeTrack('audio', 'audio', [makeClip('voice', { start: 0, duration: 1 })]),
    ]);
    const chunks = await collectChunks(project);
    golden('audio-chunks', [
      {
        name: 'mixdown',
        input: { sampleRate: 8000, channels: 2, chunkSeconds: 0.25, masterVolume: 0.5 },
        output: chunks.map(summarizeChunk),
      },
      {
        name: 'silent',
        input: { project: 'no clips' },
        output: await collectChunks(makeProject([makeTrack('audio', 'audio', [])])),
      },
    ]);
  });
});
