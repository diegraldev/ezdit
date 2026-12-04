import { describe, expect, it } from 'vitest';
import { createDemoProject, type Transform } from '@/state/schema';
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
  contentRect,
  effectiveRect,
  hitTestClips,
  MIN_SIZE,
  marqueeSelection,
  placeBubble,
  pointInClip,
  polygonsIntersect,
  previewCamera,
  projectPointToCamera,
  readZooms,
  rectFromPoints,
  replaceZoom,
  resizeBubble,
  resizeTransform,
  resizeTransformSnapped,
  rotateTransform,
  sanitizeTransform,
  setZoomFocus,
  setZoomScale,
  snapBounds,
  snapBubbleCorner,
  translateTransform,
  unionBounds,
  visibleClips,
  type ZoomSegment,
  zoomedArea,
  zoomScaleFromWheel,
} from './gestures';

function make(patch: Partial<Transform> = {}): Transform {
  return {
    x: 100,
    y: 100,
    width: 400,
    height: 200,
    scale: 1,
    rotation: 0,
    opacity: 1,
    radius: 0,
    ...patch,
  };
}

const CANVAS = { width: 1920, height: 1080 };

describe('effectiveRect', () => {
  it('grows around the centre when scale changes', () => {
    const rect = effectiveRect(make({ scale: 2 }));
    expect(rect).toEqual({ x: -100, y: 0, width: 800, height: 400 });
  });

  it('computes the rotated axis-aligned bounds', () => {
    const bounds = boundsOf(make({ rotation: 90 }));
    expect(bounds.x).toBeCloseTo(200);
    expect(bounds.y).toBeCloseTo(0);
    expect(bounds.width).toBeCloseTo(200);
    expect(bounds.height).toBeCloseTo(400);
  });

  it('unions several transforms', () => {
    expect(unionBounds([make(), make({ x: 600, y: 400, width: 100, height: 100 })])).toEqual({
      x: 100,
      y: 100,
      width: 600,
      height: 400,
    });
    expect(unionBounds([])).toBeNull();
  });
});

describe('hit testing', () => {
  it('rejects points outside the clip box', () => {
    expect(pointInClip(make(), { x: 50, y: 150 })).toBe(false);
    expect(pointInClip(make(), { x: 150, y: 150 })).toBe(true);
  });

  it('is rotation aware', () => {
    const rotated = make({ rotation: 90 });
    expect(pointInClip(rotated, { x: 300, y: 50 })).toBe(true);
    expect(pointInClip(rotated, { x: 150, y: 200 })).toBe(false);
  });

  it('picks the top-most overlapping clip', () => {
    const top = { id: 'top', transform: make() };
    const bottom = { id: 'bottom', transform: make({ x: 50 }) };
    expect(hitTestClips([top, bottom], { x: 200, y: 150 })?.id).toBe('top');
    expect(hitTestClips([bottom, top], { x: 200, y: 150 })?.id).toBe('bottom');
    expect(hitTestClips([top], { x: 900, y: 900 })).toBeUndefined();
  });
});

describe('resizeTransform', () => {
  it('anchors the opposite corner', () => {
    const next = resizeTransform(make(), 'se', { x: 40, y: 20 });
    expect(next.x).toBeCloseTo(100);
    expect(next.y).toBeCloseTo(100);
    expect(next.width).toBeCloseTo(440);
    expect(next.height).toBeCloseTo(220);

    const northWest = resizeTransform(make(), 'nw', { x: 40, y: 20 });
    expect(northWest.x).toBeCloseTo(140);
    expect(northWest.y).toBeCloseTo(120);
    expect(northWest.width).toBeCloseTo(360);
    expect(northWest.height).toBeCloseTo(180);
  });

  it('locks the aspect ratio with Shift', () => {
    const next = resizeTransform(make(), 'se', { x: 80, y: 0 }, { keepAspect: true });
    expect(next.width).toBeCloseTo(480);
    expect(next.height).toBeCloseTo(240);
    expect(next.x).toBeCloseTo(100);
    expect(next.y).toBeCloseTo(100);
  });

  it('resizes from the centre with Alt', () => {
    const next = resizeTransform(make(), 'e', { x: 60, y: 0 }, { fromCenter: true });
    expect(next.width).toBeCloseTo(520);
    expect(next.height).toBeCloseTo(200);
    expect(next.x).toBeCloseTo(40);
    expect(next.y).toBeCloseTo(100);
  });

  it('resizes along the local axes of a rotated clip', () => {
    const next = resizeTransform(make({ rotation: 90 }), 'e', { x: 0, y: 40 });
    expect(next.width).toBeCloseTo(440);
    expect(next.height).toBeCloseTo(200);
    expect(next.rotation).toBe(90);
    const center = clipCenter(next);
    expect(center.x).toBeCloseTo(300);
    expect(center.y).toBeCloseTo(220);
  });

  it('never shrinks below the minimum size', () => {
    const next = resizeTransform(make(), 'se', { x: -1000, y: -1000 });
    expect(next.width).toBeCloseTo(MIN_SIZE);
    expect(next.height).toBeCloseTo(MIN_SIZE);
  });

  it('ignores movement perpendicular to an edge handle', () => {
    const next = resizeTransform(make(), 'e', { x: 30, y: 40 });
    expect(next.width).toBeCloseTo(430);
    expect(next.height).toBeCloseTo(200);
  });
});

