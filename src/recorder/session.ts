import type { TelemetryEvent, TelemetryRect, TelemetryTrack } from '@/engine/telemetry/types';
import { MicLevelMeter } from './audioMeter';
import { detectRecorderCapabilities, type RecorderCapabilities } from './capabilities';
import { createMediaSink, type MediaSink, writeMediaFile } from './chunkWriter';
import {
  type ControlPanelView,
  createControlPanel,
  type PanelAction,
  type PanelState,
} from './controlPanel';
import { cameraConstraints, listDevices, microphoneConstraints } from './devices';
import { type DisplayCapture, startDisplayCapture, stopStream } from './displayCapture';
import { deviceErrorMessage, RecorderError } from './errors';
import { extensionForMime, pickRecorderMimeType } from './mime';
import { type FloatingPanel, mountFloatingPanel } from './pipPanel';
import {
  HUD_COLLAPSED_HEIGHT,
  HUD_COLLAPSED_WIDTH,
  HUD_DOT_HEIGHT,
  HUD_DOT_WIDTH,
  HUD_HEIGHT,
  HUD_WIDTH,
  type HudRectMapping,
  type HudRectSpace,
  HudRectTracker,
  isPlausibleHudRect,
  isTiledHudSize,
  normalizeHudRects,
  pipRectsFromSamples,
} from './pipRects';
import {
  beginClock,
  countdownRemaining,
  elapsedSeconds,
  freezeClock,
  idleClock,
  pauseClock,
  type RecorderClock,
  resumeClock,
} from './recordingState';
import { openSystemAudioInput, planSystemAudioFallback } from './systemAudio';
import { buildTelemetryTrack } from './telemetry';
import { TabTelemetryRecorder } from './telemetryRecorder';
import type {
  AssetKind,
  CaptureSurface,
  PanelMode,
  RecordedAsset,
  RecorderPhase,
  RecordingController,
  RecordingOptions,
  RecordingResult,
  RecordingSnapshot,
  TelemetryProvider,
} from './types';

const CHUNK_MS = 1_000;
const SCREEN_BITRATE = 8_000_000;
const WEBCAM_BITRATE = 4_000_000;
const AUDIO_BITRATE = 128_000;

interface ResolvedOptions {
  webcam: boolean;
  mic: boolean;
  systemAudio: boolean;
  frameRate: number;
  countdownSeconds: number;
  telemetry: boolean;
  floatingPanel: boolean;
  shortcuts: boolean;
  videoBitsPerSecond: number;
  audioBitsPerSecond: number;
  fileNamePrefix: string;
  camDeviceId?: string;
  micDeviceId?: string;
  systemAudioDeviceId?: string;
  preferSurface?: 'monitor' | 'window' | 'browser';
  includeSelfTab: boolean;
  telemetryProvider?: TelemetryProvider;
}

interface Source {
  kind: AssetKind;
  recorder: MediaRecorder;
  sink: MediaSink;
  mimeType: string;
  fileName: string;
  width?: number;
  height?: number;
  stopPromise: Promise<void>;
  resolveStop: () => void;
}

interface ClosedSource {
  source: Source;
  asset: RecordedAsset;
}

interface SessionInit {
  options: ResolvedOptions;
  display: DisplayCapture;
  capabilities: RecorderCapabilities;
  camStream: MediaStream | null;
  micStream: MediaStream | null;
  /** Loopback input used when the shared surface could not provide audio. */
  systemAudioStream: MediaStream | null;
  /** Explanation shown in the HUD when system audio is missing or changed. */
  systemAudioWarning: string | null;
  warnings: string[];
  sessionId: string;
}

