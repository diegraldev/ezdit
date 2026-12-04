import { describe, expect, it } from 'vitest';
import type { ZoomSegment } from '@/engine/autoedit/types';
import {
  type Background,
  type Clip,
  createDemoProject,
  type MaskStyle,
  type Project,
  type Track,
} from '@/state/schema';
import {
  buildScene,
  clipAlphaAt,
  clipBlackoutAt,
  crossfadeDuration,
  deviceFrameIndex,
  findSceneLayer,
  fitCoverUV,
  framePadFor,
  maskKindIndex,
  paddingScale,
  SceneBuilder,
  selectCameraClip,
  writeClipPlacement,
  writeMaskResolution,
  writeSceneLayerPlacement,
} from './layout';
import type { ClipPlacement } from './types';

function makeClip(overrides: Partial<Clip> = {}): Clip {
  return {
    id: 'clip',
    name: 'Clip',
    kind: 'screen',
    start: 0,
    duration: 4,
    sourceIn: 0,
    mediaId: 'asset',
    transform: {
      x: 0,
      y: 0,
      width: 1920,
      height: 1080,
      scale: 1,
      rotation: 0,
      opacity: 1,
      radius: 0,
    },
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

function videoTrack(clips: Clip[], overrides: Partial<Track> = {}): Track {
  return {
    id: 'track-video',
    kind: 'video',
    name: 'Video',
    muted: false,
    locked: false,
    clips,
    ...overrides,
  };
}

function makeProject(
  tracks: Track[],
  background: Partial<Background> = {},
  canvas = { width: 1920, height: 1080, fps: 60 },
): Project {
  return {
    version: 1,
    id: 'project',
    name: 'Project',
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    canvas,
    background: {
      type: 'color',
      from: '#000000',
      to: '#111111',
      angle: 0,
      blur: 0,
      ...background,
    },
    tracks,
    captions: [],
  };
}

function zoom(overrides: Partial<ZoomSegment> = {}): ZoomSegment {
  return {
    id: 'zoom',
    start: 2,
    end: 4,
    scale: 2,
    focus: { mode: 'fixed', x: 0.5, y: 0.5 },
    ...overrides,
  };
}

describe('fitCoverUV', () => {
  it('crops the long axis of a 16:9 texture in a square box', () => {
    const uv = fitCoverUV(1600, 900, 900, 900);
    expect(uv.height).toBeCloseTo(1, 6);
    expect(uv.width).toBeCloseTo(9 / 16, 6);
    expect(uv.x).toBeCloseTo((1 - 9 / 16) / 2, 6);
  });

  it('combines cover with a normalized crop', () => {
    const uv = fitCoverUV(1600, 900, 900, 900, { x: 0, y: 0, width: 0.5, height: 1 });
    expect(uv.width).toBeCloseTo((9 / 16) * 0.5, 6);
    expect(uv.x).toBeCloseTo(((1 - 9 / 16) / 2) * 0.5, 6);
  });

  it('falls back to the full texture for invalid sizes', () => {
    expect(fitCoverUV(0, 0, 100, 100)).toEqual({ x: 0, y: 0, width: 1, height: 1 });
  });
});

describe('composition padding', () => {
  it('follows the 50 → 80% convention', () => {
    expect(paddingScale(undefined)).toBe(1);
    expect(paddingScale(50)).toBeCloseTo(0.8, 6);
    expect(paddingScale(100)).toBeCloseTo(0.6, 6);
  });
});

describe('crossfades', () => {
  const previous = makeClip({ id: 'previous', duration: 2, videoFadeOut: 1 });
  const next = makeClip({ id: 'next', start: 2, duration: 2, videoFadeIn: 1 });
  const track = videoTrack([previous, next]);

  it('only crossfades touching clips with matching fades', () => {
    expect(crossfadeDuration(previous, next)).toBe(1);
    expect(crossfadeDuration(previous, makeClip({ start: 3 }))).toBe(0);
  });

  it('blends alpha symmetrically around the cut', () => {
    expect(clipAlphaAt(track, previous, 1.5)).toBeCloseTo(1, 5);
    expect(clipAlphaAt(track, next, 1.5)).toBeCloseTo(0, 5);
    expect(clipAlphaAt(track, previous, 2)).toBeCloseTo(0.5, 5);
    expect(clipAlphaAt(track, next, 2)).toBeCloseTo(0.5, 5);
    expect(clipAlphaAt(track, previous, 2.5)).toBe(0);
    expect(clipAlphaAt(track, next, 2.5)).toBeCloseTo(1, 5);
  });

  it('extends both clips outside their nominal range during the blend', () => {
    expect(clipAlphaAt(track, next, 1.75)).toBeGreaterThan(0);
    expect(clipAlphaAt(track, previous, 2.25)).toBeGreaterThan(0);
  });

  it('uses black fades only when no crossfade is present', () => {
    const fader = makeClip({ videoFadeIn: 1, videoFadeOut: 1, duration: 4 });
    const single = videoTrack([fader]);
    expect(clipBlackoutAt(single, fader, 0.5)).toBeCloseTo(0.5, 5);
    expect(clipBlackoutAt(single, fader, 3.5)).toBeCloseTo(0.5, 5);
    expect(clipBlackoutAt(track, previous, 1.9)).toBe(0);
  });

  it('uses the declared overlap for explicit crossfades', () => {
    const left = makeClip({ id: 'left', duration: 4 });
    const right = makeClip({ id: 'right', start: 3, duration: 4, crossfade: 1 });
    const explicit = videoTrack([left, right]);
    expect(crossfadeDuration(left, right)).toBe(1);
    expect(clipAlphaAt(explicit, left, 3.5)).toBeCloseTo(0.5, 5);
    expect(clipAlphaAt(explicit, right, 3.5)).toBeCloseTo(0.5, 5);
  });
});

describe('mask and device frame helpers', () => {
  it('maps shapes and frames to shader ids', () => {
    expect(maskKindIndex('rounded')).toBe(0);
    expect(maskKindIndex('circle')).toBe(1);
    expect(maskKindIndex('square')).toBe(2);
    expect(maskKindIndex('rectangle')).toBe(3);
    expect(maskKindIndex('full')).toBe(4);
    expect(deviceFrameIndex('macos')).toBe(1);
    expect(deviceFrameIndex('phone')).toBe(4);
    expect(deviceFrameIndex(undefined)).toBe(0);
  });

  it('scales bezel thickness with the layer', () => {
    expect(framePadFor(undefined, 1600, 900)).toBe(0);
    expect(framePadFor('macos', 1600, 900)).toBeGreaterThan(0);
    expect(framePadFor('phone', 1600, 900)).toBeGreaterThan(framePadFor('macos', 1600, 900));
  });

  it('morphs between mask shapes over the keyframe duration', () => {
    const style: MaskStyle = {
      shape: 'rounded',
      keyframes: [{ time: 1, shape: 'circle', duration: 0.5, easing: 'linear' }],
    };
    const out = { shape: 'rounded' as const, previous: 'rounded' as const, morph: 0 };
    expect(writeMaskResolution(out, style, 0.5)).toMatchObject({
      shape: 'rounded',
      previous: 'rounded',
      morph: 0,
    });
    expect(writeMaskResolution(out, style, 1.25)).toMatchObject({
      shape: 'circle',
      previous: 'rounded',
      morph: 0.5,
    });
    expect(writeMaskResolution(out, style, 2)).toMatchObject({
      shape: 'circle',
      previous: 'circle',
    });
  });
});

describe('camera selection', () => {
  it('picks the top-most active clip carrying keyframes', () => {
    const keyed = makeClip({
      id: 'keyed',
      keyframes: { scale: [{ time: 0, value: 1 }] },
    });
    const project = makeProject([videoTrack([keyed])]);
    expect(selectCameraClip(project, 1)?.id).toBe('keyed');
    expect(selectCameraClip(project, 10)).toBeNull();
  });
});

describe('buildScene', () => {
  it('keeps the demo project visible', () => {
    const scene = buildScene(createDemoProject(), 1);
    expect(scene.layerCount).toBe(2);
    expect(scene.layers[0]?.id).toBe('clip-screen');
    expect(scene.layers[1]?.id).toBe('clip-webcam');
  });

  it('maps timeline time into source time and keeps draw order bottom-up', () => {
    const screen = makeClip({ id: 'screen', start: 0 });
    const webcam = makeClip({ id: 'webcam', kind: 'webcam', start: 0 });
    const project = makeProject([
      videoTrack([webcam], { id: 'top' }),
      videoTrack([screen], { id: 'bottom' }),
    ]);
    const scene = buildScene(project, 1);
    expect(scene.layerCount).toBe(2);
    expect(scene.layers[0]?.id).toBe('screen');
    expect(scene.layers[1]?.id).toBe('webcam');
    expect(scene.layers[0]?.sourceTime).toBeCloseTo(1, 5);
  });

  it('enables the matte only for webcam clips that ask for it', () => {
    const webcam = makeClip({
      id: 'webcam',
      kind: 'webcam',
      effects: { cursor: false, motionBlur: 0, matte: true, matteSoftness: 0.62 },
    });
    const screen = makeClip({
      id: 'screen',
      effects: { cursor: false, motionBlur: 0, matte: true },
    });
    const project = makeProject([videoTrack([webcam, screen])]);
    const scene = buildScene(project, 1);
    expect(findSceneLayer(scene, 'webcam')).toMatchObject({ matte: true, matteSoftness: 0.62 });
    expect(findSceneLayer(scene, 'screen')?.matte).toBe(false);
  });

  it('applies composition padding around the canvas centre', () => {
    const clip = makeClip();
    const project = makeProject([videoTrack([clip])], { padding: 50 });
    const layer = buildScene(project, 1).layers[0];
    expect(layer?.width).toBeCloseTo(1536, 4);
    expect(layer?.height).toBeCloseTo(864, 4);
    expect(layer?.x).toBeCloseTo(192, 4);
    expect(layer?.y).toBeCloseTo(108, 4);
  });

  it('zooms the composition from clip keyframes', () => {
    const clip = makeClip({
      transform: {
        x: 160,
        y: 90,
        width: 1600,
        height: 900,
        scale: 1,
        rotation: 0,
        opacity: 1,
        radius: 24,
      },
      keyframes: {
        scale: [
          { time: 0, value: 1 },
          { time: 1, value: 2 },
        ],
        x: [{ time: 0, value: 960 }],
        y: [{ time: 0, value: 540 }],
      },
    });
    const project = makeProject([videoTrack([clip])]);
    const layer = buildScene(project, 1).layers[0];
    // 1600×900 around (960, 540) at 2× → 3200×1800, top-left (-640, -360).
    expect(layer?.width).toBeCloseTo(3200, 4);
    expect(layer?.height).toBeCloseTo(1800, 4);
    expect(layer?.x).toBeCloseTo(-640, 4);
    expect(layer?.y).toBeCloseTo(-360, 4);
    expect(layer?.radius).toBeCloseTo(48, 4);
  });

  it('carries opacity, crop and shadow into the scene', () => {
    const clip = makeClip({
      transform: {
        x: 0,
        y: 0,
        width: 1920,
        height: 1080,
        scale: 1,
        rotation: 45,
        opacity: 0.5,
        radius: 40,
      },
      crop: { x: 0.25, y: 0.1, width: 0.5, height: 0.8 },
      shadow: { opacity: 0.2, blur: 30, offsetY: 12 },
    });
    const layer = buildScene(makeProject([videoTrack([clip])]), 1).layers[0];
    expect(layer?.opacity).toBeCloseTo(0.5, 5);
    expect(layer?.rotation).toBeCloseTo(Math.PI / 4, 5);
    expect(layer?.cropX).toBeCloseTo(0.25, 5);
    expect(layer?.cropWidth).toBeCloseTo(0.5, 5);
    expect(layer?.shadowOpacity).toBeCloseTo(0.2, 5);
    expect(layer?.shadowBlur).toBeCloseTo(30, 5);
    expect(layer?.shadowOffsetY).toBeCloseTo(12, 5);
  });

  it('skips muted tracks and audio clips', () => {
    const project = makeProject([
      videoTrack([makeClip({ id: 'screen' })], { muted: true }),
      { id: 'audio', kind: 'audio', name: 'Audio', muted: false, locked: false, clips: [] },
    ]);
    expect(buildScene(project, 1).layerCount).toBe(0);
  });

  it('resolves animated background presets and video loops', () => {
    const project = makeProject([videoTrack([makeClip()])], {
      type: 'video',
      preset: 'aurora',
      assetId: 'wallpaper',
      duration: 4,
      blur: 40,
      gradient: 'radial',
      angle: 90,
    });
    const context = buildScene(project, 9);
    expect(context.background.assetId).toBe('wallpaper');
    expect(context.background.preset).toBe(0);
    expect(context.background.radial).toBe(true);
    expect(context.background.sourceTime).toBeCloseTo(1, 5);
    expect(context.background.angle).toBeCloseTo(Math.PI / 2, 5);
    expect(context.background.blur).toBe(40);
  });

  it('drives the camera and spotlight from canonical zoom segments', () => {
    const base = makeProject([videoTrack([makeClip()])]);
    const project: Project = {
      ...base,
      zooms: [
        zoom({
          spotlight: { enabled: true, dim: 0.6, radius: 0.5, feather: 0.1 },
        }),
      ],
    };
    const scene = buildScene(project, 3);
    expect(scene.camera.scale).toBeCloseTo(2, 5);
    expect(scene.layers[0]?.width).toBeCloseTo(3840, 4);
    expect(scene.spotlight.enabled).toBe(true);
    expect(scene.spotlight.dim).toBeCloseTo(0.6, 5);
    expect(scene.spotlight.centerX).toBeCloseTo(960, 5);
    expect(scene.spotlight.radius).toBeCloseTo(0.5 * 1080, 4);
    expect(scene.spotlight.feather).toBeCloseTo(0.1 * 0.5 * 1080, 4);
  });

  it('ramps the spotlight with the zoom envelope', () => {
    const base = makeProject([videoTrack([makeClip()])]);
    const project: Project = {
      ...base,
      zooms: [
        zoom({
          end: 6,
          spotlight: { enabled: true, dim: 0.8, radius: 0.4, feather: 0.2 },
        }),
      ],
    };
    expect(buildScene(project, 2).camera.scale).toBeCloseTo(1, 5);
    expect(buildScene(project, 2).spotlight.dim).toBeCloseTo(0, 5);
    expect(buildScene(project, 3).spotlight.dim).toBeGreaterThan(0.4);
  });

  it('ignores zoom segments while inactive', () => {
    const base = makeProject([videoTrack([makeClip()])]);
    const project: Project = { ...base, zooms: [zoom()] };
    const scene = buildScene(project, 1);
    expect(scene.camera.scale).toBe(1);
    expect(scene.spotlight.enabled).toBe(false);
  });

  it('carries webcam mask and device frame settings into the layer', () => {
    const clip = makeClip({
      kind: 'webcam',
      mask: {
        shape: 'circle',
        feather: 2,
        borderWidth: 4,
        borderColor: '#ff0000',
      },
      frame: { type: 'macos' },
    });
    const layer = buildScene(makeProject([videoTrack([clip])]), 1).layers[0];
    expect(layer?.maskKind).toBe(1);
    expect(layer?.maskNextKind).toBe(1);
    expect(layer?.maskMorph).toBe(0);
    expect(layer?.maskFeather).toBeCloseTo(2, 5);
    expect(layer?.borderWidth).toBeCloseTo(4, 5);
    expect(layer?.borderColor).toBe('#ff0000');
    expect(layer?.frame).toBe(1);
    expect(layer?.framePad).toBeGreaterThan(0);
  });
});

describe('selection transform model', () => {
  it('exposes the rendered rect for a selected clip', () => {
    const clip = makeClip({ id: 'selected' });
    const project = makeProject([videoTrack([clip])]);
    const builder = new SceneBuilder();
    const out: ClipPlacement = {
      x: 0,
      y: 0,
      width: 0,
      height: 0,
      rotation: 0,
      radius: 0,
      opacity: 1,
    };
    expect(writeClipPlacement(out, project, 'selected', 1, undefined, builder)).toBe(true);
    expect(out.width).toBeCloseTo(1920, 5);
    expect(out.x).toBeCloseTo(0, 5);
    expect(out.opacity).toBeCloseTo(1, 5);
  });

  it('matches the rendered layer under camera zoom', () => {
    const clip = makeClip({
      id: 'selected',
      transform: {
        x: 160,
        y: 90,
        width: 1600,
        height: 900,
        scale: 1,
        rotation: 0,
        opacity: 1,
        radius: 18,
      },
    });
    const project: Project = {
      ...makeProject([videoTrack([clip])]),
      zooms: [zoom()],
    };
    const scene = buildScene(project, 3);
    const layer = findSceneLayer(scene, 'selected');
    expect(layer).not.toBeNull();
    if (!layer) return;
    const out: ClipPlacement = {
      x: 0,
      y: 0,
      width: 0,
      height: 0,
      rotation: 0,
      radius: 0,
      opacity: 1,
    };
    writeSceneLayerPlacement(out, layer);
    expect(out.x).toBeCloseTo(layer.x, 5);
    expect(out.width).toBeCloseTo(layer.width, 5);
    expect(out.radius).toBeCloseTo(layer.radius, 5);
  });

  it('reports hidden clips as not placeable', () => {
    const clip = makeClip({ id: 'hidden' });
    const project = makeProject([videoTrack([clip])]);
    const out: ClipPlacement = {
      x: 0,
      y: 0,
      width: 0,
      height: 0,
      rotation: 0,
      radius: 0,
      opacity: 1,
    };
    expect(writeClipPlacement(out, project, 'hidden', 10)).toBe(false);
  });
});

describe('cursor overlay flag', () => {
  it('enables the cursor for a visible clip that asks for it', () => {
    const clip = makeClip({ id: 'screen', effects: { cursor: true, motionBlur: 0 } });
    const scene = buildScene(makeProject([videoTrack([clip])]), 1);
    expect(scene.cursorEnabled).toBe(true);
    expect(findSceneLayer(scene, 'screen')?.cursorStyle).toBe('precise');
    expect(findSceneLayer(scene, 'screen')?.cursorSize).toBe(1);
  });

  it('carries the clip style and size into the scene layer', () => {
    const clip = makeClip({
      id: 'screen',
      effects: { cursor: true, motionBlur: 0, cursorStyle: 'outline', cursorSize: 1.4 },
    });
    const scene = buildScene(makeProject([videoTrack([clip])]), 1);
    expect(findSceneLayer(scene, 'screen')?.cursorStyle).toBe('outline');
    expect(findSceneLayer(scene, 'screen')?.cursorSize).toBeCloseTo(1.4, 5);
  });

  it('stays off when the clip is disabled or no longer visible', () => {
    const clip = makeClip({ id: 'screen', effects: { cursor: false, motionBlur: 0 } });
    const project = makeProject([videoTrack([clip])]);
    expect(buildScene(project, 1).cursorEnabled).toBe(false);
    expect(buildScene(makeProject([videoTrack([makeClip({ id: 'off' })])]), 10).cursorEnabled).toBe(
      false,
    );
  });
});
