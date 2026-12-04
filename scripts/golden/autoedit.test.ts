import { describe, test } from 'vitest';
import { applyAutoZoomToProject, zoomSegmentsForClip } from '@/engine/autoedit/apply';
import {
  buildCameraKeyframes,
  buildZoomSegments,
  cameraAt,
  planAutoZoom,
  sampleCameraAt,
  trackDuration,
} from '@/engine/autoedit/autoZoom';
import { ClipCursor, ProjectCursorSampler } from '@/engine/autoedit/clipCursor';
import {
  buildClickEffects,
  buildCursorPath,
  cursorAppearance,
  cursorMotionBlur,
  sampleCursor,
} from '@/engine/autoedit/cursor';
import { CursorOverlay } from '@/engine/autoedit/cursorOverlay';
import {
  createSpeedMap,
  detectSpeechRanges,
  planIdleSpeedup,
  planSpeedSegments,
} from '@/engine/autoedit/idleSpeedup';
import {
  buildKeystrokeChips,
  describeModifiers,
  normalizeChip,
} from '@/engine/autoedit/keystrokes';
import {
  CAMERA_SPRING,
  clamp01,
  criticallyDamped,
  lastIndexAtOrBefore,
  lerp,
  logLerp,
  smoothstep,
  smoothstepSlope,
  springState,
  springStep,
} from '@/engine/autoedit/motion';
import { planReframe, reframeRect, reframeSize, sampleReframe } from '@/engine/autoedit/reframe';
import {
  isTypingSoundKey,
  planSfx,
  sourceIntervalVisible,
  sourceTimeToTimeline,
} from '@/engine/autoedit/sfx';
import { createDemoProject } from '@/state/schema';
import {
  click,
  keyEvent,
  makeClip,
  makeProject,
  makeTrack,
  move,
  sweep,
  telemetry,
} from './fixtures';
import { golden } from './harness';

const clickTrack = telemetry(click(2, 0.5, 0.5));
const sweepTrack = telemetry(sweep(0.1, 0.9, 0, 3));
const quietTrack = telemetry(sweep(0.4, 0.6, 0, 1));

function audioOf(bursts: readonly (readonly [number, number])[], duration: number): Float32Array {
  const sampleRate = 1000;
  const samples = new Float32Array(Math.round(duration * sampleRate));
  for (const [start, end] of bursts) {
    for (
      let index = Math.round(start * sampleRate);
      index < Math.round(end * sampleRate);
      index += 1
    ) {
      samples[index] = 0.5;
    }
  }
  return samples;
}

const typedEvents = ['h', 'i', ' ', 'y', 'o', 'u'].map((character, index) =>
  keyEvent(
    2 + index * 0.15,
    character,
    character === ' ' ? 'Space' : `Key${character.toUpperCase()}`,
  ),
);

describe('engine/autoedit/autoZoom golden', () => {
  test('planning and camera', () => {
    const plan = planAutoZoom(clickTrack);
    const segments = buildZoomSegments(clickTrack);
    const custom = planAutoZoom(telemetry(click(4, 0.5, 0.5)), { leadIn: 0.5, tail: 2 });
    const farApart = planAutoZoom(telemetry([...click(2, 0.3, 0.4), ...click(12, 0.7, 0.6)]), {
      endTime: 20,
    });
    const keyframes = buildCameraKeyframes(clickTrack, segments);
    const sampled = [0, 1, 2, 3, 4].map((time) => sampleCameraAt(plan.keyframes, time));
    const camera = [0, 1, 2, 3, 4].map((time) => cameraAt(segments, clickTrack, time));
    golden('autoedit-autoZoom', [
      {
        name: 'planAutoZoom',
        input: { track: 'click', options: {} },
        output: {
          duration: plan.duration,
          segments: plan.segments,
          keyframeCount: plan.keyframes.length,
          firstKeyframes: plan.keyframes.slice(0, 5),
          lastKeyframes: plan.keyframes.slice(-5),
        },
      },
      {
        name: 'options',
        input: { leadIn: 0.5, tail: 2 },
        output: {
          customSegments: custom.segments,
          farApartSegments: farApart.segments,
          empty: planAutoZoom(telemetry([])),
        },
      },
      {
        name: 'cameraAt',
        input: { times: [0, 1, 2, 3, 4], segments },
        output: {
          camera,
          sampled,
          keyframes,
          durations: [clickTrack, sweepTrack].map((track) => trackDuration(track)),
        },
      },
      {
        name: 'applyToProject',
        input: { clipId: 'clip-screen' },
        output: {
          segmentsForClip: zoomSegmentsForClip(
            createDemoProject().tracks[1]?.clips[0] ?? makeClip('x', { kind: 'screen' }),
            clickTrack,
          ),
          applied: applyAutoZoomToProject(createDemoProject(), 'clip-screen', clickTrack),
        },
      },
    ]);
  });
});

