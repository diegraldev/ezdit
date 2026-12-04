import { describe, expect, it } from 'vitest';
import { addTrack, moveClip, splitClip, trimClip, updateTrack } from './ops';
import { createDemoProject, findClip, projectDuration } from './schema';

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

  it('ignores cuts outside the clip', () => {
    const project = createDemoProject();
    expect(splitClip(project, 'clip-screen', 0.01)).toBe(project);
    expect(splitClip(project, 'clip-screen', 40)).toBe(project);
  });

  it('creates a distinct id for the right half', () => {
    const project = createDemoProject();
    const next = splitClip(project, 'clip-mic', 8);
    const ids = next.tracks.flatMap((track) => track.clips.map((clip) => clip.id));
    expect(new Set(ids).size).toBe(ids.length);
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

  it('toggles mute without touching clips', () => {
    const project = createDemoProject();
    const next = updateTrack(project, 'track-mic', { muted: true });
    expect(next.tracks.find((track) => track.id === 'track-mic')?.muted).toBe(true);
    expect(next.tracks.find((track) => track.id === 'track-mic')?.clips).toHaveLength(1);
  });
});
