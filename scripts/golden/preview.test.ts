import { describe, test } from 'vitest';
import {
  activeZoom,
  boundsOf,
  bubblePreset,
  cameraPointToProject,
  cameraRect,
  clampBoundsToCanvas,
  clampTransformToCanvas,
  clampZoomFocus,
  clipCenter,
  clipCorners,
  contentRect,
  effectiveRect,
  hitTestClips,
  marqueeSelection,
  placeBubble,
  pointerAngle,
  pointInClip,
  polygonsIntersect,
  previewCamera,
  projectPointToCamera,
  rectCorners,
  rectFromPoints,
  resizeBubble,
  resizeTransform,
  resizeTransformSnapped,
  rotateTransform,
  sanitizeTransform,
  setZoomFocus,
  setZoomScale,
  snapBounds,
  translateTransform,
  unionBounds,
  visibleClips,
  zoomedArea,
  zoomScaleFromWheel,
} from '@/editor/preview/gestures';
import {
  fitProject,
  fitViewport,
  largestRect,
  viewportToWorld,
  worldToViewport,
  writeFitViewport,
} from '@/editor/preview/viewport';
import type { Transform } from '@/state/schema';
import { createDemoProject } from '@/state/schema';
import { golden } from './harness';

const transform: Transform = {
  x: 100,
  y: 50,
  width: 400,
  height: 300,
  scale: 1,
  rotation: 0,
  opacity: 1,
  radius: 0,
};
const canvas = { width: 1920, height: 1080 };
const zoom = {
  id: 'zoom-1',
  start: 2,
  end: 4,
  scale: 2,
  focus: { mode: 'fixed' as const, x: 0.5, y: 0.5 },
};

describe('editor/preview/gestures golden', () => {
  test('transforms and snapping', () => {
    const second: Transform = { ...transform, x: 700, y: 400, rotation: 30 };
    const union = unionBounds([transform, second]);
    golden('preview-gestures', [
      {
        name: 'geometry',
        input: { transform, second },
        output: {
          clipCenter: clipCenter(transform),
          effectiveRect: effectiveRect(transform),
          boundsOf: boundsOf(transform),
          union,
          corners: clipCorners(transform),
          rectCorners: rectCorners({ x: 0, y: 0, width: 10, height: 20 }),
          rectFromPoints: rectFromPoints({ x: 4, y: 8 }, { x: 1, y: 2 }),
          pointInClip: [
            pointInClip(transform, { x: 120, y: 60 }),
            pointInClip(transform, { x: 10, y: 10 }),
          ],
        },
      },
      {
        name: 'hitTest',
        input: { time: 1, point: { x: 120, y: 70 } },
        output: {
          hit: hitTestClips(
            [
              { id: 'a', transform },
              { id: 'b', transform: { ...transform, x: 110 } },
            ],
            { x: 120, y: 70 },
          ),
          visible: visibleClips(createDemoProject(), 1).map((clip) => clip.id),
        },
      },
      {
        name: 'sanitize',
        input: {
          transform: {
            x: Number.NaN,
            y: Number.POSITIVE_INFINITY,
            width: -4,
            height: 0,
            scale: -1,
            rotation: 730,
            opacity: 4,
            radius: -2,
          },
        },
        output: sanitizeTransform({
          x: Number.NaN,
          y: Number.POSITIVE_INFINITY,
          width: -4,
          height: 0,
          scale: -1,
          rotation: 730,
          opacity: 4,
          radius: -2,
        }),
      },
      {
        name: 'translateClamp',
        input: { transform, dx: 200, dy: -40, canvas },
        output: {
          translated: translateTransform(transform, 200, -40),
          nonFinite: translateTransform(transform, Number.NaN, Number.POSITIVE_INFINITY),
          clamped: clampTransformToCanvas(transform, canvas),
          clampedFar: clampTransformToCanvas({ ...transform, x: 5000, y: 5000 }, canvas),
          clampBounds: clampBoundsToCanvas({ x: -500, y: -500, width: 100, height: 100 }, canvas),
        },
      },
      {
        name: 'resize',
        input: { transform, handle: 'se', delta: { x: 80, y: 60 } },
        output: {
          se: resizeTransform(transform, 'se', { x: 80, y: 60 }),
          nw: resizeTransform(transform, 'nw', { x: 20, y: 10 }),
          eAspect: resizeTransform(transform, 'e', { x: 80, y: 0 }, { keepAspect: true }),
          seCentre: resizeTransform(transform, 'se', { x: 80, y: 60 }, { fromCenter: true }),
          snapped: resizeTransformSnapped(
            transform,
            'se',
            { x: 78, y: 60 },
            {
              snap: { canvas, threshold: 8 },
            },
          ),
        },
      },
      {
        name: 'rotate',
        input: { transform, start: { x: 500, y: 200 }, current: { x: 300, y: -100 } },
        output: {
          pointerAngle: pointerAngle({ x: 0, y: 0 }, { x: 0, y: 10 }),
          rotate: rotateTransform(transform, { x: 500, y: 200 }, { x: 300, y: -100 }),
          snap: rotateTransform(transform, { x: 500, y: 200 }, { x: 300, y: -100 }, { snap: true }),
        },
      },
      {
        name: 'snap',
        input: { canvas, threshold: 8 },
        output: {
          contentRect: contentRect(canvas, 50),
          snapBounds: snapBounds(
            { x: 4, y: 6, width: 200, height: 100 },
            {
              canvas,
              threshold: 8,
              targets: [{ x: 500, y: 400, width: 200, height: 100 }],
              safeArea: contentRect(canvas, 50),
            },
          ),
        },
      },
      {
        name: 'marquee',
        input: { transform, second, marquee: { x: 50, y: 0, width: 500, height: 200 } },
        output: {
          intersects: polygonsIntersect(
            clipCorners(transform),
            rectCorners({ x: 0, y: 0, width: 200, height: 200 }),
          ),
          selection: marqueeSelection(
            [
              { id: 'a', transform },
              { id: 'b', transform: second },
            ],
            { x: 50, y: 0, width: 500, height: 200 },
          ),
          empty: marqueeSelection([{ id: 'a', transform }], { x: 0, y: 0, width: 0, height: 0 }),
        },
      },
      {
        name: 'camera',
        input: { time: 3, canvas },
        output: {
          previewCamera: previewCamera(createDemoProject(), 3),
          projectPoint: projectPointToCamera(
            { x: 100, y: 50 },
            { scale: 2, centerX: 960, centerY: 540 },
            canvas,
          ),
          cameraPoint: cameraPointToProject(
            { x: 100, y: 50 },
            { scale: 2, centerX: 960, centerY: 540 },
            canvas,
          ),
          cameraRect: cameraRect(
            { x: 100, y: 50, width: 200, height: 100 },
            { scale: 2, centerX: 960, centerY: 540 },
            canvas,
          ),
        },
      },
      {
        name: 'zooms',
        input: { zoom, time: 3 },
        output: {
          active: activeZoom([zoom], 3),
          inactive: activeZoom([zoom], 1) ?? null,
          area: zoomedArea(zoom, canvas),
          focus: clampZoomFocus({ x: 0, y: 1 }, 2, canvas),
          setFocus: setZoomFocus(zoom, { x: 0.1, y: 0.9 }, canvas),
          setScale: setZoomScale(zoom, 4, canvas),
          wheel: [
            zoomScaleFromWheel(2, -100),
            zoomScaleFromWheel(2, 100),
            zoomScaleFromWheel(4, -1000),
          ],
        },
      },
      {
        name: 'bubble',
        input: { transform, factor: 0.8 },
        output: {
          preset: bubblePreset(canvas, { width: 360, height: 360 }, 'ne'),
          place: placeBubble(transform, canvas, 'sw'),
          resize: resizeBubble(transform, 0.8),
        },
      },
    ]);
  });
});