describe('engine/autoedit/cursor golden', () => {
  test('cursor path', () => {
    const path = buildCursorPath(sweepTrack);
    const clicks = buildClickEffects(clickTrack);
    golden('autoedit-cursor', [
      {
        name: 'path',
        input: { track: 'sweep', options: {} },
        output: {
          count: path.count,
          start: path.start,
          end: path.end,
          width: path.width,
          height: path.height,
          samples: [0, 1, 1.5, 2, 3].map((time) => sampleCursor(path, time)),
        },
      },
      {
        name: 'idleAndShapes',
        input: { idleHide: 1.5 },
        output: {
          idle: [sweepTrack, quietTrack].map((track) => {
            const idle = buildCursorPath(track, { idleHide: 1.5 });
            return [sampleCursor(idle, 0.3), sampleCursor(idle, 2.2)];
          }),
          shapes: [
            sampleCursor(
              buildCursorPath(
                telemetry([
                  move(0, 0.4, 0.5),
                  { kind: 'cursor', t: 0.5, shape: 'text' },
                  move(0.6, 0.41, 0.5),
                ]),
              ),
              0.3,
            ),
            sampleCursor(
              buildCursorPath(
                telemetry([
                  move(0, 0.4, 0.5),
                  { kind: 'cursor', t: 0.5, shape: 'text' },
                  move(0.6, 0.41, 0.5),
                ]),
              ),
              0.7,
            ),
          ],
          empty: sampleCursor(buildCursorPath(telemetry([])), 3),
        },
      },
      {
        name: 'clicksAndBlur',
        input: { track: 'click' },
        output: {
          clicks,
          blur: cursorMotionBlur(path, 1.5),
          blurFast: cursorMotionBlur(path, 1.5, { threshold: 0 }),
          appearance: [
            cursorAppearance('arrow'),
            cursorAppearance('text', 2),
            cursorAppearance('pointer', 0.5),
          ],
        },
      },
    ]);
  });
});

describe('engine/autoedit/cursorOverlay golden', () => {
  test('overlay frames', () => {
    const overlay = new CursorOverlay(
      telemetry([
        move(0, 0.4, 0.5),
        { kind: 'cursor', t: 0.2, shape: 'text' },
        ...click(1, 0.3, 0.7),
      ]),
      { clipId: 'clip-screen', style: 'outline', size: 2, ripple: 1 },
    );
    const plain = new CursorOverlay(telemetry([move(0, 0.4, 0.5), ...click(1, 0.3, 0.7)]), {
      ripple: 0,
    });
    golden('autoedit-cursorOverlay', [
      {
        name: 'frames',
        input: { times: [0.25, 1, 1.175, 1.4] },
        output: {
          frames: [0.25, 1, 1.175, 1.4].map((time) => overlay.sample(time)),
          plain: [1, 1.1].map((time) => plain.sample(time)),
        },
      },
    ]);
  });
});

describe('engine/autoedit/clipCursor golden', () => {
  test('clip mapping', () => {
    const project = {
      ...createDemoProject(),
      tracks: createDemoProject().tracks.map((track) => ({
        ...track,
        clips: track.clips.map((clip) =>
          clip.id === 'clip-screen' ? { ...clip, start: 10, sourceIn: 5, duration: 20 } : clip,
        ),
      })),
    };
    const cursor = new ClipCursor(telemetry(sweep(0.4, 0.6, 4, 8)), {
      clipId: 'clip-screen',
      style: 'soft',
      size: 2,
      idleHide: 0.8,
    });
    const sampler = new ProjectCursorSampler(project, new Map([[cursor.clipId, cursor]]));
    golden('autoedit-clipCursor', [
      {
        name: 'sampling',
        input: { times: [9, 10, 12, 20, 31] },
        output: {
          direct: [5, 7, 9].map((time) => cursor.sampleSource(time)),
          framed: [9, 10, 12, 20, 31].map((time) => sampler.sample(time)),
        },
      },
    ]);
  });
});