describe('rotateTransform', () => {
  it('follows the pointer around the centre', () => {
    const next = rotateTransform(make(), { x: 300, y: 0 }, { x: 500, y: 200 });
    expect(next.rotation).toBeCloseTo(90);
  });

  it('snaps to 15° steps with Shift', () => {
    const angle = (7 * Math.PI) / 180;
    const pointer = { x: 300 + 200 * Math.cos(angle), y: 200 + 200 * Math.sin(angle) };
    const next = rotateTransform(make(), { x: 300, y: 0 }, pointer, { snap: true });
    expect(next.rotation).toBe(90);
  });

  it('normalises rotations into (-180, 180]', () => {
    const next = rotateTransform(make({ rotation: 170 }), { x: 300, y: 0 }, { x: 500, y: 200 });
    expect(next.rotation).toBeCloseTo(-100);
  });
});

describe('snapping', () => {
  it('snaps the left edge to the canvas', () => {
    const result = snapBounds(
      { x: 3, y: 500, width: 400, height: 200 },
      { canvas: CANVAS, threshold: 5 },
    );
    expect(result.dx).toBeCloseTo(-3);
    expect(result.dy).toBe(0);
    expect(result.guides).toEqual([{ axis: 'x', position: 0 }]);
  });

  it('snaps the centre to the canvas centre', () => {
    const result = snapBounds(
      { x: 755, y: 500, width: 400, height: 200 },
      { canvas: CANVAS, threshold: 6 },
    );
    expect(result.dx).toBeCloseTo(5);
    expect(result.guides[0]).toEqual({ axis: 'x', position: 960 });
  });

  it('snaps to other clips edges and centres', () => {
    const result = snapBounds(
      { x: 998, y: 500, width: 400, height: 200 },
      { canvas: CANVAS, targets: [{ x: 1400, y: 0, width: 200, height: 200 }], threshold: 4 },
    );
    expect(result.dx).toBeCloseTo(2);
    expect(result.guides).toEqual([{ axis: 'x', position: 1400 }]);
  });

  it('produces no guides when nothing is close', () => {
    const result = snapBounds(
      { x: 300, y: 300, width: 100, height: 100 },
      { canvas: CANVAS, threshold: 4 },
    );
    expect(result).toEqual({ dx: 0, dy: 0, guides: [] });
  });

  it('derives the padded safe area with the compositor convention', () => {
    expect(contentRect(CANVAS, 0)).toEqual({ x: 0, y: 0, width: 1920, height: 1080 });
    expect(contentRect(CANVAS, 50)).toEqual({ x: 192, y: 108, width: 1536, height: 864 });
    expect(contentRect(CANVAS, 400)).toEqual({ x: 384, y: 216, width: 1152, height: 648 });
    expect(contentRect({ width: 0, height: 0 }, 50)).toEqual({
      x: 0,
      y: 0,
      width: 1,
      height: 1,
    });
  });

  it('magnetises to the padded composition edge', () => {
    const safeArea = contentRect(CANVAS, 50);
    const result = snapBounds(
      { x: 195, y: 500, width: 400, height: 200 },
      { canvas: CANVAS, safeArea, threshold: 4 },
    );
    expect(result.dx).toBeCloseTo(-3);
    expect(result.guides).toEqual([{ axis: 'x', position: 192 }]);
  });
});

