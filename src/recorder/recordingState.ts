import type { RecorderPhase } from './types';

const TRANSITIONS: Record<RecorderPhase, readonly RecorderPhase[]> = {
  idle: ['countdown', 'cancelled'],
  countdown: ['recording', 'cancelled'],
  recording: ['paused', 'stopping'],
  paused: ['recording', 'stopping'],
  stopping: ['stopped', 'cancelled'],
  stopped: [],
  cancelled: [],
};

export function canTransition(from: RecorderPhase, to: RecorderPhase): boolean {
  return from === to || TRANSITIONS[from].includes(to);
}

export function assertTransition(from: RecorderPhase, to: RecorderPhase): void {
  if (!canTransition(from, to)) {
    throw new Error(`Invalid recorder transition: ${from} → ${to}`);
  }
}

/**
 * Monotonic clock for one take. Wall-clock time is provided by the caller so the logic stays pure
 * and testable. Paused time never counts towards the take duration.
 */
export interface RecorderClock {
  /** `performance.now()` at the moment recording started, `null` before the countdown ends. */
  startedAt: number | null;
  /** `performance.now()` when the current pause began. */
  pausedAt: number | null;
  /** Total paused milliseconds so far. */
  pausedTotal: number;
}

export const idleClock: RecorderClock = { startedAt: null, pausedAt: null, pausedTotal: 0 };

export function beginClock(now: number): RecorderClock {
  return { startedAt: now, pausedAt: null, pausedTotal: 0 };
}

export function pauseClock(clock: RecorderClock, now: number): RecorderClock {
  if (clock.startedAt === null || clock.pausedAt !== null) return clock;
  return { ...clock, pausedAt: now };
}

export function resumeClock(clock: RecorderClock, now: number): RecorderClock {
  if (clock.startedAt === null || clock.pausedAt === null) return clock;
  return {
    ...clock,
    pausedAt: null,
    pausedTotal: clock.pausedTotal + Math.max(0, now - clock.pausedAt),
  };
}

/** Active seconds since the take started, excluding pauses. */
export function elapsedSeconds(clock: RecorderClock, now: number): number {
  if (clock.startedAt === null) return 0;
  const end = clock.pausedAt ?? now;
  const activeMs = end - clock.startedAt - clock.pausedTotal;
  return Math.max(0, activeMs / 1000);
}

/** Close the clock (stopping while paused must not add the stopped interval). */
export function freezeClock(
  clock: RecorderClock,
  now: number,
): { clock: RecorderClock; elapsed: number } {
  const settled =
    clock.pausedAt === null
      ? clock
      : {
          ...clock,
          pausedAt: null,
          pausedTotal: clock.pausedTotal + Math.max(0, now - clock.pausedAt),
        };
  return { clock: settled, elapsed: elapsedSeconds(settled, now) };
}

/** Whole seconds left in a countdown, e.g. 3 → 2 → 1 → 0. */
export function countdownRemaining(startedAt: number, now: number, seconds: number): number {
  if (!Number.isFinite(seconds) || seconds <= 0) return 0;
  const remaining = seconds - (now - startedAt) / 1000;
  return Math.max(0, Math.ceil(remaining));
}

/** `mm:ss`, or `h:mm:ss` once a take passes an hour. */
export function formatElapsed(seconds: number): string {
  const safe = Number.isFinite(seconds) ? Math.max(0, Math.floor(seconds)) : 0;
  const hours = Math.floor(safe / 3600);
  const minutes = Math.floor((safe % 3600) / 60);
  const secs = safe % 60;
  const tail = `${String(minutes).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  return hours > 0 ? `${hours}:${tail}` : tail;
}
