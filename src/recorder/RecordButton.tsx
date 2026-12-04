import { AlertTriangle, Check, Pause, Play, Settings2, Square, X } from 'lucide-react';
import { useCallback, useEffect, useId, useRef, useState } from 'react';
import {
  COMPANION_NOT_RUNNING_MESSAGE,
  type CompanionSettings,
  createCompanionTelemetryProvider,
  discoverCompanion,
  isAutoZoomEnabled,
  loadCompanionSettings,
  saveAutoZoomEnabled,
  saveCompanionSettings,
  testCompanionConnection,
} from '@/app/media/companion';
import { Badge, Button, IconButton, Select, Toggle } from '@/ui';
import { cn } from '@/ui/cn';
import { detectRecorderCapabilities, recordingBlockedMessage } from './capabilities';
import { type DeviceCatalog, listDevices } from './devices';
import { formatElapsed } from './recordingState';
import { startRecording } from './session';
import {
  describeSystemAudio,
  readSystemAudioEnvironment,
  type SystemAudioCapability,
} from './systemAudio';
import type { RecordingController, RecordingResult, RecordingSnapshot } from './types';

const EMPTY_DEVICES: DeviceCatalog = { cameras: [], microphones: [], systemAudio: [] };

const COUNTDOWN_OPTIONS = [
  { value: '0', label: 'No countdown' },
  { value: '3', label: '3 seconds' },
  { value: '5', label: '5 seconds' },
];

type ConnectionState =
  | { phase: 'idle' }
  | { phase: 'connecting' }
  | { phase: 'connected'; message: string }
  | { phase: 'missing'; message: string }
  | { phase: 'error'; message: string };

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 MB';
  const megabytes = bytes / (1024 * 1024);
  if (megabytes < 0.1) return '<0.1 MB';
  if (megabytes < 1000) return `${megabytes.toFixed(megabytes < 10 ? 1 : 0)} MB`;
  return `${(megabytes / 1024).toFixed(1)} GB`;
}

function resultBytes(result: RecordingResult): number {
  return (
    result.screen.bytes +
    (result.webcam?.bytes ?? 0) +
    (result.mic?.bytes ?? 0) +
    (result.systemAudio?.bytes ?? 0)
  );
}

