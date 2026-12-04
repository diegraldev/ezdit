import { describe, test } from 'vitest';
import {
  activeWordIndex,
  type CaptionMeasure,
  captionAt,
  captionBlockFont,
  captionFadeAlpha,
  captionsAt,
  captionsOpacityAt,
  layoutCaptionBlocks,
  layoutCaptionLines,
  resolveCaptionStyle,
} from '@/engine/captions';
import {
  blurWeightAt,
  createBlurBlock,
  normalizeBlurBlock,
  resolveBlurFollow,
  sampleBlurAt,
  smoothFollowPoint,
  writeBlurBounds,
  writeBlurSample,
} from '@/engine/effects/blur';
import {
  buildScene,
  clipAlphaAt,
  clipBlackoutAt,
  crossfadeDuration,
  crossfadeWindow,
  deviceFrameIndex,
  fitCoverUV,
  framePadFor,
  maskKindIndex,
  paddingScale,
  selectCameraClip,
  writeMaskResolution,
  writeSpotlight,
} from '@/engine/render/layout';
import {
  cameraFromKeyframes,
  easeInOut,
  evaluateKeyframes,
  logLerp,
  motionBlurSample,
  smoothstep,
  writeCamera,
} from '@/engine/render/math';
import { identityCamera } from '@/engine/render/types';
import type { Caption, CaptionStyle } from '@/state/schema';
import { createDemoProject } from '@/state/schema';
import { makeClip, makeTrack } from './fixtures';
import { golden } from './harness';

const measure: CaptionMeasure = (text, style) => text.length * style.size * 0.5;
const caption: Caption = {
  id: 'caption-1',
  start: 1,
  end: 4,
  text: 'Hello world again',
  words: [
    { text: 'Hello', start: 1, end: 1.4 },
    { text: 'world', start: 1.4, end: 1.8 },
    { text: 'again', start: 1.8, end: 2.2 },
  ],
};
const style: CaptionStyle = { font: 'sans', size: 42, position: 'bottom', highlightWord: false };
const captions = [
  { ...caption, id: 'a', start: 1, end: 2 },
  { ...caption, id: 'b', start: 2, end: 3 },
  { ...caption, id: 'c', start: 2.5, end: 4 },
];

const blurBlock = createBlurBlock({
  id: 'blur-1',
  start: 1,
  duration: 4,
  x: 0.5,
  y: 0.5,
  width: 0.25,
  height: 0.2,
  rotation: 0,
  strength: 1,
  feather: 0.08,
  radius: 0.22,
  follow: 'fixed',
  fade: 0,
});

describe('engine/captions/layout golden', () => {
  test('caption layout', () => {
    const resolved = resolveCaptionStyle(caption, 1920);
    golden('captions-layout', [
      {
        name: 'activity',
        input: { times: [0.99, 1, 2, 2.5, 3, 4] },
        output: {
          at: [0.99, 1, 2, 2.5, 3, 4].map((time) =>
            captionsAt(captions, time).map((item) => item.id),
          ),
          one: [2, 4].map((time) => captionAt(captions, time)?.id ?? null),
          words: [1.1, 1.5, 1.9, 2.1].map((time) => activeWordIndex(caption, time)),
          fade: [0.99, 1, 1.06, 1.5, 3.94, 4].map((time) => captionFadeAlpha(caption, time)),
          opacity: [0.99, 1.06, 2.5].map((time) => captionsOpacityAt(captions, time)),
        },
      },
      {
        name: 'style',
        input: { width: [1920, 960, 1280], scale: 1.5 },
        output: {
          scaled: [1920, 960, 1280].map((width) => resolveCaptionStyle(caption, width)),
          defaults: resolveCaptionStyle({ ...caption, style: undefined }, 1920, 1.5),
        },
      },
      {
        name: 'lines',
        input: { maxWidth: 260, maxLines: 3, measure: 'half-em' },
        output: {
          lines: layoutCaptionLines({ ...caption, style }, resolved, 260, measure, 3),
          hardBreak: layoutCaptionLines(
            { ...caption, text: 'one\ntwo three four five six' },
            resolved,
            260,
            measure,
            2,
          ),
        },
      },
      {
        name: 'blocks',
        input: { canvas: { width: 1920, height: 1080 } },
        output: {
          blocks: layoutCaptionBlocks(captions, {
            canvasWidth: 1920,
            canvasHeight: 1080,
            measureText: measure,
          }),
          font: captionBlockFont(
            layoutCaptionBlocks([caption], {
              canvasWidth: 1920,
              canvasHeight: 1080,
              measureText: measure,
            })[0] ??
              (() => {
                throw new Error('missing block');
              })(),
          ),
        },
      },
    ]);
  });
});

