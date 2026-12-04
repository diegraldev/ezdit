import { describe, expect, it } from 'vitest';
import { trimClip } from '@/state/ops';
import { createDemoProject, findClip } from '@/state/schema';
import {
  addCaption,
  addZoom,
  createCaption,
  createZoomSegment,
  mergeCaption,
  moveCaption,
  moveClips,
  moveTrack,
  moveZoom,
  readTrackExtras,
  readZooms,
  removeCaption,
  removeClips,
  removeTrack,
  removeZoom,
  rippleDelete,
  setTrackExtras,
  splitCaption,
  splitClipsAtTime,
  splittableClipsAtTime,
  trimCaption,
  trimZoom,
  updateCaptionText,
  updateZoom,
} from './pendingOps';

describe('setTrackExtras', () => {
  it('writes solo, hidden and volume without touching clips', () => {
    const project = createDemoProject();
    const next = setTrackExtras(project, 'track-screen', { solo: true, hidden: true, volume: 0.4 });
    const track = next.tracks.find((candidate) => candidate.id === 'track-screen');
    if (!track) throw new Error('missing track');
    expect(readTrackExtras(track)).toEqual({ solo: true, hidden: true, volume: 0.4 });
    expect(track.clips).toHaveLength(1);
  });

  it('clamps gain and returns the same project when nothing changes', () => {
    const project = createDemoProject();
    const loud = setTrackExtras(project, 'track-mic', { volume: 99 });
    const mic = loud.tracks.find((track) => track.id === 'track-mic');
    if (!mic) throw new Error('missing track');
    expect(readTrackExtras(mic).volume).toBe(2);
    expect(setTrackExtras(project, 'track-mic', {})).toBe(project);
    expect(setTrackExtras(project, 'missing', { solo: true })).toBe(project);
  });
});

describe('track structure', () => {
  it('removes a track together with its clips', () => {
    const project = createDemoProject();
    const next = removeTrack(project, 'track-webcam');
    expect(next.tracks.map((track) => track.id)).not.toContain('track-webcam');
    expect(findClip(next, 'clip-webcam')).toBeUndefined();
    expect(removeTrack(project, 'missing')).toBe(project);
  });

  it('protects locked tracks from removal', () => {
    const project = createDemoProject();
    const locked = {
      ...project,
      tracks: project.tracks.map((track) =>
        track.id === 'track-screen' ? { ...track, locked: true } : track,
      ),
    };
    expect(removeTrack(locked, 'track-screen')).toBe(locked);
  });

  it('reorders tracks only inside their own kind group', () => {
    const project = createDemoProject();
    const videoDown = moveTrack(project, 'track-webcam', 1);
    expect(videoDown.tracks.map((track) => track.id).slice(0, 2)).toEqual([
      'track-screen',
      'track-webcam',
    ]);
    expect(videoDown.tracks.map((track) => track.kind)).toEqual([
      'video',
      'video',
      'audio',
      'audio',
    ]);

    const audioUp = moveTrack(project, 'track-system', -1);
    expect(audioUp.tracks.map((track) => track.id).slice(2)).toEqual(['track-system', 'track-mic']);

    expect(moveTrack(project, 'track-screen', 1)).toBe(project);
    expect(moveTrack(project, 'track-mic', -1)).toBe(project);
    expect(moveTrack(project, 'missing', 1)).toBe(project);
  });
});

