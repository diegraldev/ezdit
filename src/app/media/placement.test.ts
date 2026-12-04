import { describe, expect, it } from 'vitest';
import { createDemoProject, findClip } from '@/state/schema';
import {
  AUDIO_CLIP_DURATION,
  clipKindForAsset,
  defaultTransform,
  durationForAsset,
  findClipIdForMedia,
  IMAGE_CLIP_DURATION,
  insertMediaAsset,
  insertMediaAssets,
  type PlacementAsset,
} from './placement';

const CANVAS = { width: 1920, height: 1080, fps: 60 };

function asset(overrides: Partial<PlacementAsset> = {}): PlacementAsset {
  return { id: 'asset-1', name: 'Screen take', kind: 'video', ...overrides };
}

describe('placement defaults', () => {
  it('maps bin kinds to clip kinds, letting recordings override', () => {
    expect(clipKindForAsset(asset())).toBe('video');
    expect(clipKindForAsset(asset({ kind: 'image' }))).toBe('image');
    expect(clipKindForAsset(asset({ kind: 'audio' }))).toBe('audio');
    expect(clipKindForAsset(asset({ kind: 'video', clipKind: 'webcam' }))).toBe('webcam');
  });

  it('falls back to 5s images and 10s audio', () => {
    expect(durationForAsset(asset({ kind: 'image' }))).toBe(IMAGE_CLIP_DURATION);
    expect(durationForAsset(asset({ kind: 'audio' }))).toBe(AUDIO_CLIP_DURATION);
    expect(durationForAsset(asset({ duration: 42 }))).toBe(42);
  });

  it('fills the padded canvas with the source aspect', () => {
    const transform = defaultTransform('video', CANVAS, { width: 1920, height: 1080 });
    expect(transform.width).toBeCloseTo(CANVAS.width - (CANVAS.width / 12) * 2, 0);
    expect(transform.x).toBeCloseTo((CANVAS.width - transform.width) / 2, 0);
    expect(transform.y).toBeCloseTo((CANVAS.height - transform.height) / 2, 0);
  });

  it('puts the webcam bubble in the bottom-right', () => {
    const transform = defaultTransform('webcam', CANVAS, { width: 1280, height: 720 });
    expect(transform.width).toBe(384);
    expect(transform.x + transform.width).toBeLessThan(CANVAS.width);
    expect(transform.y + transform.height).toBeLessThan(CANVAS.height);
    expect(transform.x).toBeGreaterThan(CANVAS.width / 2);
    expect(transform.y).toBeGreaterThan(CANVAS.height / 2);
  });

  it('leaves audio transforms empty', () => {
    const transform = defaultTransform('audio', CANVAS);
    expect(transform.width).toBe(0);
    expect(transform.height).toBe(0);
  });
});