describe('marquee selection', () => {
  it('selects only overlapping clips', () => {
    const clips = [
      { id: 'inside', transform: make({ x: 100, y: 100 }) },
      { id: 'outside', transform: make({ x: 800, y: 600, width: 200, height: 100 }) },
      {
        id: 'rotated',
        transform: make({ x: 400, y: 400, width: 200, height: 100, rotation: 45 }),
      },
    ];
    const hits = marqueeSelection(clips, { x: 450, y: 420, width: 100, height: 100 });
    expect(hits).toContain('rotated');
    expect(hits).not.toContain('outside');
  });

  it('normalises marquee rectangles from drag points', () => {
    expect(rectFromPoints({ x: 100, y: 100 }, { x: 20, y: 40 })).toEqual({
      x: 20,
      y: 40,
      width: 80,
      height: 60,
    });
  });

  it('ignores a click-sized marquee', () => {
    expect(
      marqueeSelection([{ id: 'a', transform: make() }], { x: 0, y: 0, width: 0, height: 0 }),
    ).toEqual([]);
  });

  it('treats rotated polygons as convex footprints', () => {
    const a = [
      { x: 0, y: 0 },
      { x: 10, y: 0 },
      { x: 10, y: 10 },
      { x: 0, y: 10 },
    ];
    const b = [
      { x: 20, y: 0 },
      { x: 30, y: 0 },
      { x: 30, y: 10 },
      { x: 20, y: 10 },
    ];
    expect(polygonsIntersect(a, b)).toBe(false);
    expect(
      polygonsIntersect(
        a,
        b.map((point) => ({ x: point.x - 15, y: point.y })),
      ),
    ).toBe(true);
  });
});

describe('visibleClips', () => {
  it('returns top-most video clips active at the time', () => {
    const project = createDemoProject();
    const clips = visibleClips(project, 1);
    expect(clips.map((clip) => clip.id)).toEqual(['clip-webcam', 'clip-screen']);
    expect(visibleClips(project, 40)).toEqual([]);
  });

  it('skips locked or muted tracks', () => {
    const project = createDemoProject();
    for (const track of project.tracks) {
      if (track.id === 'track-webcam') track.locked = true;
      if (track.id === 'track-screen') track.muted = true;
    }
    expect(visibleClips(project, 1)).toEqual([]);
  });
});

describe('nudge helpers', () => {
  it('translates without touching size', () => {
    const next = translateTransform(make(), 10, -4);
    expect(next.x).toBe(110);
    expect(next.y).toBe(96);
    expect(next.width).toBe(400);
  });
});

describe('preview camera', () => {
  const camera = {
    scale: 2,
    centerX: 960,
    centerY: 540,
    velocityX: 0,
    velocityY: 0,
    velocityScale: 0,
  };

  it('maps project points into camera space and back', () => {
    expect(projectPointToCamera({ x: 960, y: 540 }, camera, CANVAS)).toEqual({
      x: 960,
      y: 540,
    });
    expect(projectPointToCamera({ x: 480, y: 270 }, camera, CANVAS)).toEqual({ x: 0, y: 0 });
    const roundTrip = cameraPointToProject(
      projectPointToCamera({ x: 123, y: 456 }, camera, CANVAS),
      camera,
      CANVAS,
    );
    expect(roundTrip.x).toBeCloseTo(123);
    expect(roundTrip.y).toBeCloseTo(456);
  });

  it('scales rectangles around the focus point', () => {
    expect(cameraRect({ x: 860, y: 440, width: 200, height: 200 }, camera, CANVAS)).toEqual({
      x: 760,
      y: 340,
      width: 400,
      height: 400,
    });
  });

  it('derives the camera from the strongest zoom segment and its ramps', () => {
    const project = createDemoProject();
    project.zooms = [
      {
        id: 'zoom-1',
        start: 2,
        end: 6,
        scale: 2,
        focus: { mode: 'fixed', x: 0.25, y: 0.75 },
      },
    ];
    const inside = previewCamera(project, 4);
    expect(inside.scale).toBeCloseTo(2);
    expect(inside.centerX).toBeCloseTo(480);
    expect(inside.centerY).toBeCloseTo(810);
    const atEdge = previewCamera(project, 2);
    expect(atEdge.scale).toBeCloseTo(1);
    expect(atEdge.centerX).toBeCloseTo(960);
    expect(atEdge.centerY).toBeCloseTo(540);
  });

  it('falls back to the top clip transform keyframes when there are no zooms', () => {
    const project = createDemoProject();
    const clip = project.tracks[0]?.clips[0];
    expect(clip).toBeDefined();
    if (!clip) return;
    clip.keyframes = {
      scale: [{ time: 0, value: 2 }],
      x: [{ time: 0, value: 960 }],
      y: [{ time: 0, value: 540 }],
    };
    const sampled = previewCamera(project, 1);
    expect(sampled.scale).toBeCloseTo(2);
    expect(sampled.centerX).toBeCloseTo(960);
    expect(sampled.centerY).toBeCloseTo(540);
  });

  it('is identity on an unzoomed project', () => {
    const sampled = previewCamera(createDemoProject(), 1);
    expect(sampled.scale).toBeCloseTo(1);
    expect(sampled.centerX).toBeCloseTo(960);
    expect(sampled.centerY).toBeCloseTo(540);
  });
});