describe('clip trim clamping', () => {
  it('never trims past zero or beyond the clip end', () => {
    const project = createDemoProject();
    const atZero = trimClip(project, 'clip-screen', 'start', -5);
    expect(findClip(atZero, 'clip-screen')?.start).toBe(0);
    expect(findClip(atZero, 'clip-screen')?.sourceIn).toBe(0);

    const pastEnd = trimClip(project, 'clip-screen', 'start', 40);
    expect(findClip(pastEnd, 'clip-screen')?.duration).toBeGreaterThanOrEqual(0.05);

    const shortened = trimClip(project, 'clip-screen', 'end', 5);
    expect(findClip(shortened, 'clip-screen')?.duration).toBeCloseTo(5);
    const belowMin = trimClip(project, 'clip-screen', 'end', -3);
    expect(findClip(belowMin, 'clip-screen')?.duration).toBeGreaterThanOrEqual(0.05);
  });

  it('moves sourceIn as the start edge is trimmed', () => {
    const project = createDemoProject();
    const next = trimClip(project, 'clip-screen', 'start', 4);
    const clip = findClip(next, 'clip-screen');
    expect(clip?.start).toBe(4);
    expect(clip?.sourceIn).toBe(4);
    expect(clip?.duration).toBeCloseTo(23);
  });
});

describe('moveClips', () => {
  it('moves several clips as one transaction', () => {
    const project = createDemoProject();
    const next = moveClips(project, [
      { clipId: 'clip-screen', start: 6 },
      { clipId: 'clip-webcam', start: 8, trackId: 'track-webcam' },
    ]);
    expect(findClip(next, 'clip-screen')?.start).toBe(6);
    expect(findClip(next, 'clip-webcam')?.start).toBe(8);
  });

  it('moves a clip across tracks of the same kind', () => {
    const project = createDemoProject();
    const next = moveClips(project, [{ clipId: 'clip-screen', start: 4, trackId: 'track-webcam' }]);
    const track = next.tracks.find((candidate) => candidate.id === 'track-webcam');
    expect(track?.clips.map((clip) => clip.id)).toContain('clip-screen');
    expect(next.tracks.find((candidate) => candidate.id === 'track-screen')?.clips).toHaveLength(0);
  });

  it('refuses cross-kind moves and locked tracks', () => {
    const project = createDemoProject();
    expect(moveClips(project, [{ clipId: 'clip-screen', start: 4, trackId: 'track-mic' }])).toBe(
      project,
    );

    const locked = setTrackExtras(project, 'track-webcam', { hidden: true });
    const withLock = {
      ...locked,
      tracks: locked.tracks.map((track) =>
        track.id === 'track-webcam' ? { ...track, locked: true } : track,
      ),
    };
    expect(
      moveClips(withLock, [{ clipId: 'clip-screen', start: 4, trackId: 'track-webcam' }]),
    ).toBe(withLock);
  });
});

describe('removeClips and rippleDelete', () => {
  it('removes multiple clips at once', () => {
    const project = createDemoProject();
    const next = removeClips(project, ['clip-screen', 'clip-webcam']);
    expect(findClip(next, 'clip-screen')).toBeUndefined();
    expect(findClip(next, 'clip-webcam')).toBeUndefined();
    expect(findClip(next, 'clip-mic')).toBeDefined();
    expect(removeClips(project, [])).toBe(project);
  });

  it('closes the gap left by a deleted clip', () => {
    const project = createDemoProject();
    const firstSplit = splitClipsAtTime(project, ['clip-mic'], 10);
    const micTrack = firstSplit.tracks.find((track) => track.id === 'track-mic');
    const right = micTrack?.clips.find((clip) => clip.start === 10);
    if (!right) throw new Error('missing right half');
    const secondSplit = splitClipsAtTime(firstSplit, [right.id], 20);
    const middle = secondSplit.tracks
      .find((track) => track.id === 'track-mic')
      ?.clips.find((clip) => Math.abs(clip.start - 10) < 1e-6);
    if (!middle) throw new Error('missing middle clip');

    const next = rippleDelete(secondSplit, [middle.id]);
    const clips = next.tracks.find((track) => track.id === 'track-mic')?.clips ?? [];
    expect(clips).toHaveLength(2);
    expect(clips[1]?.start).toBeCloseTo(10);
    expect(clips[1]?.duration).toBeCloseTo(7);
  });

  it('only ripples tracks that contained a deleted clip', () => {
    const project = createDemoProject();
    const next = rippleDelete(project, ['clip-mic']);
    expect(findClip(next, 'clip-screen')?.start).toBe(0);
    expect(next.tracks.find((track) => track.id === 'track-mic')?.clips).toHaveLength(0);
  });
});