export function RecordButton() {
  const [capabilities] = useState(detectRecorderCapabilities);
  const [catalog, setCatalog] = useState<DeviceCatalog>(EMPTY_DEVICES);
  const [camera, setCamera] = useState('off');
  const [microphone, setMicrophone] = useState('');
  const [systemAudio, setSystemAudio] = useState(true);
  const [systemAudioSource, setSystemAudioSource] = useState('');
  const [telemetry, setTelemetry] = useState(true);
  const [includeSelfTab, setIncludeSelfTab] = useState(false);
  const [countdown, setCountdown] = useState(3);
  const [companion, setCompanion] = useState<CompanionSettings>(loadCompanionSettings);
  const [autoZoom, setAutoZoom] = useState(isAutoZoomEnabled);
  const [connection, setConnection] = useState<ConnectionState>({ phase: 'idle' });
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [starting, setStarting] = useState(false);
  const [snapshot, setSnapshot] = useState<RecordingSnapshot | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [warning, setWarning] = useState<string | null>(null);
  const [saved, setSaved] = useState<RecordingResult | null>(null);

  const controller = useRef<RecordingController | null>(null);
  const unsubscribe = useRef<(() => void) | null>(null);
  const root = useRef<HTMLDivElement | null>(null);
  const settingsButton = useRef<HTMLButtonElement | null>(null);
  const settingsPanel = useRef<HTMLDivElement | null>(null);
  const companionRef = useRef(companion);
  companionRef.current = companion;
  const connectionRef = useRef(connection);
  connectionRef.current = connection;
  const settingsPanelId = `rec-settings-${useId()}`;

  const refreshDevices = useCallback(async () => {
    setCatalog(await listDevices());
  }, []);

  useEffect(() => {
    if (!settingsOpen) return;
    requestAnimationFrame(() => settingsPanel.current?.focus({ preventScroll: true }));
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target;
      if (!(target instanceof Element)) return;
      if (root.current?.contains(target)) return;
      // Select menus portal to <body>; pointer events inside them still belong to this panel.
      if (target.closest('[role="listbox"]')) return;
      setSettingsOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.stopPropagation();
      setSettingsOpen(false);
      settingsButton.current?.focus({ preventScroll: true });
    };
    window.addEventListener('pointerdown', onPointerDown, true);
    document.addEventListener('keydown', onKeyDown, true);
    return () => {
      window.removeEventListener('pointerdown', onPointerDown, true);
      document.removeEventListener('keydown', onKeyDown, true);
    };
  }, [settingsOpen]);

  useEffect(() => {
    const media = navigator.mediaDevices;
    if (!media) return;
    void refreshDevices();
    const onChange = () => void refreshDevices();
    media.addEventListener('devicechange', onChange);
    return () => media.removeEventListener('devicechange', onChange);
  }, [refreshDevices]);

  // Auto-pair: the companion answers /pair on its loopback port, so ezdit can
  // pick up the token without asking the user to copy it. Probe on mount, on
  // focus/visibility and when the settings open; keep a slow refresh only after
  // the companion has been detected, and pause during a recording.
  useEffect(() => {
    if (snapshot) return;
    let cancelled = false;
    let timer: number | undefined;
    let probing = false;
    let interacted = settingsOpen;

    const schedule = (delay: number) => {
      if (cancelled) return;
      if (timer !== undefined) window.clearTimeout(timer);
      timer = window.setTimeout(() => void probe(), delay);
    };

    const probe = async () => {
      if (cancelled) return;
      if (probing) {
        schedule(500);
        return;
      }
      // Local-network permission prompts are tied to user activation. Wait for
      // the first click/key press instead of surprising people on page load.
      const activation = navigator.userActivation;
      if (activation && !activation.hasBeenActive) return;
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') {
        schedule(20_000);
        return;
      }

      probing = true;
      try {
        const found = await discoverCompanion();
        if (cancelled) return;
        const current = companionRef.current;

        if (found) {
          const tokenChanged = found.token !== current.token.trim();
          const shouldEnable = current.enabled || !current.token.trim();
          const next = { enabled: shouldEnable, token: found.token };
          if (tokenChanged || next.enabled !== current.enabled) {
            companionRef.current = next;
            setCompanion(next);
            saveCompanionSettings(next);
          }
          if (shouldEnable && (tokenChanged || connectionRef.current.phase !== 'connected')) {
            setConnection({ phase: 'connecting' });
            void testCompanionConnection({ token: found.token, url: found.url }).then((result) => {
              if (cancelled) return;
              setConnection(
                result.ok
                  ? { phase: 'connected', message: result.message }
                  : { phase: 'error', message: result.message },
              );
            });
          } else if (!shouldEnable) {
            setConnection({ phase: 'idle' });
          }
          schedule(20_000);
        } else {
          setConnection({
            phase: 'missing',
            message: COMPANION_NOT_RUNNING_MESSAGE,
          });
          if (companionRef.current.enabled) schedule(20_000);
        }
      } finally {
        probing = false;
      }
    };

    const kick = () => {
      interacted = true;
      schedule(0);
    };
    const onWindowEvent = () => {
      if (interacted) schedule(0);
    };
    window.addEventListener('focus', onWindowEvent);
    window.addEventListener('pointerdown', kick, { once: true });
    window.addEventListener('keydown', kick, { once: true });
    document.addEventListener('visibilitychange', onWindowEvent);
    if (settingsOpen) schedule(0);

    return () => {
      cancelled = true;
      window.removeEventListener('focus', onWindowEvent);
      window.removeEventListener('pointerdown', kick);
      window.removeEventListener('keydown', kick);
      document.removeEventListener('visibilitychange', onWindowEvent);
      if (timer !== undefined) window.clearTimeout(timer);
    };
  }, [snapshot, settingsOpen]);

  useEffect(() => {
    if (!saved) return;
    const timer = window.setTimeout(() => setSaved(null), 8000);
    return () => window.clearTimeout(timer);
  }, [saved]);

  useEffect(() => {
    return () => {
      unsubscribe.current?.();
      unsubscribe.current = null;
      const active = controller.current;
      controller.current = null;
      if (active) void active.cancel().catch(() => undefined);
    };
  }, []);

  const updateCompanion = (patch: Partial<CompanionSettings>) => {
    const next = { ...companion, ...patch };
    setCompanion(next);
    saveCompanionSettings(next);
    if (patch.enabled !== undefined || patch.token !== undefined) {
      setConnection({ phase: 'idle' });
    }
  };

  const updateAutoZoom = (enabled: boolean) => {
    setAutoZoom(enabled);
    saveAutoZoomEnabled(enabled);
  };

  const start = async () => {
    if (starting || snapshot) return;
    let companionToken = companion.token.trim();
    if (companion.enabled && !companionToken) {
      const found = await discoverCompanion();
      if (found) {
        companionToken = found.token;
        const next = { enabled: true, token: found.token };
        setCompanion(next);
        saveCompanionSettings(next);
      }
    }
    if (companion.enabled && !companionToken) {
      setSettingsOpen(true);
      setConnection({ phase: 'missing', message: COMPANION_NOT_RUNNING_MESSAGE });
      setError(COMPANION_NOT_RUNNING_MESSAGE);
      return;
    }
    setStarting(true);
    setSettingsOpen(false);
    setError(null);
    setWarning(null);
    setSaved(null);
    try {
      const telemetryProvider =
        companion.enabled && companionToken
          ? createCompanionTelemetryProvider({ token: companionToken })
          : undefined;
      const instance = await startRecording({
        webcam: camera !== 'off',
        ...(camera !== 'off' && camera !== '' ? { camDeviceId: camera } : {}),
        mic: microphone !== 'off',
        ...(microphone !== 'off' && microphone !== '' ? { micDeviceId: microphone } : {}),
        systemAudio,
        ...(systemAudio && systemAudioSource ? { systemAudioDeviceId: systemAudioSource } : {}),
        telemetry,
        includeSelfTab,
        countdownSeconds: countdown,
        ...(telemetryProvider ? { telemetryProvider } : {}),
      });
      controller.current = instance;
      unsubscribe.current?.();
      unsubscribe.current = instance.subscribe((next) => setSnapshot(next));
      const initial = instance.getSnapshot();
      setSnapshot(initial);
      if (initial.warnings.length > 0) setWarning(initial.warnings[0] ?? null);
      void refreshDevices();

      void instance.result
        .then((result) => {
          if (!result) return;
          setSaved(result);
          if (result.warnings.length > 0) setWarning(result.warnings[0] ?? null);
          window.dispatchEvent(new CustomEvent('ezdit:recording', { detail: result }));
        })
        .catch((cause: unknown) => {
          setError(cause instanceof Error ? cause.message : 'The recording could not be saved.');
        })
        .finally(() => {
          unsubscribe.current?.();
          unsubscribe.current = null;
          controller.current = null;
          setSnapshot(null);
        });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Recording could not start.');
    } finally {
      setStarting(false);
    }
  };

  const stop = () => {
    void controller.current?.stop().catch(() => undefined);
  };

  const togglePause = () => {
    controller.current?.togglePause();
  };

  const cancel = () => {
    const active = controller.current;
    if (!active) return;
    void active.cancel().catch(() => undefined);
  };

  const blocked = recordingBlockedMessage(capabilities);
  const audioInfo: SystemAudioCapability = describeSystemAudio({
    ...readSystemAudioEnvironment(catalog.systemAudio.length),
  });
  const active = snapshot !== null;
  const paused = snapshot?.phase === 'paused';
  const counting = snapshot?.phase === 'countdown';

  const cameraOptions = [
    { value: 'off', label: 'Off' },
    { value: '', label: 'Default camera' },
    ...catalog.cameras
      .filter((device) => device.id !== '' && device.id !== 'default')
      .map((device) => ({ value: device.id, label: device.label })),
  ];

  const microphoneOptions = [
    { value: 'off', label: 'Off' },
    { value: '', label: 'Default microphone' },
    ...catalog.microphones
      .filter((device) => device.id !== '' && device.id !== 'default')
      .map((device) => ({ value: device.id, label: device.label })),
  ];

  const systemAudioOptions = [
    { value: '', label: 'From shared screen/tab' },
    ...catalog.systemAudio
      .filter((device) => device.id !== '')
      .map((device) => ({ value: device.id, label: device.label })),
  ];

  return (
    <div ref={root} className="relative flex items-center gap-1.5">
      {saved ? (
        <Badge tone="success" icon={<Check />} className="hidden sm:inline-flex">
          Saved {formatElapsed(saved.duration)} · {formatBytes(resultBytes(saved))}
        </Badge>
      ) : null}

      {active && snapshot ? (
        <fieldset className="m-0 flex h-8 min-w-0 items-center gap-2 rounded-sm border border-line-strong bg-panel-raised p-0 pr-1 pl-2.5">
          <legend className="sr-only">
            {paused ? 'Recording paused' : 'Recording in progress'}
          </legend>
          <span
            className={cn(
              'size-1.5 shrink-0 rounded-full',
              paused ? 'bg-warning' : counting ? 'bg-accent' : 'bg-danger',
              !paused && !counting && 'motion-safe:animate-pulse',
            )}
            aria-hidden
          />
          <span
            className={cn(
              'text-[10px] font-semibold uppercase leading-3 tracking-[0.08em]',
              paused ? 'text-warning' : counting ? 'text-muted' : 'text-danger-ink',
            )}
          >
            {counting ? 'Ready' : paused ? 'Pause' : 'REC'}
          </span>
          <span className="min-w-8 font-mono text-xs leading-4 tabular-nums text-ink">
            {counting ? String(snapshot.countdown) : formatElapsed(snapshot.elapsed)}
          </span>
          <span className="mx-0.5 h-4 w-px bg-line" aria-hidden />
          <IconButton
            label={paused ? 'Resume recording' : 'Pause recording'}
            tooltip={paused ? 'Resume recording' : 'Pause recording'}
            size="sm"
            onClick={togglePause}
            disabled={counting}
          >
            {paused ? <Play className="size-3.5" /> : <Pause className="size-3.5" />}
          </IconButton>
          <IconButton
            label="Stop recording"
            tooltip="Stop recording (⌘/Ctrl+Shift+.)"
            size="sm"
            className="text-danger-ink hover:bg-danger-soft hover:text-danger-ink"
            onClick={stop}
          >
            <Square className="size-3.5 fill-current" />
          </IconButton>
        </fieldset>
      ) : (
        <div className="flex items-center gap-1">
          <Button
            size="sm"
            variant="secondary"
            onClick={start}
            disabled={starting || blocked !== null}
            title={blocked ?? 'Record the screen, camera and microphone'}
            leading={
              <span
                className={cn(
                  'size-1.5 rounded-full bg-danger',
                  starting && 'motion-safe:animate-pulse',
                )}
                aria-hidden
              />
            }
          >
            {starting ? 'Starting…' : 'REC'}
          </Button>
          <button
            ref={settingsButton}
            type="button"
            aria-label="Recording settings"
            aria-expanded={settingsOpen}
            aria-haspopup="dialog"
            aria-controls={settingsOpen ? settingsPanelId : undefined}
            title="Recording settings"
            disabled={starting}
            onClick={() => setSettingsOpen((open) => !open)}
            className="inline-flex size-7 shrink-0 items-center justify-center rounded-sm border border-transparent text-muted outline-none transition-colors duration-[140ms] hover:bg-raised hover:text-ink focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2 focus-visible:ring-offset-canvas disabled:pointer-events-none disabled:opacity-40 [&_svg]:size-3.5"
          >
            <Settings2 />
          </button>
        </div>
      )}

      {settingsOpen && !active ? (
        <div
          ref={settingsPanel}
          id={settingsPanelId}
          role="dialog"
          aria-label="Recording settings"
          tabIndex={-1}
          className="absolute top-9 right-0 z-50 max-h-[calc(100dvh-60px)] w-[284px] max-w-[calc(100vw-16px)] animate-pop-in overflow-y-auto rounded-md border border-line-strong bg-panel-raised p-3 text-ink shadow-popover outline-none"
        >
          <div className="space-y-3">
            <div className="space-y-1.5">
              <p className="text-[10px] font-semibold uppercase leading-3 tracking-[0.08em] text-faint">
                Capture
              </p>
              <div className="flex items-center justify-between gap-3">
                <span className="text-[11px] text-muted">Camera</span>
                <Select
                  aria-label="Recording camera"
                  className="w-[152px]"
                  value={camera}
                  options={cameraOptions}
                  onValueChange={setCamera}
                />
              </div>
              <div className="flex items-center justify-between gap-3">
                <span className="text-[11px] text-muted">Microphone</span>
                <Select
                  aria-label="Recording microphone"
                  className="w-[152px]"
                  value={microphone}
                  options={microphoneOptions}
                  onValueChange={setMicrophone}
                />
              </div>
            </div>

            <div className="h-px bg-line" />

            <div className="space-y-2.5">
              <Toggle
                label="System audio"
                description="Include the sound playing on this device."
                checked={systemAudio}
                onCheckedChange={setSystemAudio}
              />
              {systemAudio && catalog.systemAudio.length > 0 ? (
                <div className="flex items-center justify-between gap-3">
                  <span className="text-[11px] text-muted">System audio source</span>
                  <Select
                    aria-label="System audio source"
                    className="w-[152px]"
                    value={systemAudioSource}
                    options={systemAudioOptions}
                    onValueChange={setSystemAudioSource}
                  />
                </div>
              ) : null}
              {systemAudio ? (
                <div className="space-y-1">
                  <p className="text-[10.5px] leading-4 text-faint">{audioInfo.message}</p>
                  {audioInfo.setup && catalog.systemAudio.length === 0 ? (
                    <p className="whitespace-pre-line overflow-x-auto rounded-xs border border-line bg-sunken px-2 py-1.5 font-mono text-[9.5px] leading-4 text-muted">
                      {audioInfo.setup}
                    </p>
                  ) : null}
                </div>
              ) : null}
              <Toggle
                label="Cursor & clicks"
                description="Capture pointer telemetry from this tab."
                checked={telemetry}
                onCheckedChange={setTelemetry}
              />
              <Toggle
                label="Include this tab"
                description="Allow this tab as a capture target."
                checked={includeSelfTab}
                onCheckedChange={setIncludeSelfTab}
              />
            </div>

            <div className="h-px bg-line" />

            <div className="space-y-2.5">
              <p className="text-[10px] font-semibold uppercase leading-3 tracking-[0.08em] text-faint">
                Desktop mouse
              </p>
              <Toggle
                label="Use desktop companion"
                description="Auto-detects ezdit-companion when it is running."
                checked={companion.enabled}
                onCheckedChange={(enabled) => updateCompanion({ enabled })}
              />
              <div className="space-y-1">
                {connection.phase === 'connecting' ? (
                  <p role="status" className="text-[10.5px] leading-4 text-muted">
                    Detecting the companion…
                  </p>
                ) : null}
                {connection.phase === 'connected' ? (
                  <p role="status" className="text-[10.5px] leading-4 text-success">
                    {connection.message}
                  </p>
                ) : null}
                {connection.phase === 'missing' ? (
                  <p role="status" className="text-[10.5px] leading-4 text-muted">
                    {connection.message}
                  </p>
                ) : null}
                {connection.phase === 'error' ? (
                  <p role="alert" className="text-[10.5px] leading-4 text-danger-ink">
                    {connection.message}
                  </p>
                ) : null}
              </div>
              <p className="text-[10.5px] leading-4 text-faint">
                Open{' '}
                <code className="rounded-xs bg-sunken px-1 py-0.5 font-mono text-[10px] text-muted">
                  ezdit-companion
                </code>{' '}
                from your app menu and ezdit detects it automatically. If the browser asks for local
                network access, allow it so ezdit can reach the loopback companion. On Wayland, add
                your user to the{' '}
                <code className="rounded-xs bg-sunken px-1 py-0.5 font-mono text-[10px] text-muted">
                  input
                </code>{' '}
                group and keep the cursor visible so vision can place clicks.
              </p>
            </div>

            <div className="h-px bg-line" />

            <div className="space-y-2.5">
              <div className="flex items-center justify-between gap-3">
                <span className="text-[11px] text-muted">Countdown</span>
                <Select
                  aria-label="Recording countdown"
                  className="w-[152px]"
                  value={String(countdown)}
                  options={COUNTDOWN_OPTIONS}
                  onValueChange={(value) => setCountdown(Number(value))}
                />
              </div>
              <Toggle
                label="Auto-zoom after recording"
                description="Add zoom blocks from the recorded clicks."
                checked={autoZoom}
                onCheckedChange={updateAutoZoom}
              />
            </div>

            <div className="space-y-1 border-t border-line pt-2 text-[10.5px] leading-4 text-faint">
              <p>
                {capabilities.panel === 'pip'
                  ? 'The HUD floats in a compact separate window, so tab and window captures do not include it. A full-screen capture may include it; the editor masks the recorded HUD rect.'
                  : 'Floating controls are unavailable here; the HUD stays in this tab and can appear in a tab capture. Its position is still logged for masking.'}
              </p>
              <p>
                Stop with ⌘/Ctrl+Shift+., pause with ⌘/Ctrl+Shift+,. Shortcuts work while this tab
                or the HUD has focus.
              </p>
              {blocked ? <p className="text-danger-ink">{blocked}</p> : null}
              {capabilities.errors.length === 0 && catalog.cameras.length === 0 ? (
                <p>Device names appear after you allow access once.</p>
              ) : null}
            </div>
          </div>
        </div>
      ) : null}

      {counting && snapshot ? (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Recording countdown"
          className="fixed inset-0 z-[70] grid place-items-center bg-scrim/80 backdrop-blur-sm"
        >
          <div className="flex flex-col items-center gap-6">
            <div className="relative grid size-36 place-items-center">
              <span className="absolute inset-0 rounded-full border border-accent/30" />
              <span className="absolute inset-5 rounded-full border border-line-strong bg-panel-raised" />
              <span className="relative font-mono text-6xl font-[560] tracking-tight tabular-nums text-bone">
                {snapshot.countdown > 0 ? snapshot.countdown : 'GO'}
              </span>
            </div>
            <p className="text-[10px] font-semibold uppercase tracking-[0.28em] text-muted">
              Get ready to record
            </p>
            <Button variant="secondary" size="sm" onClick={cancel}>
              Cancel
            </Button>
          </div>
        </div>
      ) : null}

      {error ? (
        <div
          role="alert"
          className="fixed bottom-6 left-1/2 z-[75] flex max-w-[min(92vw,560px)] -translate-x-1/2 items-start gap-2 rounded-md border border-danger/30 bg-panel-raised px-3 py-2 text-[11px] leading-4 text-danger-ink shadow-toast"
        >
          <AlertTriangle className="mt-0.5 size-3.5 shrink-0 text-danger" />
          <span className="min-w-0 flex-1">{error}</span>
          <button
            type="button"
            onClick={() => setError(null)}
            aria-label="Dismiss error"
            className="rounded-xs p-0.5 text-danger-ink/70 outline-none transition-colors hover:bg-danger-soft hover:text-danger-ink focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2 focus-visible:ring-offset-panel-raised"
          >
            <X className="size-3" />
          </button>
        </div>
      ) : null}

      {!error && warning ? (
        <div
          role="status"
          className="fixed bottom-6 left-1/2 z-[74] flex max-w-[min(92vw,560px)] -translate-x-1/2 items-start gap-2 rounded-md border border-warning/30 bg-panel-raised px-3 py-2 text-[11px] leading-4 text-warning shadow-toast"
        >
          <AlertTriangle className="mt-0.5 size-3.5 shrink-0 text-warning" />
          <span className="min-w-0 flex-1">{warning}</span>
          <button
            type="button"
            onClick={() => setWarning(null)}
            aria-label="Dismiss warning"
            className="rounded-xs p-0.5 text-warning/70 outline-none transition-colors hover:bg-warning-soft hover:text-warning focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2 focus-visible:ring-offset-panel-raised"
          >
            <X className="size-3" />
          </button>
        </div>
      ) : null}
    </div>
  );
}