describe('engine/effects/blur golden', () => {
  test('blur blocks', () => {
    const context = {
      width: 1920,
      height: 1080,
      cursor: { x: 0.2, y: 0.3 },
      zoomFocus: { x: 0.6, y: 0.4 },
    };
    const outSample = {
      active: false,
      opacity: 0,
      centerX: 0,
      centerY: 0,
      halfWidth: 0,
      halfHeight: 0,
      rotation: 0,
      radius: 0,
      feather: 0,
      strength: 0,
    };
    const outBounds = { x: 0, y: 0, width: 0, height: 0 };
    const written = writeBlurSample(outSample, blurBlock, 2, context);
    writeBlurBounds(
      outBounds,
      written.centerX,
      written.centerY,
      written.halfWidth,
      written.halfHeight,
      written.rotation,
      8,
    );
    golden('effects-blur', [
      {
        name: 'create',
        input: { id: 'demo' },
        output: {
          defaults: createBlurBlock({ id: 'demo' }),
          clamped: createBlurBlock({
            id: 'clamped',
            start: -4,
            duration: -1,
            x: -1,
            y: 2,
            width: 0,
            height: 99,
            strength: 4,
            feather: 2,
            radius: -3,
            fade: 5,
          }),
        },
      },
      {
        name: 'normalize',
        input: { x: 4, width: -2 },
        output: normalizeBlurBlock({ ...blurBlock, x: 4, width: -2 }),
      },
      {
        name: 'weight',
        input: { times: [0.999, 1, 4.9, 5] },
        output: {
          noFade: [0.999, 1, 4.9, 5].map((time) => blurWeightAt(blurBlock, time)),
          fade: [2, 2.2, 2.4, 2.6, 4.8].map((time) =>
            blurWeightAt({ ...blurBlock, start: 2, duration: 4, fade: 0.4 }, time),
          ),
        },
      },
      {
        name: 'follow',
        input: { context },
        output: {
          fixed: resolveBlurFollow(blurBlock, context),
          cursor: resolveBlurFollow({ ...blurBlock, follow: 'cursor' }, context),
          zoom: resolveBlurFollow({ ...blurBlock, follow: 'zoom' }, context),
          smooth: smoothFollowPoint((time, out) => {
            out.x = time * 0.5;
            out.y = time * 0.25;
          }, 0.5),
        },
      },
      {
        name: 'sample',
        input: { time: 2, context },
        output: {
          sample: sampleBlurAt(blurBlock, 2, context),
          written,
          bounds: outBounds,
        },
      },
    ]);
  });
});

describe('engine/render/math golden', () => {
  test('math', () => {
    const track = [
      { time: 0, value: 1 },
      { time: 1, value: 3 },
      { time: 2, value: 5 },
    ];
    const scaling = [
      { time: 0, value: 1 },
      { time: 1, value: 9 },
    ];
    const eased = [
      { time: 0, value: 0, easing: 'easeInOut' as const },
      { time: 1, value: 10 },
    ];
    const cameraKeys = {
      scale: [
        { time: 0, value: 1 },
        { time: 1, value: 2 },
      ],
      x: [
        { time: 0, value: 0 },
        { time: 1, value: 100 },
      ],
      y: [
        { time: 0, value: 100 },
        { time: 1, value: 200 },
      ],
    };
    const camera = cameraFromKeyframes(cameraKeys, 0.5, 1920, 1080);
    const velocity = cameraFromKeyframes(cameraKeys, 0.5, 1920, 1080, 0.25);
    const written = writeCamera(identityCamera(960, 540), cameraKeys, 0.5, 1920, 1080, 0.25);
    golden('render-math', [
      {
        name: 'primitives',
        input: { clamp: [5, -5], smoothstep: 0.25, log: [0.5, 0.7] },
        output: {
          easeInOut: [0, 0.5, 1, 1.5].map(easeInOut),
          smoothstep: smoothstep(0, 1, 0.25),
          logLerp: [logLerp(1, 4, 0.5), logLerp(2, 2, 0.7)],
        },
      },
      {
        name: 'evaluateKeyframes',
        input: { times: [-1, 0, 0.5, 1, 9] },
        output: {
          fallback: evaluateKeyframes(undefined, 0.5, 7),
          clamped: [-1, 9].map((time) => evaluateKeyframes(track, time, 0)),
          scaling: [
            evaluateKeyframes(scaling, 0.5, 1, 'linear'),
            evaluateKeyframes(scaling, 0.5, 1, 'log'),
          ],
          eased: evaluateKeyframes(eased, 0.25, 0),
        },
      },
      {
        name: 'camera',
        input: { time: 0.5, width: 1920, height: 1080 },
        output: { camera, velocity, written },
      },
      {
        name: 'motionBlur',
        input: { frameSeconds: 1 / 60, output: [1920, 1080] },
        output: {
          motionBlurSample: motionBlurSample(velocity, 1 / 60, 1, 1, 1920, 1080),
          still: motionBlurSample(identityCamera(960, 540), 1 / 60, 1, 1, 1920, 1080),
          gain: motionBlurSample(velocity, 1 / 60, 1, 1, 1920, 1080, 0.25),
        },
      },
    ]);
  });
});

