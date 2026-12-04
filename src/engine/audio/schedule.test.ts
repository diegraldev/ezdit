import { describe, expect, it } from 'vitest';
import type { Clip, Project, Track, Transform } from '@/state/schema';
import { collectAudioPlacements } from './envelope';
import {
  audioAudibilityKey,
  audioGainKey,
  audioStructureKey,
  buildClipEnvelope,
  planAudioSegment,
  planAudioWindow,
  sampleGainEnvelope,
  trackVolume,
} from './schedule';

const transform: Transform = {
  x: 0,
  y: 0,
  width: 1920,
  height: 1080,
  scale: 1,
  rotation: 0,
  opacity: 1,
  radius: 0,
};

function makeClip(id: string, overrides: Partial<Clip> = {}): Clip {
  return {
    id,
    name: id,
    kind: 'audio',
    start: 0,
    duration: 2,
    sourceIn: 0,
    mediaId: `asset-${id}`,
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

function makeTrack(
  id: string,
  kind: Track['kind'],
  clips: Clip[],
  overrides: Partial<Track> = {},
): Track {
  return { id, kind, name: id, muted: false, locked: false, clips, ...overrides };
}

function makeProject(tracks: Track[]): Project {
  return {
    version: 1,
    id: 'project',
    name: 'Project',
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    canvas: { width: 1920, height: 1080, fps: 60 },
    background: { type: 'gradient', from: '#000000', to: '#111111', angle: 0, blur: 0 },
    tracks,
    captions: [],
  };
}

function soloTrack(track: Track): Track {
  return { ...track, solo: true } as Track & { solo: boolean };
}

function withVolume(track: Track, volume: number): Track {
  return { ...track, volume } as Track & { volume: number };
}

describe('planAudioWindow', () => {
  it('maps the transport window onto source time', () => {
    const project = makeProject([
      makeTrack('audio', 'audio', [makeClip('narration', { start: 2, duration: 8, sourceIn: 1 })]),
    ]);

    const plan = planAudioWindow(project, 4, 2);

    expect(plan.from).toBe(4);
    expect(plan.to).toBe(6);
    expect(plan.clips).toHaveLength(1);
    const clip = plan.clips[0];
    expect(clip).toMatchObject({
      clipId: 'narration',
      start: 4,
      end: 6,
      duration: 2,
      sourceStart: 3,
      sourceEnd: 5,
      sourceDuration: 2,
      gain: 1,
    });
    expect(clip?.envelope[0]).toEqual({ time: 0, gain: 1 });
  });

  it('keeps a clip that starts inside the window at its own start', () => {
    const project = makeProject([
      makeTrack('audio', 'audio', [
        makeClip('late', { start: 5, duration: 4, sourceIn: 0.25, fadeIn: 1 }),
      ]),
    ]);

    const plan = planAudioWindow(project, 3, 4);
    const clip = plan.clips[0];

    expect(clip).toMatchObject({ start: 5, end: 7, duration: 2, sourceStart: 0.25 });
    expect(clip ? sampleGainEnvelope(clip.envelope, 0) : null).toBe(0);
    expect(clip ? sampleGainEnvelope(clip.envelope, 0.5) : null).toBeCloseTo(0.5, 6);
    expect(clip ? sampleGainEnvelope(clip.envelope, 1) : null).toBe(1);
  });

  it('returns nothing when the window misses every clip or is empty', () => {
    const project = makeProject([
      makeTrack('audio', 'audio', [makeClip('narration', { start: 0, duration: 2 })]),
    ]);

    expect(planAudioWindow(project, 30, 5).clips).toEqual([]);
    expect(planAudioWindow(project, 0, 0).clips).toEqual([]);
  });

  it('includes video-clip audio and skips images and clips without media', () => {
    const project = makeProject([
      makeTrack('video', 'video', [
        makeClip('screen', { kind: 'screen', start: 0, duration: 4 }),
        makeClip('still', { kind: 'image', start: 0, duration: 4 }),
        makeClip('no-media', { kind: 'screen', start: 0, duration: 4, mediaId: undefined }),
      ]),
      makeTrack('audio', 'audio', [makeClip('music', { kind: 'audio', start: 0, duration: 4 })]),
    ]);

    const plan = planAudioWindow(project, 0, 4);

    expect(plan.clips.map((clip) => clip.clipId).sort()).toEqual(['music', 'screen']);
  });

  it('drops muted tracks, muted clips and tracks outside a solo', () => {
    const mutedTrack = makeProject([
      makeTrack('audio', 'audio', [makeClip('muted-track')], { muted: true }),
    ]);
    expect(planAudioWindow(mutedTrack, 0, 2).clips).toEqual([]);

    const mutedClip = makeProject([
      makeTrack('audio', 'audio', [makeClip('muted-clip', { muted: true })]),
    ]);
    expect(planAudioWindow(mutedClip, 0, 2).clips).toEqual([]);

    const soloed = makeProject([
      makeTrack('first', 'audio', [makeClip('first-audio')]),
      soloTrack(makeTrack('second', 'audio', [makeClip('second-audio')])),
    ]);
    expect(planAudioWindow(soloed, 0, 2).clips.map((clip) => clip.clipId)).toEqual([
      'second-audio',
    ]);

    const soloedVideo = makeProject([
      soloTrack(makeTrack('video', 'video', [makeClip('screen', { kind: 'screen' })])),
      makeTrack('audio', 'audio', [makeClip('narration')]),
    ]);
    expect(planAudioWindow(soloedVideo, 0, 2).clips.map((clip) => clip.clipId)).toEqual(['screen']);
  });

  it('applies clip and track volume to the envelope', () => {
    const project = makeProject([
      withVolume(makeTrack('audio', 'audio', [makeClip('quiet', { volume: 0.8 })]), 0.5),
    ]);

    const clip = planAudioWindow(project, 0, 2).clips[0];

    expect(clip?.gain).toBeCloseTo(0.4, 6);
    expect(clip ? sampleGainEnvelope(clip.envelope, 1) : null).toBeCloseTo(0.4, 6);
  });

  it('builds linear fade-in and fade-out ramps', () => {
    const project = makeProject([
      makeTrack('audio', 'audio', [
        makeClip('faded', { duration: 10, fadeIn: 1, fadeOut: 2, volume: 0.8 }),
      ]),
    ]);

    const clip = planAudioWindow(project, 0, 10).clips[0];
    expect(clip).toBeDefined();
    const envelope = clip?.envelope ?? [];

    expect(envelope[0]).toEqual({ time: 0, gain: 0 });
    expect(sampleGainEnvelope(envelope, 0.5)).toBeCloseTo(0.4, 6);
    expect(sampleGainEnvelope(envelope, 1)).toBeCloseTo(0.8, 6);
    expect(sampleGainEnvelope(envelope, 8)).toBeCloseTo(0.8, 6);
    expect(sampleGainEnvelope(envelope, 9)).toBeCloseTo(0.4, 6);
    expect(sampleGainEnvelope(envelope, 10)).toBe(0);
  });

  it('starts a mid-window segment at the fade gain already reached', () => {
    const project = makeProject([
      makeTrack('audio', 'audio', [makeClip('fade', { duration: 4, fadeIn: 2 })]),
    ]);

    const clip = planAudioWindow(project, 1, 2).clips[0];

    expect(clip?.envelope[0]).toEqual({ time: 0, gain: 0.5 });
    expect(sampleGainEnvelope(clip?.envelope ?? [], 0.5)).toBeCloseTo(0.75, 6);
    expect(sampleGainEnvelope(clip?.envelope ?? [], 1)).toBeCloseTo(1, 6);
  });

  it('crossfades overlapping neighbours with an equal-power ramp', () => {
    const project = makeProject([
      makeTrack('audio', 'audio', [
        makeClip('outgoing', { start: 0, duration: 3 }),
        makeClip('incoming', { start: 2.5, duration: 3, crossfade: 0.5 }),
      ]),
    ]);

    const plan = planAudioWindow(project, 2, 1.2);
    const outgoing = plan.clips.find((clip) => clip.clipId === 'outgoing');
    const incoming = plan.clips.find((clip) => clip.clipId === 'incoming');

    expect(outgoing).toMatchObject({ start: 2, end: 3, sourceStart: 2 });
    expect(incoming).toMatchObject({ start: 2.5, end: 3.2, sourceStart: 0 });

    // At t = 2.75 both sides are at sin(pi/4) = cos(pi/4) = 0.7071.
    expect(sampleGainEnvelope(outgoing?.envelope ?? [], 0.75)).toBeCloseTo(Math.SQRT1_2, 2);
    expect(sampleGainEnvelope(incoming?.envelope ?? [], 0.25)).toBeCloseTo(Math.SQRT1_2, 2);
    // The curved crossfade needs intermediate points, not a single chord.
    expect((outgoing?.envelope.length ?? 0) > 3).toBe(true);
  });

  it('plans a single clip segment for live gain refresh', () => {
    const project = makeProject([
      makeTrack('audio', 'audio', [
        makeClip('a', { start: 0, duration: 4, fadeIn: 1 }),
        makeClip('b', { start: 4, duration: 4 }),
      ]),
    ]);

    expect(planAudioSegment(project, 'a', 1, 3)).toMatchObject({
      clipId: 'a',
      start: 1,
      end: 3,
      sourceStart: 1,
    });
    expect(planAudioSegment(project, 'a', 2, 6)).toMatchObject({ start: 2, end: 4 });
    expect(planAudioSegment(project, 'missing', 0, 4)).toBeNull();
  });
});

describe('buildClipEnvelope', () => {
  it('leaves hard cuts at their level instead of ramping the whole segment', () => {
    const project = makeProject([
      makeTrack('audio', 'audio', [makeClip('flat', { start: 0, duration: 5 })]),
    ]);
    const placement = collectAudioPlacements(project)[0];
    expect(placement).toBeDefined();
    if (!placement) return;

    const envelope = buildClipEnvelope(placement, 1, 0, 5);

    expect(envelope).toEqual([
      { time: 0, gain: 1 },
      { time: 5, gain: 1 },
    ]);
  });

  it('respects extra track gain on top of placement volume', () => {
    const project = makeProject([
      makeTrack('audio', 'audio', [makeClip('flat', { start: 0, duration: 5, volume: 0.5 })]),
    ]);
    const placement = collectAudioPlacements(project)[0];
    if (!placement) return;

    const envelope = buildClipEnvelope(placement, 0.5, 0, 5);

    expect(sampleGainEnvelope(envelope, 2.5)).toBeCloseTo(0.25, 6);
  });
});

describe('sampleGainEnvelope', () => {
  const envelope = [
    { time: 0, gain: 0 },
    { time: 1, gain: 0.5 },
    { time: 2, gain: 1 },
  ];

  it('clamps before the first and after the last point', () => {
    expect(sampleGainEnvelope([], 1)).toBe(0);
    expect(sampleGainEnvelope(envelope, -1)).toBe(0);
    expect(sampleGainEnvelope(envelope, 3)).toBe(1);
  });

  it('interpolates linearly between points', () => {
    expect(sampleGainEnvelope(envelope, 0.5)).toBeCloseTo(0.25, 6);
    expect(sampleGainEnvelope(envelope, 1.5)).toBeCloseTo(0.75, 6);
    expect(sampleGainEnvelope(envelope, 1)).toBe(0.5);
  });
});

describe('track mix helpers', () => {
  it('reads optional track volume and clamps it', () => {
    expect(trackVolume(undefined)).toBe(1);
    expect(trackVolume(makeTrack('audio', 'audio', []))).toBe(1);
    expect(trackVolume(withVolume(makeTrack('audio', 'audio', []), 0.4))).toBe(0.4);
    expect(trackVolume(withVolume(makeTrack('audio', 'audio', []), 9))).toBe(2);
    expect(trackVolume(withVolume(makeTrack('audio', 'audio', []), -1))).toBe(0);
  });
});

describe('audio change keys', () => {
  const base = makeProject([
    makeTrack('audio', 'audio', [makeClip('a', { start: 0, duration: 4 })]),
  ]);

  it('separates timing changes from gain changes', () => {
    const moved = makeProject([
      makeTrack('audio', 'audio', [makeClip('a', { start: 1, duration: 4 })]),
    ]);
    const faded = makeProject([
      makeTrack('audio', 'audio', [makeClip('a', { start: 0, duration: 4, fadeIn: 1 })]),
    ]);

    expect(audioStructureKey(moved)).not.toBe(audioStructureKey(base));
    expect(audioStructureKey(faded)).toBe(audioStructureKey(base));
    expect(audioGainKey(faded)).not.toBe(audioGainKey(base));
    expect(audioAudibilityKey(faded)).toBe(audioAudibilityKey(base));
  });

  it('treats mute, solo and zero volume as audibility changes', () => {
    const muted = makeProject([
      makeTrack('audio', 'audio', [makeClip('a', { start: 0, duration: 4 })], { muted: true }),
    ]);
    const soloed = makeProject([soloTrack(makeTrack('audio', 'audio', [makeClip('a')]))]);
    const silent = makeProject([
      makeTrack('audio', 'audio', [makeClip('a', { start: 0, duration: 4, volume: 0 })]),
    ]);

    expect(audioAudibilityKey(muted)).not.toBe(audioAudibilityKey(base));
    expect(audioAudibilityKey(soloed)).not.toBe(audioAudibilityKey(base));
    expect(audioAudibilityKey(silent)).not.toBe(audioAudibilityKey(base));
  });
});