describe('engine/autoedit/idleSpeedup golden', () => {
  test('speech and speed map', () => {
    const speedTrack = telemetry([
      ...sweep(0.3, 0.3, 0, 1),
      ...sweep(0.5, 0.5, 6, 7),
      keyEvent(6.2, 'a', 'KeyA'),
    ]);
    const segments = planSpeedSegments(sweepTrack, { endTime: 10 });
    golden('autoedit-idleSpeedup', [
      {
        name: 'detectSpeechRanges',
        input: { bursts: [[1, 1.5]], duration: 3 },
        output: {
          burst: detectSpeechRanges(audioOf([[1, 1.5]], 3), 1000, {
            minSpeech: 0.2,
            minSilence: 0.2,
          }),
          silence: detectSpeechRanges(new Float32Array(3000), 1000),
          merged: detectSpeechRanges(
            audioOf(
              [
                [1, 1.3],
                [1.5, 1.8],
              ],
              3,
            ),
            1000,
            {
              minSpeech: 0.2,
              minSilence: 0.15,
              mergeGap: 0.3,
            },
          ),
        },
      },
      {
        name: 'segments',
        input: { track: 'sweep', endTime: 10 },
        output: {
          segments,
          map: createSpeedMap(segments, 10),
          idle: planIdleSpeedup(speedTrack, { endTime: 10 }),
        },
      },
    ]);
  });
});

describe('engine/autoedit/keystrokes golden', () => {
  test('chips', () => {
    const shortcut = telemetry([keyEvent(1, 'P', 'KeyP', { ctrl: true, shift: true })]);
    const typing = telemetry(typedEvents);
    const named = telemetry([keyEvent(3, 'Enter', 'Enter')]);
    const modifiersOnly = telemetry([
      keyEvent(1, 'Control', 'ControlLeft', { ctrl: true }),
      keyEvent(1.2, 'Shift', 'ShiftLeft', { shift: true }),
    ]);
    golden('autoedit-keystrokes', [
      {
        name: 'chips',
        input: { shortcut: 'Ctrl+Shift+P', typing: 'hi you', named: 'Enter' },
        output: {
          shortcut: buildKeystrokeChips(shortcut),
          glyphs: buildKeystrokeChips(shortcut, { modifierGlyphs: true }),
          typing: buildKeystrokeChips(typing),
          hiddenTyping: buildKeystrokeChips(telemetry([keyEvent(2, 'a', 'KeyA')]), {
            hideTyping: true,
          }),
          named: buildKeystrokeChips(named),
          modifiersOnly: buildKeystrokeChips(modifiersOnly),
          repeat: buildKeystrokeChips(
            telemetry([keyEvent(1, 'a', 'KeyA'), keyEvent(1.01, 'a', 'KeyA')]),
          ),
        },
      },
      {
        name: 'helpers',
        input: { modifiers: { ctrl: true, shift: true, alt: false, meta: false } },
        output: {
          describe: describeModifiers({ ctrl: true, shift: true, alt: false, meta: false }),
          glyphs: describeModifiers({ ctrl: true, shift: true, alt: false, meta: false }, true),
          normalize: normalizeChip(
            {
              id: 'chip',
              kind: 'typing',
              text: 'hi',
              start: -1,
              end: 1.1,
              keys: ['h', 'i'],
              modifiers: { ctrl: false, shift: false, alt: false, meta: false },
              keyCount: 2,
            },
            2,
          ),
        },
      },
    ]);
  });
});

describe('engine/autoedit/reframe golden', () => {
  test('reframe', () => {
    const frames = planReframe(sweepTrack, { endTime: 3 });
    golden('autoedit-reframe', [
      {
        name: 'size',
        input: { aspects: [9 / 16, 1] },
        output: {
          nineBySixteen: reframeSize(1920, 1080, 9 / 16),
          square: reframeSize(1920, 1080, 1),
          small: reframeSize(1000, 1000, 9 / 16),
        },
      },
      {
        name: 'plan',
        input: { track: 'sweep', endTime: 3 },
        output: {
          count: frames.length,
          first: frames.slice(0, 3),
          middle: frames.slice(Math.floor(frames.length / 2), Math.floor(frames.length / 2) + 3),
          last: frames.slice(-3),
          sampled: [0, 1, 2, 3].map((time) => sampleReframe(frames, time)),
          rect: frames[0] ? reframeRect(frames[0]) : null,
          empty: planReframe(telemetry([])),
          square: planReframe(sweepTrack, { endTime: 3, targetAspect: 1 }).slice(0, 2),
        },
      },
    ]);
  });
});

