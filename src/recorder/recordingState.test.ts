import { describe, expect, it } from 'vitest';
import {
  assertTransition,
  beginClock,
  canTransition,
  countdownRemaining,
  elapsedSeconds,
  formatElapsed,
  freezeClock,
  pauseClock,
  resumeClock,
} from './recordingState';

describe('recorder transitions', () => {
  it('follows the countdown → recording → paused → recording → stopping → stopped path', () => {
    const path = [
      'idle',
      'countdown',
      'recording',
      'paused',
      'recording',
      'stopping',
      'stopped',
    ] as const;
    for (let index = 1; index < path.length; index += 1) {
      expect(canTransition(path[index - 1] ?? 'idle', path[index] ?? 'stopped')).toBe(true);
    }
  });

  it('rejects skipping the countdown or restarting a finished take', () => {
    expect(canTransition('idle', 'recording')).toBe(false);
    expect(canTransition('stopped', 'recording')).toBe(false);
    expect(() => assertTransition('stopped', 'paused')).toThrow(/Invalid recorder transition/);
  });
});

describe('recorder clock', () => {
  it('counts active time and excludes pauses', () => {
    const clock = beginClock(1_000);
    expect(elapsedSeconds(clock, 1_500)).toBeCloseTo(0.5, 5);

    const paused = pauseClock(clock, 2_000);
    expect(elapsedSeconds(paused, 8_000)).toBeCloseTo(1, 5);

    const resumed = resumeClock(paused, 8_000);
    expect(elapsedSeconds(resumed, 9_500)).toBeCloseTo(2.5, 5);
  });

  it('ignores duplicate pause/resume calls', () => {
    const clock = beginClock(0);
    const paused = pauseClock(clock, 100);
    expect(pauseClock(paused, 200)).toBe(paused);
    expect(resumeClock(clock, 200)).toBe(clock);
  });

  it('freezes while paused without counting the stopped interval', () => {
    const paused = pauseClock(beginClock(0), 2_000);
    const frozen = freezeClock(paused, 10_000);
    expect(frozen.elapsed).toBeCloseTo(2, 5);
    expect(frozen.clock.pausedAt).toBeNull();
  });

  it('never reports negative time before the take starts', () => {
    expect(elapsedSeconds({ startedAt: null, pausedAt: null, pausedTotal: 0 }, 50)).toBe(0);
  });
});

describe('countdown and formatting', () => {
  it('rounds the countdown up so 3 is shown for the first second', () => {
    expect(countdownRemaining(0, 0, 3)).toBe(3);
    expect(countdownRemaining(0, 999, 3)).toBe(3);
    expect(countdownRemaining(0, 1_000, 3)).toBe(2);
    expect(countdownRemaining(0, 3_200, 3)).toBe(0);
    expect(countdownRemaining(0, 200, 0)).toBe(0);
  });

  it('formats elapsed time as mm:ss and h:mm:ss', () => {
    expect(formatElapsed(0)).toBe('00:00');
    expect(formatElapsed(65.9)).toBe('01:05');
    expect(formatElapsed(3_723)).toBe('1:02:03');
    expect(formatElapsed(Number.NaN)).toBe('00:00');
  });
});
