import { describe, expect, it } from 'vitest';
import { buildAutoZoom } from './autoZoom';

describe('buildAutoZoom', () => {
  it('returns nothing without pointer samples', () => {
    expect(buildAutoZoom([])).toEqual([]);
  });

  it('zooms around a click and returns to 1:1', () => {
    const keyframes = buildAutoZoom([
      { time: 1, x: 900, y: 500 },
      { time: 1.2, x: 920, y: 510, type: 'click' },
      { time: 1.4, x: 930, y: 520 },
    ]);

    expect(keyframes.length).toBeGreaterThanOrEqual(4);
    expect(keyframes[0]?.scale).toBe(1);
    expect(keyframes.at(-1)?.scale).toBe(1);
    expect(Math.max(...keyframes.map((frame) => frame.scale))).toBeGreaterThan(1.2);
    expect(
      keyframes.every(
        (frame, index) => index === 0 || frame.time > (keyframes[index - 1]?.time ?? 0),
      ),
    ).toBe(true);
  });

  it('clamps the zoom to the configured range', () => {
    const keyframes = buildAutoZoom(
      [
        { time: 0, x: 0, y: 0 },
        { time: 0.4, x: 1920, y: 1080, type: 'click' },
      ],
      { minScale: 1.1, maxScale: 1.3 },
    );
    const scales = keyframes.map((frame) => frame.scale);
    expect(Math.min(...scales)).toBeGreaterThanOrEqual(1);
    expect(Math.max(...scales)).toBeLessThanOrEqual(1.3);
  });

  it('creates one zoom group per idle-separated burst', () => {
    const keyframes = buildAutoZoom(
      [
        { time: 0, x: 100, y: 100 },
        { time: 0.2, x: 110, y: 110, type: 'click' },
        { time: 5, x: 900, y: 700 },
        { time: 5.2, x: 910, y: 710, type: 'click' },
      ],
      { idleGap: 1 },
    );
    const zoomed = keyframes.filter((frame) => frame.scale > 1);
    expect(zoomed.length).toBeGreaterThanOrEqual(2);
    expect(zoomed[0]?.focusX).toBeCloseTo(110, 0);
    expect(zoomed.at(-1)?.focusX).toBeCloseTo(910, 0);
  });
});
