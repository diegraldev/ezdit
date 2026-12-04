import { describe, test } from 'vitest';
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
} from '@/app/media/placement';
import {
  applyKeystrokesFromTelemetry,
  applySfxFromTelemetry,
  clearKeystrokesForClip,
  clearSfxForClip,
  planKeystrokeBlocks,
  SFX_KEYS_TRACK_ID,
  SFX_TRACK_ID,
} from '@/editor/keys/generate';
import { createDemoProject, DEFAULT_KEYSTROKE_STYLE, findClip } from '@/state/schema';
import { keyEvent, makeClip, makeProject, makeTrack, telemetry } from './fixtures';
import { golden } from './harness';

const CANVAS = { width: 1920, height: 1080, fps: 60 };

function asset(overrides: Partial<PlacementAsset> = {}): PlacementAsset {
  return { id: 'asset-1', name: 'Screen take', kind: 'video', ...overrides };
}

function clipSummary(project: ReturnType<typeof createDemoProject>) {
  return {
    tracks: project.tracks.map((track) => ({
      id: track.id,
      kind: track.kind,
      clips: track.clips.map((clip) => ({
        id: clip.id,
        kind: clip.kind,
        start: clip.start,
        duration: clip.duration,
        mediaId: clip.mediaId,
      })),
    })),
  };
}

const keystrokeProject = (() => {
  const base = createDemoProject();
  return makeProject(
    [
      makeTrack('track-video', 'video', [
        makeClip('clip-screen', {
          kind: 'screen',
          start: 5,
          duration: 10,
          sourceIn: 2,
          mediaId: 'asset-1',
          effects: { cursor: true, motionBlur: 0 },
        }),
      ]),
      makeTrack('track-mic', 'audio', []),
    ],
    base.captions,
  );
})();

const keys = telemetry([
  keyEvent(2.5, 'a', 'KeyA'),
  keyEvent(2.6, 'b', 'KeyB'),
  keyEvent(2.7, 'c', 'KeyC'),
  keyEvent(4, 'P', 'KeyP', { ctrl: true, shift: true }),
  keyEvent(6, 'Enter', 'Enter'),
  keyEvent(7, 'x', 'KeyX'),
  keyEvent(7.1, 'y', 'KeyY'),
]);

const clicks = telemetry([
  { kind: 'down', t: 3, x: 0.5, y: 0.5, button: 'left' },
  { kind: 'up', t: 3.08, x: 0.5, y: 0.5, button: 'left' },
  { kind: 'down', t: 8, x: 0.5, y: 0.5, button: 'right' },
  { kind: 'up', t: 8.08, x: 0.5, y: 0.5, button: 'right' },
]);