describe('splitting', () => {
  it('splits several clips as one transaction', () => {
    const project = createDemoProject();
    const next = splitClipsAtTime(project, ['clip-screen', 'clip-webcam', 'clip-mic'], 12);
    expect(next.tracks.find((track) => track.id === 'track-screen')?.clips).toHaveLength(2);
    expect(next.tracks.find((track) => track.id === 'track-webcam')?.clips).toHaveLength(2);
    expect(next.tracks.find((track) => track.id === 'track-mic')?.clips).toHaveLength(2);
  });

  it('reports which selected clips can be split at the playhead', () => {
    const project = createDemoProject();
    expect(splittableClipsAtTime(project, ['clip-screen'], 12)).toEqual(['clip-screen']);
    expect(splittableClipsAtTime(project, ['clip-screen'], 40)).toEqual([]);
  });

  it('is a no-op exactly at an edge or outside the clip', () => {
    const project = createDemoProject();
    expect(splitClipsAtTime(project, ['clip-screen'], 0)).toBe(project);
    expect(splitClipsAtTime(project, ['clip-screen'], 27)).toBe(project);
    expect(splitClipsAtTime(project, ['clip-screen'], 40)).toBe(project);
  });
});

describe('zoom segments', () => {
  it('adds and reads zoom segments in order', () => {
    const project = createDemoProject();
    const first = createZoomSegment('zoom-a', 8);
    const second = createZoomSegment('zoom-b', 2);
    const next = addZoom(addZoom(project, first), second);
    expect(readZooms(next).map((zoom) => zoom.id)).toEqual(['zoom-b', 'zoom-a']);
    expect(readZooms(next)[1]?.scale).toBe(1.5);
    expect(readZooms(next)[0]?.spotlight?.enabled).toBe(false);
  });

  it('moves a zoom without changing its duration', () => {
    const project = addZoom(createDemoProject(), createZoomSegment('zoom', 2, 3));
    const next = moveZoom(project, 'zoom', 9);
    const zoom = readZooms(next)[0];
    expect(zoom?.start).toBe(9);
    expect((zoom?.end ?? 0) - (zoom?.start ?? 0)).toBeCloseTo(3);
  });

  it('trims a zoom and clamps to the minimum duration', () => {
    const project = addZoom(createDemoProject(), createZoomSegment('zoom', 2, 3));
    const shorter = readZooms(trimZoom(project, 'zoom', 'end', 4))[0];
    expect(shorter?.end).toBe(4);
    const tiny = readZooms(trimZoom(project, 'zoom', 'end', 2.01))[0];
    expect((tiny?.end ?? 0) - (tiny?.start ?? 0)).toBeGreaterThanOrEqual(0.2);
  });

  it('updates scale, focus and spotlight with partial patches', () => {
    const project = addZoom(createDemoProject(), createZoomSegment('zoom', 2));
    const withHints = {
      ...project,
      zooms: readZooms(project).map((zoom) =>
        zoom.id === 'zoom' ? { ...zoom, clicks: 3, ease: 'spring' as const } : zoom,
      ),
    };
    const next = readZooms(
      updateZoom(withHints, 'zoom', {
        scale: 2.2,
        focus: { mode: 'fixed', x: 0.2 },
        spotlight: { enabled: true },
      }),
    )[0];
    expect(next?.scale).toBe(2.2);
    expect(next?.focus).toEqual({ mode: 'fixed', x: 0.2, y: 0.5 });
    expect(next?.spotlight?.enabled).toBe(true);
    expect(next?.spotlight?.radius).toBeGreaterThan(0);
    expect(next?.clicks).toBe(3);
    expect(next?.ease).toBe('spring');
  });

  it('removes zooms and is a no-op for unknown ids', () => {
    const project = addZoom(createDemoProject(), createZoomSegment('zoom', 2));
    expect(readZooms(removeZoom(project, 'zoom'))).toHaveLength(0);
    expect(removeZoom(project, 'missing')).toBe(project);
  });
});