describe('zoom focus', () => {
  const zoom: ZoomSegment = {
    id: 'zoom-1',
    start: 1,
    end: 4,
    scale: 2,
    focus: { mode: 'fixed', x: 0.5, y: 0.5 },
  };

  it('reads optional project.zooms defensively', () => {
    expect(readZooms({})).toEqual([]);
    expect(readZooms(null)).toEqual([]);
    expect(readZooms({ zooms: [{ id: 'bad' }] })).toEqual([]);
    expect(readZooms({ zooms: [{ ...zoom, focus: { mode: 'nope', x: NaN, y: 0 } }] })).toEqual([
      { ...zoom, focus: { mode: 'fixed', x: 0.5, y: 0 } },
    ]);
    expect(readZooms({ zooms: [zoom] })).toEqual([zoom]);
    expect(
      readZooms({ zooms: [{ ...zoom, scale: 99, focus: { mode: 'auto', x: -1, y: 2 } }] })[0],
    ).toMatchObject({ scale: 4, focus: { mode: 'auto', x: 0, y: 1 } });
  });

  it('keeps optional auto-edit fields when normalising', () => {
    const withExtras: ZoomSegment = {
      ...zoom,
      ease: 'spring',
      spotlight: { enabled: true, dim: 0.4, radius: 0.3, feather: 0.2 },
    };
    expect(readZooms({ zooms: [withExtras] })[0]).toEqual(withExtras);
  });

  it('finds the active segment', () => {
    expect(activeZoom([zoom], 2)?.id).toBe('zoom-1');
    expect(activeZoom([zoom], 5)).toBeUndefined();
  });

  it('frames the zoomed area around the focus point', () => {
    expect(zoomedArea(zoom, CANVAS)).toEqual({ x: 480, y: 270, width: 960, height: 540 });
  });

  it('keeps the framed area inside the canvas', () => {
    expect(clampZoomFocus({ x: 0.1, y: 0.9 }, 2, CANVAS)).toEqual({ x: 0.25, y: 0.75 });
    expect(clampZoomFocus({ x: 0.5, y: 0.5 }, 1, CANVAS)).toEqual({ x: 0.5, y: 0.5 });
    expect(clampZoomFocus({ x: NaN, y: Infinity }, 2, CANVAS)).toEqual({ x: 0.5, y: 0.5 });
  });

  it('switches to a fixed focus when the reticle is used', () => {
    const auto: ZoomSegment = { ...zoom, focus: { mode: 'auto', x: 0.5, y: 0.5 } };
    const next = setZoomFocus(auto, { x: 0.1, y: 0.9 }, CANVAS);
    expect(next.focus).toEqual({ mode: 'fixed', x: 0.25, y: 0.75 });
    expect(setZoomFocus(next, { x: 0.25, y: 0.75 }, CANVAS)).toBe(next);
  });

  it('changes scale while keeping the framing valid', () => {
    const next = setZoomScale(zoom, 99, CANVAS);
    expect(next.scale).toBe(4);
    expect(next.focus).toEqual({ mode: 'fixed', x: 0.5, y: 0.5 });
    const edge = setZoomScale({ ...zoom, focus: { mode: 'fixed', x: 0.05, y: 0.9 } }, 4, CANVAS);
    expect(edge.focus).toEqual({ mode: 'fixed', x: 0.125, y: 0.875 });
    expect(setZoomScale(zoom, 2, CANVAS)).toBe(zoom);
  });

  it('maps wheel deltas to a clamped scale', () => {
    expect(zoomScaleFromWheel(1.5, -100)).toBeCloseTo(1.74);
    expect(zoomScaleFromWheel(1.5, 100)).toBeCloseTo(1.29);
    expect(zoomScaleFromWheel(1, 1000)).toBe(1);
    expect(zoomScaleFromWheel(4, -1000)).toBe(4);
    expect(zoomScaleFromWheel(NaN, NaN)).toBe(1);
  });

  it('replaces one block as a pure document op and preserves optional fields', () => {
    const project = createDemoProject();
    const withExtras: ZoomSegment = {
      ...zoom,
      ease: 'spring',
      spotlight: { enabled: true, dim: 0.4, radius: 0.3, feather: 0.2 },
    };
    project.zooms = [withExtras, { ...zoom, id: 'zoom-2' }];

    const next = replaceZoom(project, {
      ...withExtras,
      scale: 8,
      focus: { mode: 'auto', x: 1.4, y: -1 },
    });
    expect(next).not.toBe(project);
    expect(next.zooms?.[0]).toMatchObject({
      id: 'zoom-1',
      scale: 4,
      ease: 'spring',
      spotlight: withExtras.spotlight,
      focus: { mode: 'auto', x: 1, y: 0 },
    });
    expect(next.zooms?.[1]).toEqual(project.zooms[1]);
    expect(next.zooms?.length).toBe(2);

    expect(replaceZoom(project, withExtras)).toBe(project);
    expect(replaceZoom(project, { ...withExtras, id: 'missing' })).toBe(project);
  });
});