function deferred<T>(): {
  promise: Promise<T>;
  resolve: (value: T) => void;
  reject: (reason?: unknown) => void;
} {
  let resolve: (value: T) => void = () => undefined;
  let reject: (reason?: unknown) => void = () => undefined;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function labelFor(kind: AssetKind): string {
  if (kind === 'screen') return 'Screen';
  if (kind === 'webcam') return 'Camera';
  if (kind === 'mic') return 'Microphone';
  return 'System audio';
}

/** MediaRecorder normally fires `stop` immediately; never hang the UI if a flaky encoder does not. */
function waitForStop(source: Source): Promise<void> {
  return Promise.race([
    source.stopPromise,
    new Promise<void>((resolve) => {
      window.setTimeout(resolve, 4_000);
    }),
  ]);
}

function resolveOptions(options: RecordingOptions): ResolvedOptions {
  const frameRate = Number.isFinite(options.frameRate)
    ? Math.min(120, Math.max(1, Math.round(options.frameRate ?? 60)))
    : 60;
  const countdown = Number.isFinite(options.countdownSeconds)
    ? Math.max(0, options.countdownSeconds ?? 3)
    : 3;
  const prefix = options.fileNamePrefix?.trim().replace(/[^a-zA-Z0-9-_]/g, '-') || 'rec';
  return {
    webcam: options.webcam ?? false,
    mic: options.mic ?? true,
    systemAudio: options.systemAudio ?? true,
    frameRate,
    countdownSeconds: countdown,
    telemetry: options.telemetry ?? true,
    floatingPanel: options.floatingPanel ?? true,
    shortcuts: options.shortcuts ?? true,
    videoBitsPerSecond: options.videoBitsPerSecond ?? SCREEN_BITRATE,
    audioBitsPerSecond: options.audioBitsPerSecond ?? AUDIO_BITRATE,
    fileNamePrefix: prefix,
    camDeviceId: options.camDeviceId,
    micDeviceId: options.micDeviceId,
    systemAudioDeviceId: options.systemAudioDeviceId,
    preferSurface: options.preferSurface,
    includeSelfTab: options.includeSelfTab ?? false,
    telemetryProvider: options.telemetryProvider,
  };
}

function makeSessionId(prefix: string): string {
  const stamp = Date.now().toString(36);
  const random = crypto.randomUUID().replace(/-/g, '').slice(0, 8);
  return `${prefix}-${stamp}-${random}`;
}

class RecordingSession implements RecordingController {
  private readonly options: ResolvedOptions;
  private readonly display: DisplayCapture;
  private readonly capabilities: RecorderCapabilities;
  private readonly camStream: MediaStream | null;
  private readonly micStream: MediaStream | null;
  private readonly systemAudioStream: MediaStream | null;
  private readonly sessionId: string;
  private readonly warnings: string[];
  private systemAudioWarning: string | null = null;

  private readonly readyDeferred = deferred<void>();
  private readonly resultDeferred = deferred<RecordingResult | null>();
  readonly ready = this.readyDeferred.promise;
  readonly result = this.resultDeferred.promise;

  private readonly listeners = new Set<(snapshot: RecordingSnapshot) => void>();
  private phase: RecorderPhase = 'idle';
  private clock: RecorderClock = idleClock;
  private countdownStartedAt = 0;
  private startedAtEpoch = 0;
  private finalizeStarted = false;
  private resultSettled = false;
  private micEnabled: boolean;
  private camEnabled: boolean;
  private surface: CaptureSurface;
  private panelMode: PanelMode = 'none';
  private collapsed = false;

  private screenStream: MediaStream | null = null;
  private systemStream: MediaStream | null = null;
  private readonly sources: Source[] = [];
  private panel: FloatingPanel | null = null;
  private panelView: ControlPanelView | null = null;
  private micMeter: MicLevelMeter | null = null;
  private tabTelemetry: TabTelemetryRecorder | null = null;
  private providerStarted = false;
  private readonly hud = new HudRectTracker({ heartbeatSeconds: 1, minDeltaPx: 2 });

  private ticker: number | null = null;
  private countdownTimer: number | null = null;
  private shortcutDoc: Document | null = null;
  private snapshot: RecordingSnapshot;

  constructor(init: SessionInit) {
    this.options = init.options;
    this.display = init.display;
    this.capabilities = init.capabilities;
    this.camStream = init.camStream;
    this.micStream = init.micStream;
    this.systemAudioStream = init.systemAudioStream;
    this.sessionId = init.sessionId;
    this.warnings = init.warnings;
    this.micEnabled = init.micStream !== null;
    this.camEnabled = init.camStream !== null;
    this.surface = init.display.surface;
    this.systemAudioWarning = init.systemAudioWarning;
    this.snapshot = this.buildSnapshot();
    void this.ready.catch(() => undefined);
    void this.result.catch(() => undefined);
  }

  // ---------------------------------------------------------------- prepare

  async prepare(): Promise<void> {
    this.screenStream = new MediaStream([this.display.videoTrack]);
    await this.addSource('screen', this.screenStream, this.display.width, this.display.height);

    if (this.display.systemAudioTrack) {
      this.systemStream = new MediaStream([this.display.systemAudioTrack]);
      try {
        await this.addSource('systemAudio', this.systemStream);
      } catch {
        this.failSystemAudio();
      }
    } else if (this.systemAudioStream) {
      try {
        await this.addSource('systemAudio', this.systemAudioStream);
      } catch {
        this.failSystemAudio();
      }
    }

    if (this.camStream) {
      const track = this.camStream.getVideoTracks()[0];
      if (track) {
        const settings = track.getSettings();
        await this.addSource('webcam', this.camStream, settings.width, settings.height);
      }
    }

    if (this.micStream) {
      const track = this.micStream.getAudioTracks()[0];
      if (track) await this.addSource('mic', this.micStream);
    }

    await this.setupPanel();
    this.attachTrackEnded();
    this.ticker = window.setInterval(() => this.emit(), 250);
    this.snapshot = this.buildSnapshot();
  }

  private failSystemAudio(): void {
    const message =
      'System audio could not be recorded in this browser. The video keeps recording without it.';
    this.systemAudioWarning = message;
    this.warn(message);
  }

  private async addSource(
    kind: AssetKind,
    stream: MediaStream,
    width?: number,
    height?: number,
  ): Promise<void> {
    const chosen = pickRecorderMimeType(kind, (mimeType) =>
      MediaRecorder.isTypeSupported(mimeType),
    );
    const video = kind === 'screen' || kind === 'webcam';
    const recorderOptions: MediaRecorderOptions = {};
    if (video) {
      const bitrate = kind === 'screen' ? this.options.videoBitsPerSecond : WEBCAM_BITRATE;
      recorderOptions.videoBitsPerSecond = bitrate;
    } else {
      recorderOptions.audioBitsPerSecond = this.options.audioBitsPerSecond;
    }
    if (chosen) recorderOptions.mimeType = chosen.mimeType;

    let recorder: MediaRecorder;
    try {
      recorder = new MediaRecorder(stream, recorderOptions);
    } catch {
      try {
        recorder = new MediaRecorder(stream);
      } catch (cause) {
        throw new RecorderError(
          'capture-failed',
          `${labelFor(kind)} cannot be recorded in this browser.`,
          { cause },
        );
      }
    }

    const mimeType = recorder.mimeType || chosen?.mimeType || (video ? 'video/webm' : 'audio/webm');
    const extension = extensionForMime(mimeType);
    const fileName = `${this.sessionId}-${kind}.${extension}`;
    const sink = await createMediaSink(
      fileName,
      {
        name: `${labelFor(kind)} recording`,
        mimeType,
        ...(kind === 'screen' ? { telemetryId: `${this.sessionId}-telemetry.json` } : {}),
      },
      (message) => this.warn(message),
    );

    let resolveStop: () => void = () => undefined;
    const stopPromise = new Promise<void>((resolve) => {
      resolveStop = resolve;
    });

    recorder.addEventListener('dataavailable', (event) => {
      if (event.data.size > 0) sink.write(event.data);
    });
    recorder.addEventListener('stop', () => resolveStop());
    recorder.addEventListener('error', () => {
      this.warn(`${labelFor(kind)} recording hit an encoder error.`);
      resolveStop();
    });

    this.sources.push({
      kind,
      recorder,
      sink,
      mimeType,
      fileName,
      ...(width && width > 0 ? { width } : {}),
      ...(height && height > 0 ? { height } : {}),
      stopPromise,
      resolveStop,
    });
  }

  private async setupPanel(): Promise<void> {
    if (!this.options.floatingPanel) return;
    const view = createControlPanel((action) => this.onPanelAction(action));
    this.panelView = view;
    view.update(this.buildPanelState());
    try {
      const panel = await mountFloatingPanel(view.element, {
        width: HUD_WIDTH,
        height: HUD_HEIGHT,
        collapsedWidth: HUD_COLLAPSED_WIDTH,
        collapsedHeight: HUD_COLLAPSED_HEIGHT,
        dotWidth: HUD_DOT_WIDTH,
        dotHeight: HUD_DOT_HEIGHT,
        onClose: () => this.onPanelClosed(),
      });
      this.panel = panel;
      this.panelMode = panel.mode;
      if (panel.mode === 'overlay') {
        if (panel.fallbackReason === 'tiled') {
          this.warn(
            'The compositor opened the floating panel as a tiled window. Controls stay in this tab; their position is logged so the editor can mask them.',
          );
        } else if (this.capabilities.documentPip) {
          this.warn('The floating panel could not open; controls stay in this tab.');
        }
      }
      if (this.surface === 'monitor') {
        // A full-monitor take would otherwise include the panel wherever it sits. Collapse to a
        // dot; when the platform clamps the PiP window to its minimum size, the HUD rect still
        // records the real bounds so the editor can mask it.
        this.setCollapsed(true);
        this.setCompact(true);
      }
      view.setWebcam(this.camStream);
      this.attachShortcuts();
    } catch {
      this.panelMode = 'none';
      view.destroy();
      this.panelView = null;
      this.warn('The floating controls could not be shown. Stop from the browser sharing bar.');
    }
  }

  // -------------------------------------------------------------- lifecycle

  startCountdown(): void {
    if (this.phase !== 'idle') return;
    this.phase = 'countdown';
    this.countdownStartedAt = performance.now();
    this.emit();
    if (this.options.countdownSeconds <= 0) {
      this.begin();
      return;
    }
    this.countdownTimer = window.setTimeout(() => {
      this.countdownTimer = null;
      this.begin();
    }, this.options.countdownSeconds * 1000);
  }

  private begin(): void {
    if (this.phase !== 'countdown') return;
    this.phase = 'recording';
    this.clock = beginClock(performance.now());
    this.startedAtEpoch = Date.now();
    this.attachUnloadGuard();
    this.startProvider();
    if (!this.options.telemetryProvider) this.startTabTelemetry();

    if (this.micStream) {
      this.micMeter = new MicLevelMeter(this.micStream, (level) => {
        this.panelView?.setLevel(level);
      });
      void this.micMeter.start();
    }

    let screenStarted = false;
    for (const source of this.sources) {
      try {
        source.recorder.start(CHUNK_MS);
        if (source.kind === 'screen') screenStarted = true;
      } catch {
        this.warn(`${labelFor(source.kind)} recording could not start.`);
        source.resolveStop();
      }
    }
    if (screenStarted) {
      this.readyDeferred.resolve();
    } else {
      this.readyDeferred.reject(
        new RecorderError('capture-failed', 'The screen recorder did not start.'),
      );
    }
    this.emit();
    if (!screenStarted) {
      void this.stop().catch(() => undefined);
    }
  }

  private startTabTelemetry(): void {
    if (this.tabTelemetry || !this.options.telemetry) return;
    if (this.phase !== 'recording' && this.phase !== 'paused') return;
    if (this.surface !== 'browser' && this.surface !== 'unknown') return;
    this.tabTelemetry = new TabTelemetryRecorder({
      getTime: () => elapsedSeconds(this.clock, performance.now()),
      isActive: () => this.phase === 'recording',
    });
    this.tabTelemetry.start();
  }

  stop(): Promise<RecordingResult | null> {
    if (this.phase === 'idle') {
      void this.cancel();
      return this.result;
    }
    if (this.phase === 'countdown') {
      void this.cancel();
      return this.result;
    }
    if (!this.finalizeStarted) {
      this.finalizeStarted = true;
      void this.finalize();
    }
    return this.result;
  }

  async cancel(): Promise<void> {
    if (this.phase === 'cancelled' || this.phase === 'stopped') return;
    if (this.finalizeStarted && this.phase === 'stopping') return;
    this.phase = 'cancelled';
    this.stopTicker();
    this.detachShortcuts();
    this.detachUnloadGuard();
    this.tabTelemetry?.stop();
    this.tabTelemetry = null;
    await this.stopProvider();
    this.micMeter?.stop();
    this.micMeter = null;
    this.destroyPanel();
    for (const source of this.sources) {
      if (source.recorder.state !== 'inactive') {
        try {
          source.recorder.stop();
        } catch {
          // Already stopped.
        }
      }
      source.resolveStop();
      await source.sink.abort();
    }
    this.cleanupStreams();
    this.emit();
    this.readyDeferred.reject(new RecorderError('cancelled', 'Recording was cancelled.'));
    this.settleResult(null);
  }

  private async finalize(): Promise<void> {
    if (this.phase !== 'recording' && this.phase !== 'paused') return;
    try {
      this.phase = 'stopping';
      this.emit();
      const framed = freezeClock(this.clock, performance.now());
      this.clock = framed.clock;
      const duration = framed.elapsed;
      this.stopTicker();
      this.detachShortcuts();
      this.detachUnloadGuard();
      this.sampleHud(duration);

      const tabEvents: TelemetryEvent[] = this.tabTelemetry?.stop() ?? [];
      this.tabTelemetry = null;
      const providerTrack = await this.stopProvider();
      this.micMeter?.stop();
      this.micMeter = null;

      const closed = await this.closeSources();
      this.cleanupStreams();
      this.destroyPanel();

      const screen = closed.find((entry) => entry.source.kind === 'screen');
      if (!screen || screen.asset.bytes === 0) {
        throw new RecorderError(
          'capture-failed',
          'The screen recording was empty. Check that the screen stayed shared and try again.',
        );
      }

      const telemetry = this.finalTelemetry(tabEvents, providerTrack);
      const telemetryFile = await this.saveTelemetry(telemetry);
      const result: RecordingResult = {
        id: this.sessionId,
        startedAt: this.startedAtEpoch,
        duration,
        surface: this.surface,
        panelMode: this.panelMode,
        screen: screen.asset,
        telemetry,
        ...(telemetryFile ? { telemetryFile } : {}),
        pipRects: this.panelMode === 'pip' ? pipRectsFromSamples(this.hud.samples) : [],
        warnings: [...this.warnings],
      };
      for (const entry of closed) {
        if (entry.source.kind === 'webcam') result.webcam = entry.asset;
        else if (entry.source.kind === 'mic') result.mic = entry.asset;
        else if (entry.source.kind === 'systemAudio') result.systemAudio = entry.asset;
      }

      this.phase = 'stopped';
      this.emit();
      this.settleResult(result);
    } catch (cause) {
      this.phase = 'cancelled';
      this.stopTicker();
      this.detachShortcuts();
      this.detachUnloadGuard();
      this.tabTelemetry?.stop();
      this.tabTelemetry = null;
      this.micMeter?.stop();
      this.micMeter = null;
      this.destroyPanel();
      for (const source of this.sources) {
        await source.sink.abort().catch(() => undefined);
      }
      this.cleanupStreams();
      this.emit();
      this.failResult(
        cause instanceof RecorderError
          ? cause
          : new RecorderError('capture-failed', 'The recording could not be finalized.', { cause }),
      );
    }
  }

  private async closeSources(): Promise<ClosedSource[]> {
    const duration = elapsedSeconds(this.clock, performance.now());
    const results = await Promise.allSettled(
      this.sources.map(async (source): Promise<ClosedSource> => {
        if (source.recorder.state !== 'inactive') {
          try {
            source.recorder.stop();
          } catch {
            // Falling through still flushes whatever is buffered.
          }
        }
        await waitForStop(source);
        const info = await source.sink.close();
        return {
          source,
          asset: {
            id: info.id,
            kind: source.kind,
            mimeType: source.mimeType,
            fileName: info.id,
            bytes: info.bytes,
            duration,
            stored: info.stored,
            ...(info.url ? { url: info.url } : {}),
            ...(source.width ? { width: source.width } : {}),
            ...(source.height ? { height: source.height } : {}),
          },
        };
      }),
    );

    // One failed source must not throw away a usable take: keep the assets that saved and report
    // the rest. A missing screen recording still fails in `finalize` because it is the main output.
    const closed: ClosedSource[] = [];
    for (let index = 0; index < results.length; index += 1) {
      const outcome = results[index];
      const source = this.sources[index];
      if (!outcome || !source) continue;
      if (outcome.status === 'fulfilled') {
        closed.push(outcome.value);
        continue;
      }
      const detail = outcome.reason instanceof Error ? outcome.reason.message.trim() : '';
      this.warn(
        detail
          ? `${labelFor(source.kind)} could not be saved. ${detail}`
          : `${labelFor(source.kind)} could not be saved.`,
      );
    }
    return closed;
  }

  // ---------------------------------------------------------------- controls

  pause(): void {
    if (this.phase !== 'recording') return;
    this.phase = 'paused';
    this.clock = pauseClock(this.clock, performance.now());
    for (const source of this.sources) {
      if (source.recorder.state === 'recording') {
        try {
          source.recorder.pause();
        } catch {
          // Ignore: the clock is still correct.
        }
      }
    }
    this.panelView?.setLevel(0);
    this.emit();
  }

  resume(): void {
    if (this.phase !== 'paused') return;
    this.clock = resumeClock(this.clock, performance.now());
    this.phase = 'recording';
    for (const source of this.sources) {
      if (source.recorder.state === 'paused') {
        try {
          source.recorder.resume();
        } catch {
          // Ignore: the clock is still correct.
        }
      }
    }
    this.emit();
  }

  togglePause(): boolean {
    if (this.phase === 'paused') {
      this.resume();
      return false;
    }
    if (this.phase === 'recording') {
      this.pause();
      return true;
    }
    return false;
  }

  setMicEnabled(enabled: boolean): void {
    if (!this.micStream) return;
    this.micEnabled = enabled;
    for (const track of this.micStream.getAudioTracks()) track.enabled = enabled;
    if (!enabled) this.panelView?.setLevel(0);
    this.emit();
  }

  setCamEnabled(enabled: boolean): void {
    if (!this.camStream) return;
    this.camEnabled = enabled;
    for (const track of this.camStream.getVideoTracks()) track.enabled = enabled;
    this.emit();
  }

  private onPanelAction(action: PanelAction): void {
    if (action === 'stop') {
      void this.stop().catch(() => undefined);
      return;
    }
    if (action === 'toggle-pause') {
      this.togglePause();
      return;
    }
    if (action === 'toggle-mic') {
      this.setMicEnabled(!this.micEnabled);
      return;
    }
    if (action === 'toggle-cam') {
      this.setCamEnabled(!this.camEnabled);
      return;
    }
    const collapsed = action === 'collapse';
    this.setCollapsed(collapsed);
    if (!collapsed) {
      this.setCompact(false);
    } else if (this.surface === 'monitor' && this.panelMode !== 'none') {
      this.setCompact(true);
    }
  }

  private onPanelClosed(): void {
    this.panel = null;
    if (this.phase === 'countdown') {
      void this.cancel();
      return;
    }
    if (this.phase === 'recording' || this.phase === 'paused') {
      void this.stop().catch(() => undefined);
    }
  }

  private setCollapsed(collapsed: boolean): void {
    this.collapsed = collapsed;
    this.panel?.setCollapsed(collapsed);
    this.panelView?.setCollapsed(collapsed);
  }

  private setCompact(compact: boolean): void {
    this.panel?.setCompact(compact);
    this.panelView?.setCompact(compact);
  }

  // --------------------------------------------------------------- telemetry

  private startProvider(): void {
    const provider = this.options.telemetryProvider;
    if (!provider) return;
    this.providerStarted = true;
    try {
      const pending = provider.start({
        surface: this.surface,
        startedAt: this.startedAtEpoch,
        width: this.captureWidth(),
        height: this.captureHeight(),
      });
      if (pending) {
        void pending.catch(() => {
          this.providerStarted = false;
          this.warn('Global telemetry could not start; using tab events instead.');
          this.startTabTelemetry();
        });
      }
    } catch {
      this.providerStarted = false;
      this.warn('Global telemetry could not start; using tab events instead.');
      this.startTabTelemetry();
    }
  }

  private async stopProvider(): Promise<TelemetryTrack | null> {
    const provider = this.options.telemetryProvider;
    if (!provider || !this.providerStarted) return null;
    this.providerStarted = false;
    try {
      return await provider.stop();
    } catch {
      this.warn('Global telemetry could not be stopped.');
      return null;
    }
  }

  private finalTelemetry(
    tabEvents: TelemetryEvent[],
    providerTrack: TelemetryTrack | null,
  ): TelemetryTrack {
    const hudRects = this.buildHudRects();
    if (providerTrack) {
      return { ...providerTrack, ...(hudRects ? { hudRects } : {}) };
    }
    const tabCapture = this.surface === 'browser' || this.surface === 'unknown';
    return buildTelemetryTrack({
      source: 'tab',
      width: this.captureWidth(),
      height: this.captureHeight(),
      events: tabCapture ? tabEvents : [],
      ...(hudRects ? { hudRects } : {}),
    });
  }

  private async saveTelemetry(
    track: TelemetryTrack,
  ): Promise<{ id: string; bytes: number } | undefined> {
    const id = `${this.sessionId}-telemetry.json`;
    try {
      const blob = new Blob([JSON.stringify(track)], { type: 'application/json' });
      const saved = await writeMediaFile(id, blob, (message) => this.warn(message));
      return { id, bytes: saved.bytes };
    } catch {
      this.warn('The telemetry file could not be saved.');
      return undefined;
    }
  }

  private buildHudRects(): TelemetryRect[] | undefined {
    const samples = this.hud.samples;
    if (samples.length === 0) return undefined;
    if (this.surface === 'browser') {
      const viewport = samples.filter((rect) => rect.space === 'viewport');
      if (viewport.length === 0) return undefined;
      return normalizeHudRects(viewport, {
        originX: 0,
        originY: 0,
        width: window.innerWidth,
        height: window.innerHeight,
      });
    }
    if (this.surface === 'monitor') {
      const screen = samples.filter((rect) => rect.space === 'screen');
      if (screen.length === 0) return undefined;
      return normalizeHudRects(screen, this.screenMapping());
    }
    return undefined;
  }

  private screenMapping(): HudRectMapping {
    const screen = window.screen as Screen & { availLeft?: number; availTop?: number };
    return {
      originX: screen.availLeft ?? 0,
      originY: screen.availTop ?? 0,
      width: screen.width || window.innerWidth || 1,
      height: screen.height || window.innerHeight || 1,
    };
  }

  private sampleHud(t: number): void {
    const panel = this.panel;
    const view = this.panelView;
    if (!panel || !view) return;

    if (panel.mode === 'pip') {
      const rect = panel.screenRect();
      const screen = window.screen as Screen & { availLeft?: number; availTop?: number };
      const geometry = {
        x: screen.availLeft ?? 0,
        y: screen.availTop ?? 0,
        width: screen.width || window.innerWidth || 1,
        height: screen.height || window.innerHeight || 1,
      };
      if (rect && !isTiledHudSize(rect) && isPlausibleHudRect(rect, geometry)) {
        this.hud.sample({
          t,
          x: rect.x,
          y: rect.y,
          w: rect.width,
          h: rect.height,
          space: 'screen',
          collapsed: this.collapsed,
        });
      }
      return;
    }

    const rect = panel.viewportRect();
    if (!rect) return;
    const space: HudRectSpace = this.surface === 'browser' ? 'viewport' : 'screen';
    this.hud.sample({
      t,
      x: space === 'viewport' ? rect.x : window.screenX + rect.x,
      y: space === 'viewport' ? rect.y : window.screenY + rect.y,
      w: rect.width,
      h: rect.height,
      space,
      collapsed: this.collapsed,
    });
  }

  private captureWidth(): number {
    if (this.display.width > 1) return this.display.width;
    return Math.max(1, Math.round((window.innerWidth || 1) * (window.devicePixelRatio || 1)));
  }

  private captureHeight(): number {
    if (this.display.height > 1) return this.display.height;
    return Math.max(1, Math.round((window.innerHeight || 1) * (window.devicePixelRatio || 1)));
  }

  // ------------------------------------------------------------------- view

  getSnapshot(): RecordingSnapshot {
    return this.snapshot;
  }

  subscribe(listener: (snapshot: RecordingSnapshot) => void): () => void {
    this.listeners.add(listener);
    listener(this.snapshot);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private buildSnapshot(): RecordingSnapshot {
    const now = performance.now();
    const countdown =
      this.phase === 'countdown'
        ? countdownRemaining(this.countdownStartedAt, now, this.options.countdownSeconds)
        : 0;
    const elapsed =
      this.phase === 'recording' || this.phase === 'paused' || this.phase === 'stopping'
        ? elapsedSeconds(this.clock, now)
        : 0;
    return {
      phase: this.phase,
      elapsed,
      countdown,
      surface: this.surface,
      panelMode: this.panelMode,
      micEnabled: this.micEnabled,
      camEnabled: this.camEnabled,
      hasMic: this.micStream !== null,
      hasWebcam: this.camStream !== null,
      warnings: [...this.warnings],
    };
  }

  private buildPanelState(): PanelState {
    const snapshot = this.buildSnapshot();
    return {
      phase: snapshot.phase,
      elapsed: snapshot.elapsed,
      countdown: snapshot.countdown,
      micEnabled: snapshot.micEnabled,
      camEnabled: snapshot.camEnabled,
      hasMic: snapshot.hasMic,
      hasWebcam: snapshot.hasWebcam,
      surface: snapshot.surface,
      audioWarning: this.systemAudioWarning,
    };
  }

  private emit(): void {
    this.snapshot = this.buildSnapshot();
    this.panelView?.update(this.buildPanelState());
    if (this.clock.startedAt !== null && this.phase !== 'stopped' && this.phase !== 'cancelled') {
      this.sampleHud(elapsedSeconds(this.clock, performance.now()));
    }
    for (const listener of this.listeners) listener(this.snapshot);
  }

  // ----------------------------------------------------------------- helpers

  private warn(message: string): void {
    if (!message || this.warnings.includes(message)) return;
    this.warnings.push(message);
  }

  private stopTicker(): void {
    if (this.ticker !== null) {
      window.clearInterval(this.ticker);
      this.ticker = null;
    }
    if (this.countdownTimer !== null) {
      window.clearTimeout(this.countdownTimer);
      this.countdownTimer = null;
    }
  }

  private attachTrackEnded(): void {
    this.display.videoTrack.addEventListener('ended', this.onTrackEnded);
    const audio =
      this.display.systemAudioTrack ?? this.systemAudioStream?.getAudioTracks()[0] ?? null;
    audio?.addEventListener('ended', this.onSystemAudioEnded);
  }

  private readonly onTrackEnded = (): void => {
    void this.stop().catch(() => undefined);
  };

  private readonly onSystemAudioEnded = (): void => {
    if (this.phase !== 'recording' && this.phase !== 'paused') return;
    const message =
      'System audio stopped before the take ended. The video keeps recording without it.';
    this.warn(message);
    this.systemAudioWarning = message;
    this.emit();
  };

  private attachShortcuts(): void {
    window.addEventListener('keydown', this.onShortcut, true);
    const doc = this.panel?.window?.document ?? null;
    if (doc) {
      doc.addEventListener('keydown', this.onShortcut as EventListener, true);
      this.shortcutDoc = doc;
    }
  }

  private detachShortcuts(): void {
    window.removeEventListener('keydown', this.onShortcut, true);
    if (this.shortcutDoc) {
      this.shortcutDoc.removeEventListener('keydown', this.onShortcut as EventListener, true);
      this.shortcutDoc = null;
    }
  }

  private readonly onShortcut = (event: KeyboardEvent): void => {
    if (!this.options.shortcuts) return;
    if (!(event.metaKey || event.ctrlKey) || !event.shiftKey) return;
    const target = event.target as HTMLElement | null;
    if (target?.closest?.('input, textarea, select, [contenteditable="true"]')) return;
    if (event.key === '.') {
      event.preventDefault();
      void this.stop().catch(() => undefined);
    } else if (event.key === ',') {
      event.preventDefault();
      this.togglePause();
    }
  };

  private readonly onUnload = (event: BeforeUnloadEvent): void => {
    event.preventDefault();
    event.returnValue = '';
  };

  private attachUnloadGuard(): void {
    window.addEventListener('beforeunload', this.onUnload);
  }

  private detachUnloadGuard(): void {
    window.removeEventListener('beforeunload', this.onUnload);
  }

  private cleanupStreams(): void {
    stopStream(this.screenStream);
    stopStream(this.systemStream);
    stopStream(this.systemAudioStream);
    stopStream(this.display.stream);
    stopStream(this.camStream);
    stopStream(this.micStream);
    this.display.videoTrack.removeEventListener('ended', this.onTrackEnded);
    const audio =
      this.display.systemAudioTrack ?? this.systemAudioStream?.getAudioTracks()[0] ?? null;
    audio?.removeEventListener('ended', this.onSystemAudioEnded);
    this.screenStream = null;
    this.systemStream = null;
  }

  private destroyPanel(): void {
    this.panel?.close();
    this.panel = null;
    this.panelView?.destroy();
    this.panelView = null;
  }

  private settleResult(result: RecordingResult | null): void {
    if (this.resultSettled) return;
    this.resultSettled = true;
    this.resultDeferred.resolve(result);
  }

  private failResult(error: unknown): void {
    if (this.resultSettled) return;
    this.resultSettled = true;
    this.resultDeferred.reject(error);
  }

  /** Abort preparation after a failure before the countdown starts. */
  async dispose(): Promise<void> {
    await this.cancel();
  }
}

export async function startRecording(options: RecordingOptions = {}): Promise<RecordingController> {
  const capabilities = detectRecorderCapabilities();
  if (!capabilities.canRecord) {
    throw new RecorderError(
      'unsupported',
      capabilities.errors[0] ?? 'Recording is not supported in this browser.',
    );
  }

  const resolved = resolveOptions(options);
  const display = await startDisplayCapture({
    // A selected loopback replaces display audio; asking for both would record the sound twice.
    includeSystemAudio: resolved.systemAudio && !resolved.systemAudioDeviceId,
    ...(resolved.preferSurface ? { preferSurface: resolved.preferSurface } : {}),
    frameRate: resolved.frameRate,
    includeSelfTab: resolved.includeSelfTab,
  });

  const warnings: string[] = [];
  let camStream: MediaStream | null = null;
  let micStream: MediaStream | null = null;
  let systemAudioStream: MediaStream | null = null;
  let systemAudioWarning: string | null = display.hasSystemAudio ? null : display.audioWarning;

  if (resolved.webcam) {
    if (!capabilities.webcam) {
      warnings.push('Camera capture is unavailable in this browser.');
    } else {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: cameraConstraints(resolved.camDeviceId),
          audio: false,
        });
        if (stream.getVideoTracks().length > 0) {
          camStream = stream;
        } else {
          stopStream(stream);
          warnings.push('No camera was available.');
        }
      } catch (cause) {
        warnings.push(deviceErrorMessage('camera', cause));
      }
    }
  }

  if (resolved.mic) {
    if (!capabilities.mic) {
      warnings.push('Microphone capture is unavailable in this browser.');
    } else {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          audio: microphoneConstraints(resolved.micDeviceId),
          video: false,
        });
        if (stream.getAudioTracks().length > 0) {
          micStream = stream;
        } else {
          stopStream(stream);
          warnings.push('No microphone was available.');
        }
      } catch (cause) {
        warnings.push(deviceErrorMessage('microphone', cause));
      }
    }
  }

  if (resolved.systemAudio) {
    // After a capture the browser usually reveals device labels, so any monitor/loopback input
    // is visible by now. Prefer the explicit pick, then the first loopback, and only then warn.
    const catalog = await listDevices();
    const plan = planSystemAudioFallback({
      requested: true,
      displayHasAudio: display.hasSystemAudio,
      ...(resolved.systemAudioDeviceId ? { selectedDeviceId: resolved.systemAudioDeviceId } : {}),
      loopbackDevices: catalog.systemAudio,
      displayMessage: display.audioWarning,
    });
    if (plan.deviceId) {
      const opened = await openSystemAudioInput(plan.deviceId);
      if (opened) {
        systemAudioStream = opened;
        if (plan.warning) warnings.push(plan.warning);
      } else {
        systemAudioWarning =
          plan.source === 'selected'
            ? `The selected system audio input “${plan.label ?? ''}” could not be opened. Pick another source in Recording settings.`
            : 'The loopback system audio input could not be opened. Pick another source in Recording settings.';
        warnings.push(systemAudioWarning);
      }
    } else if (plan.warning) {
      systemAudioWarning = plan.warning;
      warnings.push(plan.warning);
    }
  }

  const session = new RecordingSession({
    options: resolved,
    display,
    capabilities,
    camStream,
    micStream,
    systemAudioStream,
    systemAudioWarning,
    warnings,
    sessionId: makeSessionId(resolved.fileNamePrefix),
  });

  try {
    await session.prepare();
  } catch (cause) {
    await session.dispose();
    throw cause instanceof RecorderError
      ? cause
      : new RecorderError('capture-failed', 'The recording could not be prepared.', { cause });
  }

  session.startCountdown();
  return session;
}
