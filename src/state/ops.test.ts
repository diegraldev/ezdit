import { describe, expect, it } from 'vitest';
import {
  addClip,
  addCrossfade,
  addTrack,
  duplicateClip,
  moveClip,
  removeCrossfade,
  rippleDelete,
  setClipFades,
  setClipTransform,
  setClipVolume,
  setProjectCaptions,
  splitClip,
  trackKindForClip,
  trimClip,
  updateClip,
  updateTrack,
} from './ops';
import { type Clip, createDemoProject, findClip, type Project, projectDuration } from './schema';

function clipsOf(project: Project, trackId: string) {
  return project.tracks.find((track) => track.id === trackId)?.clips ?? [];
}

describe('splitClip', () => {
  it('splits a clip into two continuous halves', () => {
    const project = createDemoProject();
    const next = splitClip(project, 'clip-screen', 10);
    const track = next.tracks.find((candidate) => candidate.id === 'track-screen');
    expect(track?.clips).toHaveLength(2);

    const [left, right] = track?.clips ?? [];
    expect(left?.start).toBe(0);
    expect(left?.duration).toBe(10);
    expect(right?.start).toBe(10);
    expect(right?.duration).toBe(17);
    expect(right?.sourceIn).toBe(10);
    expect(projectDuration(next)).toBeCloseTo(projectDuration(project), 5);
  });

  it('ignores cuts outside the clip or at a non-finite time', () => {
    const project = createDemoProject();
    expect(splitClip(project, 'clip-screen', 0.01)).toBe(project);
    expect(splitClip(project, 'clip-screen', 40)).toBe(project);
    expect(splitClip(project, 'clip-screen', Number.NaN)).toBe(project);
    expect(splitClip(project, 'clip-screen', Number.POSITIVE_INFINITY)).toBe(project);
  });

  it('creates a distinct id for the right half', () => {
    const project = createDemoProject();
    const next = splitClip(project, 'clip-mic', 8);
    const ids = next.tracks.flatMap((track) => track.clips.map((clip) => clip.id));
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('keeps the source offset continuous for a clip that starts mid-source', () => {
    const trimmed = trimClip(createDemoProject(), 'clip-screen', 'start', 5);
    const next = splitClip(trimmed, 'clip-screen', 10);
    const [left, right] = clipsOf(next, 'track-screen');
    expect(left?.start).toBe(5);
    expect(left?.duration).toBe(5);
    expect(left?.sourceIn).toBe(5);
    expect(right?.start).toBe(10);
    expect(right?.duration).toBe(17);
    expect(right?.sourceIn).toBe(10);
  });

  it('keeps outer fades, clears them at the cut and clamps them to each half', () => {
    const faded = setClipFades(createDemoProject(), 'clip-screen', { fadeIn: 20, fadeOut: 4 });
    const next = splitClip(faded, 'clip-screen', 10);
    const [left, right] = clipsOf(next, 'track-screen');
    expect(left?.videoFadeIn).toBe(10);
    expect(left?.videoFadeOut).toBe(0);
    expect(left?.fadeOut).toBe(0);
    expect(right?.videoFadeIn).toBe(0);
    expect(right?.videoFadeOut).toBe(4);
  });

  it('keeps the incoming crossfade on the left half and clears it from the right', () => {
    const split = splitClip(createDemoProject(), 'clip-screen', 10);
    const [first, second] = clipsOf(split, 'track-screen');
    if (!first || !second) throw new Error('expected two clips');
    const faded = addCrossfade(split, 'track-screen', first.id, second.id, 2);

    const next = splitClip(faded, second.id, 15);
    const halves = clipsOf(next, 'track-screen');
    const left = halves.find((clip) => clip.id === second.id);
    const right = halves[halves.length - 1];
    expect(left?.crossfade).toBe(2);
    expect(right?.crossfade).toBeUndefined();
  });

  it('gives each half only the keyframes inside its range', () => {
    const withKeyframes = updateClip(createDemoProject(), 'clip-screen', {
      keyframes: {
        scale: [
          { time: 0, value: 1 },
          { time: 10, value: 1.4 },
          { time: 20, value: 1.1 },
        ],
      },
    });
    const next = splitClip(withKeyframes, 'clip-screen', 10);
    const [left, right] = clipsOf(next, 'track-screen');
    expect(left?.keyframes.scale?.map((frame) => frame.time)).toEqual([0, 10]);
    expect(right?.keyframes.scale?.map((frame) => frame.time)).toEqual([10, 20]);
  });

  it('leaves other clips on the track alone', () => {
    const duplicated = duplicateClip(createDemoProject(), 'clip-screen');
    const next = splitClip(duplicated, 'clip-screen', 10);
    const clips = clipsOf(next, 'track-screen');
    expect(clips).toHaveLength(3);
    expect(clips.at(-1)?.start).toBe(27);
  });
});

describe('trimClip', () => {
  it('moves the source offset when trimming the start', () => {
    const project = createDemoProject();
    const next = trimClip(project, 'clip-screen', 'start', 5);
    const clip = findClip(next, 'clip-screen');
    expect(clip?.start).toBe(5);
    expect(clip?.duration).toBe(22);
    expect(clip?.sourceIn).toBe(5);
  });

  it('never trims below the minimum duration', () => {
    const project = createDemoProject();
    const next = trimClip(project, 'clip-screen', 'end', -10);
    expect(findClip(next, 'clip-screen')?.duration).toBeGreaterThan(0);
  });
});

describe('tracks', () => {
  it('adds video tracks on top and audio tracks at the bottom', () => {
    const project = createDemoProject();
    const withVideo = addTrack(project, 'video');
    expect(withVideo.tracks[0]?.kind).toBe('video');
    expect(withVideo.tracks[0]?.name).toBe('Video 3');

    const withAudio = addTrack(project, 'audio');
    expect(withAudio.tracks.at(-1)?.kind).toBe('audio');
  });

  it('accepts an explicit position inside the kind group', () => {
    const project = createDemoProject();
    const withVideo = addTrack(project, 'video', 1);
    const videoTracks = withVideo.tracks.filter((track) => track.kind === 'video');
    expect(videoTracks).toHaveLength(3);
    expect(videoTracks[0]?.id).toBe('track-webcam');
    expect(videoTracks[1]?.name).toBe('Video 3');

    const withAudio = addTrack(project, 'audio', 0);
    expect(withAudio.tracks.map((track) => track.kind)).toEqual([
      'video',
      'video',
      'audio',
      'audio',
      'audio',
    ]);
    expect(withAudio.tracks[2]?.name).toBe('Audio 3');
  });

  it('moves a clip between tracks of the same kind', () => {
    const project = createDemoProject();
    const next = moveClip(project, 'clip-screen', 'track-webcam', 4);
    expect(findClip(next, 'clip-screen')?.start).toBe(4);
    expect(next.tracks.find((track) => track.id === 'track-webcam')?.clips).toHaveLength(2);
  });

  it('refuses to move video onto an audio track', () => {
    const project = createDemoProject();
    expect(moveClip(project, 'clip-screen', 'track-mic', 4)).toBe(project);
  });

  it('refuses to move into a locked track', () => {
    const project = updateTrack(createDemoProject(), 'track-webcam', { locked: true });
    expect(moveClip(project, 'clip-screen', 'track-webcam', 4)).toBe(project);
  });

  it('toggles mute without touching clips', () => {
    const project = createDemoProject();
    const next = updateTrack(project, 'track-mic', { muted: true });
    expect(next.tracks.find((track) => track.id === 'track-mic')?.muted).toBe(true);
    expect(next.tracks.find((track) => track.id === 'track-mic')?.clips).toHaveLength(1);
  });
});

describe('clip properties', () => {
  it('clamps volume and ignores unchanged values', () => {
    const project = createDemoProject();
    expect(findClip(setClipVolume(project, 'clip-mic', 0.35), 'clip-mic')?.volume).toBe(0.35);
    expect(findClip(setClipVolume(project, 'clip-mic', 3), 'clip-mic')?.volume).toBe(1);
    expect(findClip(setClipVolume(project, 'clip-mic', -1), 'clip-mic')?.volume).toBe(0);
    expect(setClipVolume(project, 'clip-mic', 1)).toBe(project);
  });

  it('writes audio fades to audio fields and video fades to video fields', () => {
    const project = createDemoProject();
    const audio = setClipFades(project, 'clip-mic', { fadeIn: 1.5, fadeOut: 0.75 });
    expect(findClip(audio, 'clip-mic')?.fadeIn).toBe(1.5);
    expect(findClip(audio, 'clip-mic')?.fadeOut).toBe(0.75);

    const video = setClipFades(project, 'clip-screen', { fadeIn: 0.4, fadeOut: 0.6 });
    expect(findClip(video, 'clip-screen')?.videoFadeIn).toBe(0.4);
    expect(findClip(video, 'clip-screen')?.videoFadeOut).toBe(0.6);
    expect(findClip(video, 'clip-screen')?.fadeIn).toBe(0.15);
  });

  it('clamps fades to the clip duration', () => {
    const project = createDemoProject();
    const next = setClipFades(project, 'clip-mic', { fadeIn: 999 });
    expect(findClip(next, 'clip-mic')?.fadeIn).toBe(27);
  });

  it('merges and sanitises transforms', () => {
    const project = createDemoProject();
    const originalY = findClip(project, 'clip-webcam')?.transform.y;
    const next = setClipTransform(project, 'clip-webcam', {
      opacity: 2,
      x: 100,
      width: -5,
    });
    const transform = findClip(next, 'clip-webcam')?.transform;
    expect(transform?.opacity).toBe(1);
    expect(transform?.x).toBe(100);
    expect(transform?.width).toBe(1);
    expect(transform?.y).toBe(originalY);
    expect(setClipTransform(project, 'clip-webcam', {})).toBe(project);
  });
});

describe('crossfades', () => {
  function splitProject(): { project: Project; leftId: string; rightId: string } {
    const project = splitClip(createDemoProject(), 'clip-screen', 10);
    const [left, right] = clipsOf(project, 'track-screen');
    if (!left || !right) throw new Error('expected two clips');
    return { project, leftId: left.id, rightId: right.id };
  }

  it('overlaps adjacent clips and shortens the timeline', () => {
    const { project, leftId, rightId } = splitProject();
    const next = addCrossfade(project, 'track-screen', leftId, rightId, 2);
    const right = findClip(next, rightId);
    expect(right?.start).toBe(8);
    expect(right?.crossfade).toBe(2);
    expect((right?.start ?? 0) + (right?.duration ?? 0)).toBe(25);
    expect(clipsOf(next, 'track-screen').at(-1)?.start).toBe(8);
  });

  it('updates an existing crossfade duration', () => {
    const { project, leftId, rightId } = splitProject();
    const first = addCrossfade(project, 'track-screen', leftId, rightId, 1);
    const second = addCrossfade(first, 'track-screen', leftId, rightId, 3);
    expect(findClip(second, rightId)?.start).toBe(7);
    expect(findClip(second, rightId)?.crossfade).toBe(3);
  });

  it('restores spacing when removed', () => {
    const { project, leftId, rightId } = splitProject();
    const withFade = addCrossfade(project, 'track-screen', leftId, rightId, 2);
    const removed = removeCrossfade(withFade, rightId);
    expect(findClip(removed, rightId)?.start).toBe(10);
    expect(findClip(removed, rightId)?.crossfade).toBeUndefined();
    expect(projectDuration(removed)).toBeCloseTo(projectDuration(project), 5);
  });

  it('only joins adjacent clips on the same track', () => {
    const project = createDemoProject();
    expect(addCrossfade(project, 'track-screen', 'clip-screen', 'clip-webcam', 1)).toBe(project);
    const reversed = splitProject();
    expect(
      addCrossfade(reversed.project, 'track-screen', reversed.rightId, reversed.leftId, 1),
    ).toBe(reversed.project);
  });

  it('drops a stale crossfade when a clip moves away', () => {
    const { project, leftId, rightId } = splitProject();
    const withFade = addCrossfade(project, 'track-screen', leftId, rightId, 2);
    const moved = moveClip(withFade, rightId, 'track-webcam', 4);
    expect(findClip(moved, rightId)?.crossfade).toBeUndefined();
  });
});

describe('rippleDelete', () => {
  it('closes the gap on the same track', () => {
    const split = splitClip(createDemoProject(), 'clip-screen', 10);
    const rightId = clipsOf(split, 'track-screen')[1]?.id;
    if (!rightId) throw new Error('expected a right half');
    const twice = splitClip(split, rightId, 12);
    const middle = clipsOf(twice, 'track-screen')[1];
    if (!middle) throw new Error('expected a middle clip');

    const next = rippleDelete(twice, middle.id);
    const clips = clipsOf(next, 'track-screen');
    expect(clips.map((clip) => clip.start)).toEqual([0, 10]);
    expect(clips[1]?.duration).toBe(15);
  });

  it('leaves other tracks untouched', () => {
    const project = createDemoProject();
    const next = rippleDelete(project, 'clip-screen');
    expect(clipsOf(next, 'track-screen')).toHaveLength(0);
    expect(findClip(next, 'clip-mic')).toBeDefined();
  });
});

describe('duplicateClip', () => {
  it('places a copy right after the original', () => {
    const project = createDemoProject();
    const next = duplicateClip(project, 'clip-screen');
    const clips = clipsOf(next, 'track-screen');
    expect(clips).toHaveLength(2);
    expect(clips[1]?.start).toBe(27);
    expect(clips[1]?.name).toBe('Screen recording copy');
    expect(clips[1]?.id).not.toBe(clips[0]?.id);
  });
});

describe('addClip', () => {
  const fixture = findClip(createDemoProject(), 'clip-screen');
  if (!fixture) throw new Error('demo fixture missing');
  const template: Clip = fixture;

  function clip(overrides: Partial<Clip> = {}): Clip {
    return {
      ...template,
      id: crypto.randomUUID(),
      start: 40,
      duration: 6,
      ...overrides,
    };
  }

  it('maps clip kinds to track kinds', () => {
    expect(trackKindForClip('audio')).toBe('audio');
    expect(trackKindForClip('screen')).toBe('video');
    expect(trackKindForClip('image')).toBe('video');
  });

  it('inserts clips sorted by start', () => {
    const project = addTrack(createDemoProject(), 'video');
    const trackId = project.tracks[0]?.id;
    if (!trackId) throw new Error('expected a track');
    const late = clip({ start: 50 });
    const early = clip({ start: 30 });
    const first = addClip(project, trackId, late);
    const next = addClip(first, trackId, early);
    expect(clipsOf(next, trackId).map((item) => item.start)).toEqual([30, 50]);
  });

  it('rejects a visual clip on an audio track and vice versa', () => {
    const project = createDemoProject();
    expect(addClip(project, 'track-mic', clip())).toBe(project);
    expect(addClip(project, 'track-screen', clip({ kind: 'audio', name: 'Narration' }))).toBe(
      project,
    );
  });

  it('rejects unknown, locked and duplicate-id targets', () => {
    const project = createDemoProject();
    expect(addClip(project, 'missing-track', clip())).toBe(project);
    const locked = updateTrack(project, 'track-screen', { locked: true });
    expect(addClip(locked, 'track-screen', clip())).toBe(locked);
    const duplicate = clip({ id: 'clip-screen' });
    expect(addClip(project, 'track-screen', duplicate)).toBe(project);
  });

  it('rejects invalid timing', () => {
    const project = createDemoProject();
    expect(addClip(project, 'track-screen', clip({ start: -1 }))).toBe(project);
    expect(addClip(project, 'track-screen', clip({ duration: Number.NaN }))).toBe(project);
    expect(addClip(project, 'track-screen', clip({ duration: 0 }))).toBe(project);
  });

  it('leaves the original project untouched', () => {
    const project = createDemoProject();
    const next = addClip(project, 'track-screen', clip({ start: 30 }));
    expect(project.tracks.find((track) => track.id === 'track-screen')?.clips).toHaveLength(1);
    expect(next.tracks.find((track) => track.id === 'track-screen')?.clips).toHaveLength(2);
  });
});

describe('setProjectCaptions', () => {
  it('replaces the caption track and sorts it by start time', () => {
    const project = createDemoProject();
    const next = setProjectCaptions(project, [
      { id: 'b', start: 4, end: 5, text: 'Second', words: [] },
      { id: 'a', start: 1, end: 2, text: 'First', words: [] },
    ]);
    expect(next.captions.map((caption) => caption.id)).toEqual(['a', 'b']);
    expect(project.captions).toEqual([]);
    expect(next.updatedAt).not.toBe(project.updatedAt);
  });
});