describe('transform safety', () => {
  it('replaces NaN and zero sizes with sane values', () => {
    const safe = sanitizeTransform(
      make({
        x: Number.NaN,
        y: Number.POSITIVE_INFINITY,
        width: 0,
        height: -4,
        scale: 0,
        rotation: Number.NaN,
        opacity: 2,
        radius: -1,
      }),
    );
    expect(safe).toEqual({
      x: 0,
      y: 0,
      width: 1,
      height: 1,
      scale: 0.01,
      rotation: 0,
      opacity: 1,
      radius: 0,
    });
  });

  it('survives a non-finite gesture delta', () => {
    const resized = resizeTransform(make(), 'se', { x: Number.NaN, y: Number.NaN });
    for (const value of Object.values(resized)) expect(Number.isFinite(value)).toBe(true);
    const rotated = rotateTransform(make(), { x: 0, y: 0 }, { x: Number.NaN, y: 3 });
    expect(Number.isFinite(rotated.rotation)).toBe(true);
    const moved = translateTransform(make(), Number.NaN, 5);
    expect(moved.x).toBe(100);
    expect(moved.y).toBe(105);
  });

  it('keeps a group reachable without changing its internal offsets', () => {
    const correction = clampBoundsToCanvas({ x: 3000, y: 500, width: 400, height: 200 }, CANVAS);
    expect(correction).toEqual({ x: -1200, y: 0 });
    expect(clampBoundsToCanvas({ x: 100, y: 100, width: 400, height: 200 }, CANVAS)).toEqual({
      x: 0,
      y: 0,
    });
    expect(clampBoundsToCanvas({ x: Number.NaN, y: 0, width: 10, height: 10 }, CANVAS)).toEqual({
      x: 0,
      y: 0,
    });
  });

  it('clamps a single clip centre to the canvas plus overshoot', () => {
    const clamped = clampTransformToCanvas(make({ x: 5000, y: 500 }), CANVAS);
    expect(clampTransformToCanvas(make(), CANVAS)).toEqual(make());
    expect(clamped.x).toBe(1800);
    expect(clamped.width).toBe(400);
  });
});

