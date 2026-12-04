import { describe, expect, it } from 'vitest';
import { MAX_FILMSTRIP_FRAMES, planFilmstripTimes } from './filmstripMath';

describe('filmstrip planning', () => {
  it('samples one thumbnail per second by default', () => {
    const times = planFilmstripTimes(10);
    expect(times).toHaveLength(10);
    expect(times[0]).toBeCloseTo(0.5, 6);
    expect(times[9]).toBeCloseTo(9.5, 6);
  });

  it('honours an explicit count', () => {
    const times = planFilmstripTimes(10, { count: 4 });
    expect(times).toHaveLength(4);
    expect(times[0]).toBeCloseTo(1.25, 6);
    expect(times[3]).toBeCloseTo(8.75, 6);
  });

  it('honours an interval', () => {
    const times = planFilmstripTimes(10, { interval: 2 });
    expect(times).toHaveLength(5);
    expect(times[0]).toBeCloseTo(1, 6);
    expect(times[4]).toBeCloseTo(9, 6);
  });

  it('caps long recordings', () => {
    expect(planFilmstripTimes(3600)).toHaveLength(MAX_FILMSTRIP_FRAMES);
  });

  it('always stays inside the media', () => {
    for (const time of planFilmstripTimes(3.3, { count: 50 })) {
      expect(time).toBeGreaterThanOrEqual(0);
      expect(time).toBeLessThan(3.3);
    }
  });

  it('handles zero-duration media', () => {
    expect(planFilmstripTimes(0)).toEqual([0]);
    expect(planFilmstripTimes(-4)).toEqual([0]);
  });
});