describe('app/media/placement golden', () => {
  test('placement', () => {
    const empty = { ...createDemoProject(), tracks: [] };
    const video = insertMediaAsset(empty, asset({ id: 'media-screen' }), { at: 4, canvas: CANVAS });
    const audio = insertMediaAsset(empty, asset({ id: 'media-mic', kind: 'audio' }), {
      at: 0,
      canvas: CANVAS,
    });
    const requested = insertMediaAsset(
      createDemoProject(),
      asset({ id: 'media-audio', kind: 'audio' }),
      {
        at: 60,
        canvas: CANVAS,
        trackId: 'track-mic',
      },
    );
    const wrongTrack = insertMediaAsset(
      createDemoProject(),
      asset({ id: 'media-audio', kind: 'audio' }),
      {
        at: 60,
        canvas: CANVAS,
        trackId: 'track-screen',
      },
    );
    const pair = insertMediaAssets(
      empty,
      [
        asset({ id: 'take-screen', clipKind: 'screen' }),
        asset({ id: 'take-webcam', clipKind: 'webcam' }),
      ],
      { at: 0, canvas: CANVAS },
    );
    golden('app-media-placement', [
      {
        name: 'defaults',
        input: { canvas: CANVAS },
        output: {
          clipKind: [
            clipKindForAsset(asset()),
            clipKindForAsset(asset({ kind: 'image' })),
            clipKindForAsset(asset({ kind: 'audio' })),
            clipKindForAsset(asset({ kind: 'video', clipKind: 'webcam' })),
          ],
          duration: [
            durationForAsset(asset({ kind: 'image' })),
            durationForAsset(asset({ kind: 'audio' })),
            durationForAsset(asset({ duration: 42 })),
          ],
          constants: { IMAGE_CLIP_DURATION, AUDIO_CLIP_DURATION },
          transforms: {
            video: defaultTransform('video', CANVAS, { width: 1920, height: 1080 }),
            webcam: defaultTransform('webcam', CANVAS, { width: 1280, height: 720 }),
            audio: defaultTransform('audio', CANVAS),
          },
        },
      },
      {
        name: 'insertVideo',
        input: { asset: 'media-screen', at: 4 },
        output: {
          placed: video && {
            trackId: video.trackId,
            clipId: video.clipId,
            clip: findClip(video.project, video.clipId),
            summary: clipSummary(video.project),
          },
        },
      },
      {
        name: 'insertAudio',
        input: { asset: 'media-mic', at: 0, trackId: null },
        output: audio && {
          trackId: audio.trackId,
          clipId: audio.clipId,
          clip: findClip(audio.project, audio.clipId),
          summary: clipSummary(audio.project),
        },
      },
      {
        name: 'requestedTracks',
        input: { requested: 'track-mic', wrong: 'track-screen' },
        output: {
          requested: requested && {
            trackId: requested.trackId,
            clipId: requested.clipId,
            summary: clipSummary(requested.project),
          },
          wrong: wrongTrack && { trackId: wrongTrack.trackId, clipId: wrongTrack.clipId },
        },
      },
      {
        name: 'pair',
        input: { assets: ['take-screen', 'take-webcam'] },
        output: {
          summary: clipSummary(pair.project),
          media: pair.project.tracks.flatMap((track) => track.clips.map((clip) => clip.mediaId)),
          find: findClipIdForMedia(pair.project, 'take-webcam'),
        },
      },
    ]);
  });
});

describe('editor/keys/generate golden', () => {
  test('keystrokes and sfx', () => {
    const blocks = planKeystrokeBlocks(
      keystrokeProject.tracks[0]?.clips[0] ?? makeClip('clip-screen', { kind: 'screen' }),
      keys,
    );
    const applied = applyKeystrokesFromTelemetry(keystrokeProject, 'clip-screen', keys);
    const sfx = applySfxFromTelemetry(keystrokeProject, 'clip-screen', clicks);
    golden('editor-keys-generate', [
      {
        name: 'planKeystrokeBlocks',
        input: { clip: { start: 5, sourceIn: 2, duration: 10 }, keys: 'typed+shortcut' },
        output: blocks,
      },
      {
        name: 'applyKeystrokesFromTelemetry',
        input: { clipId: 'clip-screen', glyphs: true },
        output: {
          added: applied.added,
          removed: applied.removed,
          keystrokes: applied.project.keystrokes,
          style: applied.project.keystrokeStyle ?? DEFAULT_KEYSTROKE_STYLE,
          cleared: clearKeystrokesForClip(
            { ...applied.project, keystrokes: applied.project.keystrokes },
            'clip-screen',
          ),
        },
      },
      {
        name: 'applySfxFromTelemetry',
        input: { clipId: 'clip-screen', clicks: 2, typing: 1 },
        output: {
          clicks: sfx.clicks,
          bursts: sfx.bursts,
          removed: sfx.removed,
          ok: sfx.ok,
          trackIds: sfx.project.tracks.map((track) => track.id),
          sfxTrack: sfx.project.tracks.find((track) => track.id === SFX_TRACK_ID),
          keysTrack: sfx.project.tracks.find((track) => track.id === SFX_KEYS_TRACK_ID),
          cleared: clearSfxForClip(sfx.project, 'clip-screen'),
        },
      },
    ]);
  });
});