describe('resize snapping', () => {
  it('snaps the moving edge to the canvas without moving the anchored edge', () => {
    const result = resizeTransformSnapped(
      make({ x: 1400, y: 100, width: 400, height: 200 }),
      'se',
      { x: 115, y: 30 },
      { snap: { canvas: CANVAS, threshold: 6 } },
    );
    expect(result.transform.x).toBe(1400);
    expect(result.transform.width).toBe(520);
    expect(result.transform.height).toBe(230);
    expect(result.guides).toEqual([{ axis: 'x', position: 1920 }]);
  });

  it('snaps to another clip edge', () => {
    const result = resizeTransformSnapped(
      make({ x: 1400, y: 100, width: 400, height: 200 }),
      'e',
      { x: 95, y: 0 },
      {
        snap: {
          canvas: CANVAS,
          targets: [{ x: 1900, y: 0, width: 20, height: 20 }],
          threshold: 6,
        },
      },
    );
    expect(result.transform.width).toBe(500);
    expect(result.guides).toEqual([{ axis: 'x', position: 1900 }]);
  });

  it('never snaps the axis an edge handle does not move', () => {
    const result = resizeTransformSnapped(
      make({ x: 1400, y: 100, width: 400, height: 200 }),
      'e',
      { x: 115, y: 30 },
      { snap: { canvas: CANVAS, threshold: 6 } },
    );
    expect(result.transform.height).toBe(200);
    expect(result.guides).toEqual([{ axis: 'x', position: 1920 }]);
  });

  it('respects aspect lock and from-centre resizing', () => {
    const aspect = resizeTransformSnapped(
      make(),
      'se',
      { x: 80, y: 0 },
      {
        keepAspect: true,
        snap: { canvas: CANVAS, threshold: 0 },
      },
    );
    expect(aspect.transform.width).toBeCloseTo(480);
    expect(aspect.transform.height).toBeCloseTo(240);
    const centered = resizeTransformSnapped(
      make(),
      'e',
      { x: 60, y: 0 },
      {
        fromCenter: true,
        snap: { canvas: CANVAS, threshold: 12 },
      },
    );
    expect(centered.transform.width).toBeCloseTo(520);
    expect(centered.guides).toEqual([]);
  });

  it('skips snapping when there is no target', () => {
    const result = resizeTransformSnapped(
      make(),
      'se',
      { x: 40, y: 20 },
      {
        snap: { canvas: CANVAS, threshold: 1 },
      },
    );
    expect(result.transform.width).toBeCloseTo(440);
    expect(result.guides).toEqual([]);
  });
});

describe('webcam bubble presets', () => {
  const size = { width: 480, height: 360 };

  it('places the bubble inset in each corner', () => {
    expect(bubblePreset(CANVAS, size, 'nw')).toEqual({ x: 48, y: 48, width: 480, height: 360 });
    expect(bubblePreset(CANVAS, size, 'se')).toEqual({
      x: 1392,
      y: 672,
      width: 480,
      height: 360,
    });
  });

  it('snaps a dragged bubble when both axes are close', () => {
    const snap = snapBubbleCorner({ x: 1400, y: 680, width: 480, height: 360 }, CANVAS, 12);
    expect(snap).toEqual({ dx: -8, dy: -8, corner: 'se' });
    expect(snapBubbleCorner({ x: 700, y: 400, width: 480, height: 360 }, CANVAS, 12)).toBeNull();
  });

  it('moves a scaled transform to a preset without changing its size', () => {
    const placed = placeBubble(make({ width: 240, height: 180, scale: 2 }), CANVAS, 'nw');
    const rect = effectiveRect(placed);
    expect(rect.x).toBeCloseTo(48);
    expect(rect.y).toBeCloseTo(48);
    expect(rect.width).toBeCloseTo(480);
    expect(rect.height).toBeCloseTo(360);
    expect(placed.width).toBe(240);
    expect(placed.scale).toBe(2);
  });

  it('quick-resizes around the centre', () => {
    const resized = resizeBubble(make({ scale: 2 }), 0.5);
    const rect = effectiveRect(resized);
    expect(rect.width).toBeCloseTo(400);
    expect(rect.height).toBeCloseTo(200);
    expect(rect.x + rect.width / 2).toBeCloseTo(300);
    expect(rect.y + rect.height / 2).toBeCloseTo(200);
    expect(resized.width).toBeCloseTo(200);
  });
});
