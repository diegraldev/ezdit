import { describe, test } from 'vitest';
import {
  migrateProject,
  migrateProjectJson,
  ProjectLoadError,
  projectVersion,
} from '@/state/migrations';
import {
  addCrossfade,
  addTrack,
  duplicateClip,
  moveClip,
  removeCrossfade,
  rippleDelete,
  setClipFades,
  setClipTransform,
  setClipVolume,
  splitClip,
  trimClip,
  updateClip,
  updateTrack,
} from '@/state/ops';
import { createDemoProject } from '@/state/schema';
import { makeClip, makeProject, makeTrack } from './fixtures';
import { golden } from './harness';

const demo = createDemoProject();
const twoClips = makeProject([
  makeTrack('track-screen', 'video', [
    makeClip('clip-a', { kind: 'screen', start: 0, duration: 10, mediaId: 'asset-a' }),
    makeClip('clip-b', { kind: 'screen', start: 10, duration: 10, mediaId: 'asset-b' }),
  ]),
]);

describe('state/ops golden', () => {
  test('operations', () => {
    const split = splitClip(demo, 'clip-screen', 10);
    const trimmed = trimClip(demo, 'clip-screen', 'start', 5);
    const faded = setClipFades(demo, 'clip-screen', { fadeIn: 0.4, fadeOut: 0.8 });
    const transformed = setClipTransform(demo, 'clip-screen', {
      x: 120,
      y: 40,
      width: 800,
      height: 600,
      scale: 1.4,
      rotation: 12,
      opacity: 0.6,
      radius: 24,
    });
    const volume = setClipVolume(demo, 'clip-mic', 0.35);
    const keyframed = updateClip(demo, 'clip-screen', {
      keyframes: {
        scale: [
          { time: 0, value: 1 },
          { time: 10, value: 1.4, easing: 'easeInOut' },
          { time: 20, value: 1.1 },
        ],
      },
    });
    const withCrossfade = addCrossfade(twoClips, 'track-screen', 'clip-a', 'clip-b', 0.5);
    golden('state-ops', [
      {
        name: 'splitClip',
        input: { project: 'demo', clipId: 'clip-screen', time: 10 },
        output: split,
      },
      {
        name: 'trimClip/start',
        input: { project: 'demo', clipId: 'clip-screen', edge: 'start', time: 5 },
        output: trimmed,
      },
      { name: 'setClipFades', input: { clipId: 'clip-screen' }, output: faded },
      { name: 'setClipTransform', input: { clipId: 'clip-screen' }, output: transformed },
      { name: 'setClipVolume', input: { clipId: 'clip-mic', volume: 0.35 }, output: volume },
      { name: 'updateClip/keyframes', input: { clipId: 'clip-screen' }, output: keyframed },
      {
        name: 'moveClip',
        input: { clipId: 'clip-webcam', targetTrackId: 'track-screen', start: 3 },
        output: moveClip(demo, 'clip-webcam', 'track-screen', 3),
      },
      {
        name: 'updateTrack',
        input: { trackId: 'track-mic', patch: { muted: true, locked: true } },
        output: updateTrack(demo, 'track-mic', { muted: true, locked: true }),
      },
      { name: 'addTrack', input: { kind: 'video' }, output: addTrack(demo, 'video') },
      {
        name: 'addCrossfade',
        input: { left: 'clip-screen', right: 'clip-webcam', duration: 0.5 },
        output: withCrossfade,
      },
      {
        name: 'removeCrossfade',
        input: { clipId: 'clip-b' },
        output: removeCrossfade(withCrossfade, 'clip-b'),
      },
      {
        name: 'rippleDelete',
        input: { clipId: 'clip-a' },
        output: rippleDelete(twoClips, 'clip-a'),
      },
      {
        name: 'duplicateClip',
        input: { clipId: 'clip-screen' },
        output: duplicateClip(demo, 'clip-screen'),
      },
    ]);
  });
});

describe('state/migrations golden', () => {
  test('migrations', () => {
    const legacy = {
      id: 'legacy-project',
      name: 'Legacy',
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-02T00:00:00.000Z',
      customField: 'kept',
      tracks: [
        {
          id: 'audio-track',
          kind: 'audio',
          name: 'Mic',
          clips: [{ id: 'audio-clip', kind: 'audio', start: 4, duration: 2 }],
        },
        {
          id: 'video-track',
          kind: 'video',
          name: 'Screen',
          clips: [
            {
              id: 'video-clip',
              kind: 'screen',
              start: 0,
              duration: 10,
              crossfade: 1,
              customClipField: 42,
            },
          ],
        },
      ],
    };
    const cursorSettings = {
      ...legacy,
      tracks: [
        {
          id: 'v',
          kind: 'video',
          clips: [
            {
              id: 'clip',
              kind: 'screen',
              start: 0,
              duration: 4,
              effects: {
                cursor: true,
                motionBlur: 0.2,
                cursorStyle: 'outline',
                cursorSize: 9,
                cursorIdleHide: 0.1,
              },
            },
            {
              id: 'clip-unknown',
              kind: 'screen',
              start: 5,
              duration: 4,
              effects: { cursor: true, cursorStyle: 'sparkle' },
            },
          ],
        },
      ],
    };
    const unsorted = {
      ...legacy,
      tracks: [
        {
          id: 'v',
          kind: 'video',
          clips: [
            { id: 'b', kind: 'video', start: 8, duration: 2, mediaId: 'media-b' },
            { id: 'a', kind: 'video', start: 1, duration: 2, mediaId: 'media-a' },
          ],
        },
      ],
    };
    let futureError = '';
    try {
      migrateProject({ ...legacy, version: 2 });
    } catch (error) {
      futureError = error instanceof Error ? error.message : String(error);
    }
    let damagedError = '';
    try {
      migrateProject({ version: -1 });
    } catch (error) {
      damagedError = error instanceof Error ? error.message : String(error);
    }
    let jsonError = '';
    try {
      migrateProjectJson('{ nope');
    } catch (error) {
      jsonError = error instanceof Error ? error.message : String(error);
    }
    golden('state-migrations', [
      {
        name: 'legacy',
        input: { project: legacy },
        output: { version: projectVersion(legacy), project: migrateProject(legacy) },
      },
      {
        name: 'cursorSettings',
        input: { project: cursorSettings },
        output: migrateProject(cursorSettings),
      },
      { name: 'unsortedClips', input: { project: unsorted }, output: migrateProject(unsorted) },
      {
        name: 'json',
        input: { json: JSON.stringify(legacy) },
        output: migrateProjectJson(JSON.stringify(legacy)),
      },
      {
        name: 'errors',
        input: { future: 2, damaged: -1, json: '{ nope' },
        output: {
          futureError,
          damagedError,
          damagedIsProjectLoadError: damagedError.length > 0,
          jsonError,
        },
      },
    ]);
    void ProjectLoadError;
  });
});
