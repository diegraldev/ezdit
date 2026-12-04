import { describe, expect, it } from 'vitest';
import { createZoomSegment, nearestZoomSegment, updateZoomSegment } from './zoomSegments';

describe('createZoomSegment', () => {
  it('creates a sane segment at a rounded time', () => {
    const segment = createZoomSegment(12.345);
    expect(segment.start).toBe(12.35);
    expect(segment.end).toBeCloseTo(14.85);
    expect(segment.scale).toBe(1.5);
    expect(segment.focus).toEqual({ mode: 'auto', x: 0.5, y: 0.5 });
    expect(segment.ease).toBe('spring');
    expect(segment.spotlight?.enabled).toBe(false);
  });

  it('clamps scale and start', () => {
    const segment = createZoomSegment(-4, 1, 99);
    expect(segment.start).toBe(0);
    expect(segment.scale).toBe(5);
  });
});

describe('updateZoomSegment', () => {
  it('patches only the target and merges nested objects', () => {
    const first = createZoomSegment(1);
    const second = createZoomSegment(8);
    const next = updateZoomSegment([first, second], first.id, {
      scale: 2,
      focus: { mode: 'fixed', x: 0.2, y: 0.7 },
      spotlight: { enabled: true },
    });
    const updated = next[0];
    expect(updated?.scale).toBe(2);
    expect(updated?.focus).toEqual({ mode: 'fixed', x: 0.2, y: 0.7 });
    expect(updated?.spotlight?.enabled).toBe(true);
    expect(updated?.spotlight?.dim).toBe(0.5);
    expect(next[1]).toEqual(second);
  });

  it('returns an empty list for undefined input', () => {
    expect(updateZoomSegment(undefined, 'missing', { scale: 2 })).toEqual([]);
  });
});

describe('nearestZoomSegment', () => {
  it('picks a containing segment, then the closest one', () => {
    const first = { ...createZoomSegment(0, 2), id: 'a' };
    const second = { ...createZoomSegment(10, 2), id: 'b' };
    expect(nearestZoomSegment([first, second], 1)?.id).toBe('a');
    expect(nearestZoomSegment([first, second], 4)?.id).toBe('a');
    expect(nearestZoomSegment([first, second], 9)?.id).toBe('b');
    expect(nearestZoomSegment(undefined, 3)).toBeUndefined();
  });
});