describe('insertMediaAsset', () => {
  it('creates a video track for the first visual asset', () => {
    const project = createDemoProject();
    const empty = { ...project, tracks: [] };
    const placed = insertMediaAsset(empty, asset({ id: 'media-screen' }), {
      at: 4,
      canvas: CANVAS,
    });
    expect(placed).not.toBeNull();
    if (!placed) return;
    const track = placed.project.tracks.find((candidate) => candidate.id === placed.trackId);
    expect(track?.kind).toBe('video');
    const clip = findClip(placed.project, placed.clipId);
    expect(clip?.mediaId).toBe('media-screen');
    expect(clip?.start).toBe(4);
    expect(clip?.duration).toBe(10);
  });

  it('creates an audio track for audio assets', () => {
    const project = createDemoProject();
    const empty = { ...project, tracks: [] };
    const placed = insertMediaAsset(empty, asset({ id: 'media-mic', kind: 'audio' }), {
      at: 0,
      canvas: CANVAS,
    });
    expect(placed).not.toBeNull();
    if (!placed) return;
    expect(placed.project.tracks[0]?.kind).toBe('audio');
    expect(findClip(placed.project, placed.clipId)?.kind).toBe('audio');
  });

  it('uses the requested track when it has room and the right kind', () => {
    const project = createDemoProject();
    const placed = insertMediaAsset(project, asset({ id: 'media-audio', kind: 'audio' }), {
      at: 60,
      canvas: CANVAS,
      trackId: 'track-mic',
    });
    expect(placed?.trackId).toBe('track-mic');
  });

  it('ignores a requested track of the wrong kind', () => {
    const project = createDemoProject();
    const placed = insertMediaAsset(project, asset({ id: 'media-audio', kind: 'audio' }), {
      at: 60,
      canvas: CANVAS,
      trackId: 'track-screen',
    });
    expect(placed).not.toBeNull();
    expect(placed?.trackId).not.toBe('track-screen');
    expect(placed?.project.tracks.find((track) => track.id === placed?.trackId)?.kind).toBe(
      'audio',
    );
  });

  it('adds a second track when screen and webcam share the same inset', () => {
    const project = createDemoProject();
    const empty = { ...project, tracks: [] };
    const placed = insertMediaAssets(
      empty,
      [
        asset({ id: 'take-screen', clipKind: 'screen' }),
        asset({ id: 'take-webcam', clipKind: 'webcam' }),
      ],
      { at: 2, canvas: CANVAS },
    );
    expect(placed.clips).toHaveLength(2);
    expect(placed.clips[0]?.trackId).not.toBe(placed.clips[1]?.trackId);
    expect(placed.project.tracks).toHaveLength(2);
  });

  it('places a whole take on video and audio tracks without overlap', () => {
    const project = createDemoProject();
    const empty = { ...project, tracks: [] };
    const placed = insertMediaAssets(
      empty,
      [
        asset({ id: 'take-screen', clipKind: 'screen' }),
        asset({ id: 'take-webcam', clipKind: 'webcam' }),
        asset({ id: 'take-mic', kind: 'audio', clipKind: 'audio' }),
        asset({ id: 'take-system', kind: 'audio', clipKind: 'audio' }),
      ],
      { at: 0, canvas: CANVAS },
    );
    expect(placed.clips).toHaveLength(4);
    expect(new Set(placed.clips.map((clip) => clip.trackId)).size).toBe(4);
    const kinds = placed.clips.map(
      (clip) => placed.project.tracks.find((track) => track.id === clip.trackId)?.kind,
    );
    expect(kinds).toEqual(['video', 'video', 'audio', 'audio']);
    expect(placed.project.tracks.filter((track) => track.kind === 'video')).toHaveLength(2);
    expect(placed.project.tracks.filter((track) => track.kind === 'audio')).toHaveLength(2);
  });

  it('does not overlap an existing clip on the chosen track', () => {
    const project = createDemoProject();
    const placed = insertMediaAsset(project, asset({ id: 'media-screen', clipKind: 'screen' }), {
      at: 0,
      canvas: CANVAS,
    });
    expect(placed).not.toBeNull();
    if (!placed) return;
    expect(placed.trackId).not.toBe('track-screen');
    const screenTrack = placed.project.tracks.find((track) => track.id === 'track-screen');
    expect(screenTrack?.clips).toHaveLength(1);
    const target = placed.project.tracks.find((candidate) => candidate.id === placed.trackId);
    expect(target?.clips).toHaveLength(1);
  });
});

describe('findClipIdForMedia', () => {
  it('finds the clip that references a recorded asset', () => {
    const project = createDemoProject();
    const placed = insertMediaAsset(project, asset({ id: 'take-screen', clipKind: 'screen' }), {
      at: 30,
      canvas: CANVAS,
    });
    expect(placed).not.toBeNull();
    if (!placed) return;

    expect(findClipIdForMedia(placed.project, 'take-screen')).toBe(placed.clipId);
    expect(findClipIdForMedia(placed.project, 'missing-take')).toBeNull();
  });
});