describe('editor/preview/viewport golden', () => {
  test('fitting', () => {
    const out = { offsetX: 0, offsetY: 0, scale: 1 };
    writeFitViewport(out, 1920, 1080, 800, 600, 24, {
      x: -100,
      y: -100,
      width: 2120,
      height: 1280,
    });
    golden('preview-viewport', [
      {
        name: 'fitProject',
        input: [
          [1920, 1080, 1000, 700, 0],
          [1920, 1080, 10, 10, 32],
        ],
        output: [fitProject(1920, 1080, 1000, 700, 0), fitProject(1920, 1080, 10, 10, 32)],
      },
      {
        name: 'fitViewport',
        input: [
          { canvas: { width: 1920, height: 1080 }, box: { width: 1000, height: 700 }, padding: 0 },
          {
            canvas: { width: 1920, height: 1080 },
            box: { width: 1000, height: 700 },
            padding: 12,
            content: { x: 200, y: 100, width: 800, height: 600 },
          },
          {
            canvas: { width: Number.NaN, height: 0 },
            box: { width: 0, height: 0 },
            padding: Number.NaN,
          },
        ],
        output: [
          fitViewport({
            canvas: { width: 1920, height: 1080 },
            box: { width: 1000, height: 700 },
            padding: 0,
          }),
          fitViewport({
            canvas: { width: 1920, height: 1080 },
            box: { width: 1000, height: 700 },
            padding: 12,
            content: { x: 200, y: 100, width: 800, height: 600 },
          }),
          fitViewport({
            canvas: { width: Number.NaN, height: 0 },
            box: { width: 0, height: 0 },
            padding: Number.NaN,
          }),
        ],
      },
      {
        name: 'contentFit',
        input: { content: { x: -480, y: 0, width: 2880, height: 1080 } },
        output: fitViewport({
          canvas: { width: 1920, height: 1080 },
          box: { width: 1000, height: 700 },
          padding: 0,
          content: { x: -480, y: 0, width: 2880, height: 1080 },
        }),
      },
      { name: 'writeFitViewport', input: { box: [800, 600], padding: 24 }, output: out },
      {
        name: 'largestRect',
        input: [
          [
            { x: 0, y: 0, width: 100, height: 100 },
            { x: 10, y: 10, width: 400, height: 200 },
            { x: 20, y: 20, width: 300, height: 250 },
          ],
          [],
          [
            { x: Number.NaN, y: 0, width: 1000, height: 1000 },
            { x: 0, y: 0, width: 5, height: 5 },
          ],
        ],
        output: [
          largestRect([
            { x: 0, y: 0, width: 100, height: 100 },
            { x: 10, y: 10, width: 400, height: 200 },
            { x: 20, y: 20, width: 300, height: 250 },
          ]),
          largestRect([]),
          largestRect([
            { x: Number.NaN, y: 0, width: 1000, height: 1000 },
            { x: 0, y: 0, width: 5, height: 5 },
          ]),
        ],
      },
      {
        name: 'mapping',
        input: { viewport: { offsetX: 10, offsetY: 20, scale: 0.5 }, point: [100, 200] },
        output: {
          worldToViewport: worldToViewport({ offsetX: 10, offsetY: 20, scale: 0.5 }, 100, 200),
          viewportToWorld: viewportToWorld({ offsetX: 10, offsetY: 20, scale: 0.5 }, 60, 120),
        },
      },
    ]);
  });
});
