import type { TelemetryTrack } from '@/engine/telemetry/types';

/** What the user picked in the browser's screen picker. */
export type CaptureSurface = 'monitor' | 'window' | 'browser' | 'unknown';

/** Explicit recorder lifecycle. Transitions live in `recordingState.ts`. */
export type RecorderPhase =
  | 'idle'
  | 'countdown'
  | 'recording'
  | 'paused'
  | 'stopping'
  | 'stopped'
  | 'cancelled';

/** Where the floating control panel ended up. */
export type PanelMode = 'pip' | 'overlay' | 'none';

export type AssetKind = 'screen' | 'webcam' | 'mic' | 'systemAudio';

/**
 * One independently editable recording source. `id` doubles as the OPFS media id, so the editor
 * can load it with the regular storage helpers.
 */
export interface RecordedAsset {
  id: string;
  kind: AssetKind;
  mimeType: string;
  fileName: string;
  bytes: number;
  /** Seconds of active (pause-excluded) recording time. */
  duration: number;
  stored: 'opfs' | 'memory';
  /** Only set for in-memory fallbacks; revoke it when the media is imported. */
  url?: string;
  width?: number;
  height?: number;
}

/**
 * Raw screen-space position of the floating panel over time. `t` is seconds from recording start.
 * These are CSS pixels relative to the virtual desktop origin (the same space as `screenX`).
 */
export interface PipRectSample {
  t: number;
  screenX: number;
  screenY: number;
  width: number;
  height: number;
  collapsed: boolean;
}

/** A bridge to the desktop companion, which supplies global (outside-the-tab) telemetry. */
export interface TelemetryProviderContext {
  surface: CaptureSurface;
  /** Epoch milliseconds of the exact moment the take started. */
  startedAt: number;
  /** Captured surface size in physical pixels. */
  width: number;
  height: number;
}

export interface TelemetryProvider {
  /** Called once when the take starts. The provider's `t = 0` must be this moment. */
  start(context: TelemetryProviderContext): void | Promise<void>;
  /** Called once when the take ends; return the track or `null` to fall back to tab data. */
  stop(): TelemetryTrack | null | Promise<TelemetryTrack | null>;
}

export interface RecordingOptions {
  /** Record the webcam as its own file. Default `false`. */
  webcam?: boolean;
  /** Record the microphone as its own file. Default `true`. */
  mic?: boolean;
  /** Ask for tab/window audio. Default `true`. */
  systemAudio?: boolean;
  /** Picker preference. The browser may ignore it. */
  preferSurface?: 'monitor' | 'window' | 'browser';
  /**
   * Include this tab in the picker (default `false`). Needed to demo ezdit itself and collect
   * pointer telemetry; the floating panel stays out of the take on Windows.
   */
  includeSelfTab?: boolean;
  /** Ideal capture frame rate. Default 60. */
  frameRate?: number;
  /** 3-2-1 countdown length in seconds. Default 3. */
  countdownSeconds?: number;
  camDeviceId?: string;
  micDeviceId?: string;
  /** Monitor/loopback input used for desktop sound when the shared surface has no audio. */
  systemAudioDeviceId?: string;
  videoBitsPerSecond?: number;
  audioBitsPerSecond?: number;
  /**
   * Capture pointer/click/key telemetry from this tab. Only meaningful when the user shares the
   * current tab; other surfaces deliver no events.
   */
  telemetry?: boolean;
  /** Global telemetry bridge (desktop companion). Takes precedence over tab telemetry. */
  telemetryProvider?: TelemetryProvider;
  /** Floating Document PiP panel. Default `true`. Full-monitor takes collapse it to a dot. */
  floatingPanel?: boolean;
  /**
   * In-page shortcuts: ⌘/Ctrl+Shift+. stops, ⌘/Ctrl+Shift+, pauses. Default `true`.
   *
   * Browsers cannot register system-wide hotkeys, so these fire while the recorder tab or its
   * Document PiP window has focus. A desktop companion is required to stop while another app is
   * in front; the UI says so instead of promising a global shortcut.
   */
  shortcuts?: boolean;
  /** Prefix for the generated media ids. */
  fileNamePrefix?: string;
}

export interface RecordingSnapshot {
  phase: RecorderPhase;
  /** Active seconds, pause-excluded. */
  elapsed: number;
  /** Whole seconds left in the countdown, 0 outside the countdown. */
  countdown: number;
  surface: CaptureSurface;
  panelMode: PanelMode;
  micEnabled: boolean;
  camEnabled: boolean;
  hasMic: boolean;
  hasWebcam: boolean;
  /** User-readable, non-fatal problems (denied webcam, OPFS fallback, ...). */
  warnings: string[];
}

export interface RecordingResult {
  id: string;
  /** Epoch milliseconds when the take started. */
  startedAt: number;
  /** Active (pause-excluded) duration in seconds. */
  duration: number;
  surface: CaptureSurface;
  panelMode: PanelMode;
  screen: RecordedAsset;
  webcam?: RecordedAsset;
  mic?: RecordedAsset;
  systemAudio?: RecordedAsset;
  /** Canonical input track. `source` is `tab` for in-tab capture, `companion` for the bridge. */
  telemetry: TelemetryTrack;
  /** JSON copy of `telemetry` in OPFS for long takes, when storage was available. */
  telemetryFile?: { id: string; bytes: number };
  /** Raw panel rects. Also mirrored into `telemetry.hudRects` when they are on the surface. */
  pipRects: PipRectSample[];
  warnings: string[];
}

export interface RecordingController {
  /** Resolves with the take, or `null` when it was cancelled before anything was usable. */
  readonly result: Promise<RecordingResult | null>;
  /** Resolves when the countdown ends and the recorders are actually rolling. */
  readonly ready: Promise<void>;
  getSnapshot(): RecordingSnapshot;
  subscribe(listener: (snapshot: RecordingSnapshot) => void): () => void;
  pause(): void;
  resume(): void;
  togglePause(): boolean;
  /** Finalize the take. Safe to call twice; the same promise is returned. */
  stop(): Promise<RecordingResult | null>;
  /** Discard the take and delete partial files. */
  cancel(): Promise<void>;
  setMicEnabled(enabled: boolean): void;
  setCamEnabled(enabled: boolean): void;
}
