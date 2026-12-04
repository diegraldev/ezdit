/**
 * Canonical input-telemetry contract shared by the recorder, the desktop companion bridge,
 * the cursor-detection fallback and auto-edit. Times are seconds from recording start.
 * Coordinates are normalized to the captured surface: (0,0) top-left, (1,1) bottom-right.
 */

export type TelemetrySource = 'companion' | 'tab' | 'vision';

export type MouseButton = 'left' | 'right' | 'middle';

export type TelemetryEvent =
  | { kind: 'move'; t: number; x: number; y: number }
  | { kind: 'down'; t: number; x: number; y: number; button: MouseButton }
  | { kind: 'up'; t: number; x: number; y: number; button: MouseButton }
  | { kind: 'wheel'; t: number; x: number; y: number; dx: number; dy: number }
  | { kind: 'key'; t: number; key: string; code: string; modifiers: KeyModifiers; down: boolean }
  | { kind: 'cursor'; t: number; shape: CursorShape };

export interface KeyModifiers {
  ctrl: boolean;
  shift: boolean;
  alt: boolean;
  meta: boolean;
}

export type CursorShape =
  | 'arrow'
  | 'pointer'
  | 'text'
  | 'grab'
  | 'grabbing'
  | 'crosshair'
  | 'other';

/** Screen-space rect, normalized like events. Used e.g. to mask the floating recorder panel. */
export interface TelemetryRect {
  t: number;
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface TelemetryTrack {
  version: 1;
  source: TelemetrySource;
  /** Captured surface size in physical pixels. */
  width: number;
  height: number;
  /** Events sorted by `t`. */
  events: TelemetryEvent[];
  /** Screen rects of the recorder HUD over time (to blur/mask it in the editor). */
  hudRects?: TelemetryRect[];
}