describe('engine/autoedit/sfx golden', () => {
  test('plan', () => {
    const clicks = telemetry([
      move(0.5, 0.5),
      ...click(1, 0.5),
      ...click(1.02, 0.5),
      ...click(1.5, 0.5),
    ]);
    const typing = telemetry(typedEvents);
    golden('autoedit-sfx', [
      {
        name: 'keys',
        input: ['Shift', 'Meta', 'Dead', 'a', 'Enter'],
        output: ['Shift', 'Meta', 'Dead', 'a', 'Enter'].map(isTypingSoundKey),
      },
      {
        name: 'planSfx',
        input: { clicks, typing },
        output: {
          clicks: planSfx(clicks),
          typed: planSfx(typing),
          split: planSfx(
            telemetry([
              ...typedEvents,
              ...typedEvents.map((event) =>
                event.kind === 'key' ? { ...event, t: event.t + 4 } : event,
              ),
            ]),
          ),
        },
      },
      {
        name: 'mapping',
        input: { times: [0, 1, 2] },
        output: {
          sourceToTimeline: [0, 1, 2].map((time) =>
            sourceTimeToTimeline(time, { start: 5, sourceIn: 2 }),
          ),
          visible: [
            sourceIntervalVisible(0, 1, { start: 5, sourceIn: 2, duration: 10 }),
            sourceIntervalVisible(9, 12, { start: 5, sourceIn: 2, duration: 10 }),
          ],
        },
      },
    ]);
  });
});

describe('engine/autoedit/motion golden', () => {
  test('springs and easing', () => {
    const state = springState(0);
    const steps: Array<{ value: number; velocity: number }> = [];
    for (let index = 0; index < 8; index += 1) {
      springStep(state, 1, 1 / 60, CAMERA_SPRING);
      steps.push({ value: state.value, velocity: state.velocity });
    }
    const items = [{ t: 0 }, { t: 1 }, { t: 2 }, { t: 4 }];
    golden('autoedit-motion', [
      {
        name: 'primitives',
        input: { values: [-1, 0, 0.25, 0.5, 1, 2] },
        output: {
          clamp01: [-1, 0, 0.25, 0.5, 1, 2].map(clamp01),
          lerp: [lerp(0, 10, 0.25), lerp(-4, 4, 0.5)],
          logLerp: [logLerp(1, 4, 0.5), logLerp(0, 4, 0.5)],
          smoothstep: [smoothstep(0), smoothstep(0.25), smoothstep(0.5), smoothstep(1)],
          smoothstepSlope: [0, 0.25, 0.5, 0.75, 1].map(smoothstepSlope),
        },
      },
      {
        name: 'spring',
        input: { target: 1, dt: 1 / 60, steps: 8, spring: CAMERA_SPRING },
        output: { steps, settled: criticallyDamped(1, 0, 8, 0.5) },
      },
      {
        name: 'search',
        input: { items: items.map((item) => item.t), values: [-1, 0, 1.5, 2, 4, 9] },
        output: [-1, 0, 1.5, 2, 4, 9].map((value) =>
          lastIndexAtOrBefore(items, value, (item) => item.t),
        ),
      },
    ]);
  });
});

describe('engine/autoedit/apply golden', () => {
  test('apply to project', () => {
    const project = makeProject([
      makeTrack('track-screen', 'video', [
        makeClip('clip-screen', { kind: 'screen', start: 10, sourceIn: 4, duration: 20 }),
      ]),
    ]);
    golden('autoedit-apply', [
      {
        name: 'zoomSegmentsForClip',
        input: { clip: { start: 10, sourceIn: 4 }, clicks: [2] },
        output: zoomSegmentsForClip(
          project.tracks[0]?.clips[0] ?? makeClip('x', { kind: 'screen' }),
          clickTrack,
        ),
      },
      {
        name: 'applyAutoZoomToProject',
        input: { clipId: 'clip-screen', options: { replaceExisting: true, spotlight: true } },
        output: applyAutoZoomToProject(project, 'clip-screen', clickTrack, {
          replaceExisting: true,
          spotlight: true,
        }),
      },
    ]);
  });
});
