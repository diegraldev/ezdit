import type { TelemetryEvent } from '@/engine/telemetry/types';
import {
  cursorShape,
  modifierState,
  mouseButton,
  normalizePoint,
  TelemetryBuffer,
} from './telemetry';

export interface TabTelemetryOptions {
  /** Active seconds since the take started (pause-excluded). */
  getTime: () => number;
  /** False while paused/stopped; events are dropped. */
  isActive: () => boolean;
}

const HUD_SELECTOR = '[data-ezdit-hud]';
const PRIVATE_SELECTOR = 'input[type="password"], [data-recording-private]';
const TEXT_ENTRY_SELECTOR = 'input, textarea, select, [contenteditable="true"]';

function targetElement(target: EventTarget | null): Element | null {
  return typeof Element !== 'undefined' && target instanceof Element ? target : null;
}

/** Clicks on the in-page recorder panel must not become demo telemetry. */
function isIgnored(target: EventTarget | null): boolean {
  return Boolean(targetElement(target)?.closest(`${HUD_SELECTOR}, ${PRIVATE_SELECTOR}`));
}

function isTextEntry(target: EventTarget | null): boolean {
  return Boolean(targetElement(target)?.closest(TEXT_ENTRY_SELECTOR));
}

/**
 * Pointer/click/key telemetry for the tab being shared. Listens on the recorder document, so it
 * naturally yields nothing when the user shares another tab or app (this page is then hidden).
 * Coordinates are normalized per event so a resize mid-take stays correct.
 */
export class TabTelemetryRecorder {
  private readonly options: TabTelemetryOptions;
  private readonly buffer = new TelemetryBuffer();
  private readonly events: TelemetryEvent[] = [];
  private readonly supportsRaw = typeof window !== 'undefined' && 'onpointerrawupdate' in window;
  private started = false;
  private lastCursorAt = -1;
  private lastCursor: string | null = null;

  constructor(options: TabTelemetryOptions) {
    this.options = options;
  }

  start(): void {
    if (this.started) return;
    this.started = true;
    const capture = { passive: true, capture: true } as const;
    window.addEventListener(
      this.supportsRaw ? 'pointerrawupdate' : 'pointermove',
      this.onPointer as EventListener,
      capture,
    );
    window.addEventListener('pointerdown', this.onPointerDown, capture);
    window.addEventListener('pointerup', this.onPointerUp, capture);
    window.addEventListener('wheel', this.onWheel, { passive: true, capture: true });
    window.addEventListener('keydown', this.onKeyDown, capture);
    window.addEventListener('keyup', this.onKeyUp, capture);
  }

  stop(): TelemetryEvent[] {
    if (this.started) {
      const capture = { capture: true } as const;
      window.removeEventListener(
        this.supportsRaw ? 'pointerrawupdate' : 'pointermove',
        this.onPointer as EventListener,
        capture,
      );
      window.removeEventListener('pointerdown', this.onPointerDown, capture);
      window.removeEventListener('pointerup', this.onPointerUp, capture);
      window.removeEventListener('wheel', this.onWheel, capture);
      window.removeEventListener('keydown', this.onKeyDown, capture);
      window.removeEventListener('keyup', this.onKeyUp, capture);
    }
    this.started = false;
    this.events.push(...this.buffer.flush());
    return [...this.events].sort((a, b) => a.t - b.t);
  }

  private timeFor(stamp: number): number {
    const now = performance.now();
    const lag = Number.isFinite(stamp) && stamp > 0 ? (now - stamp) / 1000 : 0;
    return Math.max(0, this.options.getTime() - lag);
  }

  private push(event: TelemetryEvent): void {
    if (!this.buffer.push(event)) return;
    // Keep memory bounded on long takes; the whole array is written as one JSON file at the end.
    if (this.buffer.size >= 256) this.events.push(...this.buffer.flush());
  }

  private point(event: { clientX: number; clientY: number }): { x: number; y: number } {
    return normalizePoint(event.clientX, event.clientY, window.innerWidth, window.innerHeight);
  }

  private onPointer = (event: PointerEvent): void => {
    if (!this.options.isActive() || isIgnored(event.target)) return;
    let points: PointerEvent[] = [];
    try {
      points = event.getCoalescedEvents?.() ?? [];
    } catch {
      points = [];
    }
    if (points.length === 0) points = [event];
    for (const point of points) {
      const t = this.timeFor(point.timeStamp);
      const { x, y } = this.point(point);
      this.push({ kind: 'move', t, x, y });
      this.maybeSampleCursor(point.clientX, point.clientY, t);
    }
  };

  private maybeSampleCursor(clientX: number, clientY: number, t: number): void {
    if (t - this.lastCursorAt < 0.12) return;
    this.lastCursorAt = t;
    const element = document.elementFromPoint(clientX, clientY);
    if (!element || element.closest(HUD_SELECTOR)) return;
    const shape = cursorShape(getComputedStyle(element).cursor);
    if (shape === this.lastCursor) return;
    this.lastCursor = shape;
    this.push({ kind: 'cursor', t, shape });
  }

  private onPointerDown = (event: PointerEvent): void => {
    if (!this.options.isActive() || isIgnored(event.target)) return;
    this.push({
      kind: 'down',
      t: this.timeFor(event.timeStamp),
      ...this.point(event),
      button: mouseButton(event.button),
    });
  };

  private onPointerUp = (event: PointerEvent): void => {
    if (!this.options.isActive() || isIgnored(event.target)) return;
    this.push({
      kind: 'up',
      t: this.timeFor(event.timeStamp),
      ...this.point(event),
      button: mouseButton(event.button),
    });
  };

  private onWheel = (event: WheelEvent): void => {
    if (!this.options.isActive() || isIgnored(event.target)) return;
    this.push({
      kind: 'wheel',
      t: this.timeFor(event.timeStamp),
      ...this.point(event),
      dx: event.deltaX,
      dy: event.deltaY,
    });
  };

  private onKeyDown = (event: KeyboardEvent): void => {
    if (!this.options.isActive() || isIgnored(event.target) || isTextEntry(event.target)) return;
    this.push({
      kind: 'key',
      t: this.timeFor(event.timeStamp),
      key: event.key,
      code: event.code,
      modifiers: modifierState(event),
      down: true,
    });
  };

  private onKeyUp = (event: KeyboardEvent): void => {
    if (!this.options.isActive() || isIgnored(event.target) || isTextEntry(event.target)) return;
    this.push({
      kind: 'key',
      t: this.timeFor(event.timeStamp),
      key: event.key,
      code: event.code,
      modifiers: modifierState(event),
      down: false,
    });
  };
}