describe('engine/render/layout golden', () => {
  test('layout', () => {
    const demo = createDemoProject();
    const previous = makeClip('previous', { kind: 'screen', duration: 2, videoFadeOut: 1 });
    const next = makeClip('next', { kind: 'screen', start: 2, duration: 2, videoFadeIn: 1 });
    const track = makeTrack('track-video', 'video', [previous, next]);
    const explicitLeft = makeClip('left', { kind: 'screen', duration: 4 });
    const explicitRight = makeClip('right', {
      kind: 'screen',
      start: 3,
      duration: 4,
      crossfade: 1,
    });
    const explicit = makeTrack('track-video', 'video', [explicitLeft, explicitRight]);
    const masked = { shape: 'rounded' as const, previous: 'rounded' as const, morph: 0 };
    writeMaskResolution(masked, { shape: 'rounded', radius: 42, feather: 6 }, 0);
    const spotlightScene = buildScene(demo, 3);
    writeSpotlight(
      spotlightScene,
      { intensity: 1, radius: 0.5, feather: 0.35 },
      identityCamera(960, 540),
      1920,
      1080,
      0.4 * 1920,
      0.6 * 1080,
    );
    golden('render-layout', [
      {
        name: 'cover',
        input: { texture: [1600, 900], box: [900, 900] },
        output: {
          cover: fitCoverUV(1600, 900, 900, 900),
          crop: fitCoverUV(1600, 900, 900, 900, { x: 0, y: 0, width: 0.5, height: 1 }),
          invalid: fitCoverUV(0, 0, 100, 100),
        },
      },
      {
        name: 'paddingAndIds',
        input: { paddings: [undefined, 50, 100] },
        output: {
          padding: [paddingScale(undefined), paddingScale(50), paddingScale(100)],
          masks: ['rounded', 'circle', 'square', 'rectangle', 'full'].map((shape) =>
            maskKindIndex(shape as 'rounded'),
          ),
          frames: [undefined, 'macos', 'browser', 'laptop', 'phone'].map((frame) =>
            deviceFrameIndex(frame),
          ),
          framePad: [undefined, 'macos'].map((frame) => framePadFor(frame, 1920, 1080)),
        },
      },
      {
        name: 'crossfades',
        input: { previous, next },
        output: {
          duration: crossfadeDuration(previous, next),
          window: crossfadeWindow(previous, next),
          alphas: [
            [previous, 1.5],
            [next, 1.5],
            [previous, 2],
            [next, 2],
            [previous, 2.5],
            [next, 2.5],
            [previous, 1.75],
            [next, 2.25],
          ].map(([clip, time]) => clipAlphaAt(track, clip as typeof previous, time as number)),
          blackout: [previous, next].flatMap((clip) =>
            [1.9, 2, 2.1].map((time) => clipBlackoutAt(track, clip, time)),
          ),
          explicit: {
            duration: crossfadeDuration(explicitLeft, explicitRight),
            alphaLeft: clipAlphaAt(explicit, explicitLeft, 3.5),
            alphaRight: clipAlphaAt(explicit, explicitRight, 3.5),
          },
        },
      },
      {
        name: 'scene',
        input: { project: 'demo', times: [0, 3, 14, 27] },
        output: {
          scenes: [0, 3, 14, 27].map((time) => buildScene(demo, time)),
          cameraClip: selectCameraClip(demo, 3)?.id ?? null,
        },
      },
      {
        name: 'placement',
        input: { clipId: 'clip-screen', time: 3 },
        output: { mask: masked, spotlight: spotlightScene.spotlight },
      },
    ]);
  });
});