describe('caption segments', () => {
  const words = [
    { text: 'Hello', start: 1, end: 1.4 },
    { text: 'world', start: 1.5, end: 2 },
  ];

  it('adds captions and edits text while keeping matching word timings', () => {
    const caption = { ...createCaption('caption', 1, 2, 'Hello world'), words };
    const project = addCaption(createDemoProject(), caption);
    const edited = updateCaptionText(project, 'caption', 'Goodbye world');
    expect(edited.captions[0]?.text).toBe('Goodbye world');
    expect(edited.captions[0]?.words.map((word) => word.text)).toEqual(['Goodbye', 'world']);

    const longer = updateCaptionText(edited, 'caption', 'Three different words now');
    expect(longer.captions[0]?.words).toEqual([]);
  });

  it('returns the same project when caption text is unchanged', () => {
    const caption = createCaption('caption', 1, 2, 'New caption');
    const project = addCaption(createDemoProject(), caption);
    expect(updateCaptionText(project, 'caption', 'New caption')).toBe(project);
    expect(updateCaptionText(project, 'missing', 'x')).toBe(project);
  });

  it('moves a caption and shifts its word timings', () => {
    const project = addCaption(createDemoProject(), {
      ...createCaption('caption', 1, 2, 'Hello world'),
      words,
    });
    const moved = moveCaption(project, 'caption', 5).captions[0];
    expect(moved?.start).toBe(5);
    expect(moved?.words[0]?.start).toBe(5);
  });

  it('trims a caption and keeps only the words inside the new range', () => {
    const project = addCaption(createDemoProject(), {
      ...createCaption('caption', 1, 2, 'Hello world'),
      words,
    });
    const trimmed = trimCaption(project, 'caption', 'start', 1.45).captions[0];
    expect(trimmed?.start).toBe(1.45);
    expect(trimmed?.words.map((word) => word.text)).toEqual(['world']);
    expect(trimmed?.text).toBe('world');
  });

  it('splits a caption at a word boundary', () => {
    const project = addCaption(createDemoProject(), {
      ...createCaption('caption', 1, 2, 'Hello world'),
      words,
    });
    const next = splitCaption(project, 'caption', 1.45);
    expect(next.captions).toHaveLength(2);
    expect(next.captions[0]?.text).toBe('Hello');
    expect(next.captions[1]?.text).toBe('world');
    expect(next.captions[1]?.start).toBe(1.45);
    expect(next.captions[0]?.end).toBe(1.45);
  });

  it('splits text without word timings by character ratio', () => {
    const project = addCaption(createDemoProject(), createCaption('caption', 0, 4, 'Hello world'));
    const next = splitCaption(project, 'caption', 2.4);
    expect(next.captions).toHaveLength(2);
    expect(next.captions[0]?.text.length).toBeGreaterThan(0);
    expect(next.captions[1]?.text.length).toBeGreaterThan(0);
  });

  it('merges a caption with the next one and removes both originals', () => {
    const first = createCaption('first', 1, 1, 'Hello');
    const second = createCaption('second', 2, 1, 'world');
    const project = addCaption(addCaption(createDemoProject(), first), second);
    const next = mergeCaption(project, 'first');
    expect(next.captions).toHaveLength(1);
    expect(next.captions[0]?.text).toBe('Hello world');
    expect(next.captions[0]?.start).toBe(1);
    expect(next.captions[0]?.end).toBe(3);
  });

  it('removes captions and ignores unknown ids', () => {
    const project = addCaption(createDemoProject(), createCaption('caption', 1));
    expect(removeCaption(project, 'caption').captions).toHaveLength(0);
    expect(removeCaption(project, 'missing')).toBe(project);
  });
});
