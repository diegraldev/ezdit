import type {
  CursorShape,
  KeyModifiers,
  MouseButton,
  TelemetryEvent,
  TelemetryRect,
  TelemetrySource,
  TelemetryTrack,
} from '@/engine/telemetry/types';

export type {
  CursorShape,
  KeyModifiers,
  MouseButton,
  TelemetryEvent,
  TelemetryRect,
  TelemetrySource,
  TelemetryTrack,
};

export interface TelemetryBufferOptions {
  /** Minimum gap between accepted moves, in seconds. Default 1/60. */
  minMoveIntervalSeconds?: number;
  /** Moves are kept even when quick if they travelled this far (normalized units). Default 0.002. */
  minMoveDistance?: number;
}

/**
 * Keeps pointer moves at roughly display rate without losing deliberate motion. Clicks and keys
 * always pass through. Pure so the capture loop can be tested without a DOM.
 */
export class TelemetryBuffer {
  private readonly events: TelemetryEvent[] = [];
  private readonly minMoveInterval: number;
  private readonly minMoveDistance: number;
  private lastMove: { t: number; x: number; y: number } | null = null;

  constructor(options: TelemetryBufferOptions = {}) {
    this.minMoveInterval = options.minMoveIntervalSeconds ?? 1 / 60;
    this.minMoveDistance = options.minMoveDistance ?? 0.002;
  }

  push(event: TelemetryEvent): boolean {
    if (event.kind === 'move') {
      const last = this.lastMove;
      if (last) {
        const dt = event.t - last.t;
        const distance = Math.hypot(event.x - last.x, event.y - last.y);
        if (dt < this.minMoveInterval && distance < this.minMoveDistance) return false;
      }
      this.lastMove = { t: event.t, x: event.x, y: event.y };
    }
    this.events.push(event);
    return true;
  }

  get size(): number {
    return this.events.length;
  }

  /** Hand over the buffered events and reset the queue. */
  flush(): TelemetryEvent[] {
    return this.events.splice(0, this.events.length);
  }

  clear(): void {
    this.events.length = 0;
    this.lastMove = null;
  }
}

export function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.min(1, Math.max(0, value));
}

/** Convert client pixels to the normalized captured-surface coordinates used by the contract. */
export function normalizePoint(
  clientX: number,
  clientY: number,
  width: number,
  height: number,
): { x: number; y: number } {
  return {
    x: width > 0 ? clamp01(clientX / width) : 0,
    y: height > 0 ? clamp01(clientY / height) : 0,
  };
}

export function mouseButton(button: number): MouseButton {
  if (button === 1) return 'middle';
  if (button === 2) return 'right';
  return 'left';
}

export function modifierState(event: {
  ctrlKey: boolean;
  shiftKey: boolean;
  altKey: boolean;
  metaKey: boolean;
}): KeyModifiers {
  return {
    ctrl: event.ctrlKey,
    shift: event.shiftKey,
    alt: event.altKey,
    meta: event.metaKey,
  };
}

/** Map a computed CSS `cursor` to the coarse shapes the editor can draw. */
export function cursorShape(cssCursor: string): CursorShape {
  const value = cssCursor.trim().toLowerCase();
  if (value === 'pointer') return 'pointer';
  if (value === 'text' || value === 'vertical-text') return 'text';
  if (value === 'grab') return 'grab';
  if (value === 'grabbing') return 'grabbing';
  if (value === 'crosshair' || value === 'cell') return 'crosshair';
  if (value === 'default' || value === 'auto' || value === '') return 'arrow';
  return 'other';
}

export function buildTelemetryTrack(input: {
  source: TelemetrySource;
  width: number;
  height: number;
  events: readonly TelemetryEvent[];
  hudRects?: readonly TelemetryRect[];
}): TelemetryTrack {
  const events = [...input.events].sort((a, b) => a.t - b.t);
  const track: TelemetryTrack = {
    version: 1,
    source: input.source,
    width: Math.max(1, Math.round(input.width)),
    height: Math.max(1, Math.round(input.height)),
    events,
  };
  if (input.hudRects && input.hudRects.length > 0) {
    track.hudRects = [...input.hudRects].sort((a, b) => a.t - b.t);
  }
  return track;
}
