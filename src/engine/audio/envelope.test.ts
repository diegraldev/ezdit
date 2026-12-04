import { describe, expect, it } from 'vitest';
import type { Clip, Project, Track, Transform } from '@/state/schema';
import {
  audioCrossfadeSeconds,
  clipGainAt,
  collectAudioPlacements,
  normalizeAudioRange,
  placementSourceRange,
} from './envelope';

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

describe('audioCrossfadeSeconds', () => {
  it('uses the explicit crossfade overlap', () => {
    const previous = makeClip('a', { start: 0, duration: 2 });
    const next = makeClip('b', { start: 1.5, duration: 2, crossfade: 0.5 });
    expect(audioCrossfadeSeconds(previous, next)).toBeCloseTo(0.5, 6);
  });

  it('ignores touching clips with no declared crossfade', () => {
    const previous = makeClip('a', { start: 0, duration: 2 });
    const next = makeClip('b', { start: 2, duration: 2 });
    expect(audioCrossfadeSeconds(previous, next)).toBe(0);
  });
});

describe('collectAudioPlacements', () => {
  it('includes audio and video clips, and skips muted tracks, muted clips and clips without media', () => {
    const video = makeTrack('video', 'video', [
      makeClip('screen', { kind: 'screen', duration: 4 }),
      makeClip('still', { kind: 'image', mediaId: undefined }),
    ]);
    const audio = makeTrack('audio', 'audio', [
      makeClip('voice', { start: 0, duration: 2 }),
      makeClip('muted', { start: 2, duration: 1, muted: true }),
    ]);
    const mutedTrack = makeTrack('muted-track', 'audio', [makeClip('ignored')], { muted: true });
    const placements = collectAudioPlacements(makeProject([video, audio, mutedTrack]));

    expect(placements.map((placement) => placement.clipId)).toEqual(['screen', 'voice']);
    expect(placements[0]?.kind).toBe('video');
    expect(placements[1]?.kind).toBe('audio');
  });

  it('carries crossfade windows across neighbours', () => {
    const track = makeTrack('audio', 'audio', [
      makeClip('first', { start: 0, duration: 2 }),
      makeClip('second', { start: 1.5, duration: 2, crossfade: 0.5 }),
    ]);
    const [first, second] = collectAudioPlacements(makeProject([track]));
    expect(first?.crossfadeOut).toBeCloseTo(0.5, 6);
    expect(first?.crossfadeIn).toBe(0);
    expect(second?.crossfadeIn).toBeCloseTo(0.5, 6);
    expect(second?.crossfadeOut).toBe(0);
  });

  it('filters placements outside the requested range', () => {
    const track = makeTrack('audio', 'audio', [
      makeClip('first', { start: 0, duration: 2 }),
      makeClip('second', { start: 5, duration: 2 }),
    ]);
    const placements = collectAudioPlacements(makeProject([track]), { start: 4, end: 8 });
    expect(placements.map((placement) => placement.clipId)).toEqual(['second']);
  });
});

describe('clipGainAt', () => {
  it('applies volume and linear fades', () => {
    const track = makeTrack('audio', 'audio', [
      makeClip('voice', { start: 1, duration: 2, volume: 0.8, fadeIn: 0.5, fadeOut: 0.5 }),
    ]);
    const placement = collectAudioPlacements(makeProject([track]))[0];
    if (!placement) throw new Error('missing placement');
    expect(clipGainAt(placement, 0.9)).toBe(0);
    expect(clipGainAt(placement, 1)).toBe(0);
    expect(clipGainAt(placement, 1.25)).toBeCloseTo(0.4, 6);
    expect(clipGainAt(placement, 2)).toBeCloseTo(0.8, 6);
    expect(clipGainAt(placement, 2.75)).toBeCloseTo(0.4, 6);
    expect(clipGainAt(placement, 3)).toBe(0);
  });

  it('uses an equal-power curve across a crossfade', () => {
    const track = makeTrack('audio', 'audio', [
      makeClip('first', { start: 0, duration: 2 }),
      makeClip('second', { start: 1.5, duration: 2, crossfade: 0.5 }),
    ]);
    const [first, second] = collectAudioPlacements(makeProject([track]));
    if (!first || !second) throw new Error('missing placements');
    for (const t of [1.5, 1.6, 1.75, 1.9]) {
      const outgoing = clipGainAt(first, t);
      const incoming = clipGainAt(second, t);
      expect(outgoing * outgoing + incoming * incoming).toBeCloseTo(1, 5);
    }
  });

  it('mutes silent placements', () => {
    const track = makeTrack('audio', 'audio', [makeClip('voice', { muted: true })]);
    const placement = collectAudioPlacements(makeProject([track]))[0];
    expect(placement).toBeUndefined();
  });
});

describe('placementSourceRange', () => {
  it('maps a timeline window to source seconds', () => {
    const track = makeTrack('audio', 'audio', [
      makeClip('voice', { start: 10, duration: 4, sourceIn: 30 }),
    ]);
    const placement = collectAudioPlacements(makeProject([track]))[0];
    if (!placement) throw new Error('missing placement');
    const range = placementSourceRange(placement, 11, 12);
    expect(range).toEqual({ start: 31, end: 32 });
    expect(placementSourceRange(placement, 0, 5)).toBeNull();
  });
});

describe('normalizeAudioRange', () => {
  it('clamps to the project duration', () => {
    const project = makeProject([makeTrack('audio', 'audio', [makeClip('voice')])]);
    expect(normalizeAudioRange(project, { start: -2, end: 99 })).toEqual({ start: 0, end: 2 });
    expect(normalizeAudioRange(project)).toEqual({ start: 0, end: 2 });
  });
});
