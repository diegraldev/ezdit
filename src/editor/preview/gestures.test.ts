import { describe, expect, it } from 'vitest';
import { createDemoProject, type Transform } from '@/state/schema';
import {
  activeZoom,
  boundsOf,
  bubblePreset,
  clampZoomFocus,
  clipCenter,
  effectiveRect,
  hitTestClips,
  MIN_SIZE,
  marqueeSelection,
  placeBubble,
  pointInClip,
  polygonsIntersect,
  readZooms,
  rectFromPoints,
  resizeBubble,
  resizeTransform,
  rotateTransform,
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

describe('zoom focus', () => {
  const zoom: ZoomSegment = {
    id: 'zoom-1',
    start: 1,
    end: 4,
    scale: 2,
    focusX: 0.5,
    focusY: 0.5,
  };

  it('reads optional project.zooms defensively', () => {
    expect(readZooms({})).toEqual([]);
    expect(readZooms(null)).toEqual([]);
    expect(readZooms({ zooms: [{ id: 'bad' }] })).toEqual([]);
    expect(readZooms({ zooms: [zoom] })).toEqual([zoom]);
    expect(readZooms({ zooms: [{ ...zoom, scale: 99, focusX: -1 }] })[0]).toMatchObject({
      scale: 4,
      focusX: 0,
    });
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
  });

  it('maps wheel deltas to a clamped scale', () => {
    expect(zoomScaleFromWheel(1.5, -100)).toBeCloseTo(1.74);
    expect(zoomScaleFromWheel(1.5, 100)).toBeCloseTo(1.29);
    expect(zoomScaleFromWheel(1, 1000)).toBe(1);
    expect(zoomScaleFromWheel(4, -1000)).toBe(4);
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
