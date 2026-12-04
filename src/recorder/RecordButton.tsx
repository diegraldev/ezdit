import { AlertTriangle, Check, CircleStop, Disc3, Pause, Play, Settings2, X } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Button } from '@/ui/Button';
import { cn } from '@/ui/cn';
import { detectRecorderCapabilities, recordingBlockedMessage } from './capabilities';
import { type DeviceCatalog, listDevices } from './devices';
import { formatElapsed } from './recordingState';
import { startRecording } from './session';
import type { RecordingController, RecordingResult, RecordingSnapshot } from './types';

const EMPTY_DEVICES: DeviceCatalog = { cameras: [], microphones: [] };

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
  const [telemetry, setTelemetry] = useState(true);
  const [includeSelfTab, setIncludeSelfTab] = useState(false);
  const [countdown, setCountdown] = useState(3);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [starting, setStarting] = useState(false);
  const [snapshot, setSnapshot] = useState<RecordingSnapshot | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [warning, setWarning] = useState<string | null>(null);
  const [saved, setSaved] = useState<RecordingResult | null>(null);

  const controller = useRef<RecordingController | null>(null);
  const unsubscribe = useRef<(() => void) | null>(null);
  const root = useRef<HTMLDivElement | null>(null);

  const refreshDevices = useCallback(async () => {
    setCatalog(await listDevices());
  }, []);

  useEffect(() => {
    const media = navigator.mediaDevices;
    if (!media) return;
    void refreshDevices();
    const onChange = () => void refreshDevices();
    media.addEventListener('devicechange', onChange);
    return () => media.removeEventListener('devicechange', onChange);
  }, [refreshDevices]);

  useEffect(() => {
    if (!settingsOpen) return;
    const onPointerDown = (event: PointerEvent) => {
      if (!root.current?.contains(event.target as Node)) setSettingsOpen(false);
    };
    window.addEventListener('pointerdown', onPointerDown, true);
    return () => window.removeEventListener('pointerdown', onPointerDown, true);
  }, [settingsOpen]);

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

  const start = async () => {
    if (starting || snapshot) return;
    setStarting(true);
    setSettingsOpen(false);
    setError(null);
    setWarning(null);
    setSaved(null);
    try {
      const instance = await startRecording({
        webcam: camera !== 'off',
        ...(camera !== 'off' && camera !== '' ? { camDeviceId: camera } : {}),
        mic: microphone !== 'off',
        ...(microphone !== 'off' && microphone !== '' ? { micDeviceId: microphone } : {}),
        systemAudio,
        telemetry,
        includeSelfTab,
        countdownSeconds: countdown,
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
  const active = snapshot !== null;
  const paused = snapshot?.phase === 'paused';
  const counting = snapshot?.phase === 'countdown';

  const cameraOptions = [
    { id: 'off', label: 'Off' },
    { id: '', label: 'Default camera' },
    ...catalog.cameras
      .filter((device) => device.id !== '' && device.id !== 'default')
      .map((device) => ({ ...device })),
  ];

  const microphoneOptions = [
    { id: 'off', label: 'Off' },
    { id: '', label: 'Default microphone' },
    ...catalog.microphones
      .filter((device) => device.id !== '' && device.id !== 'default')
      .map((device) => ({ ...device })),
  ];

  return (
    <div ref={root} className="relative flex items-center gap-1.5">
      {saved ? (
        <span className="hidden items-center gap-1 rounded-md border border-emerald-400/20 bg-emerald-400/10 px-2 py-1 text-[10px] font-medium text-emerald-300 sm:flex">
          <Check className="size-3" />
          Saved {formatElapsed(saved.duration)} · {formatBytes(resultBytes(saved))}
        </span>
      ) : null}

      {active && snapshot ? (
        <div className="flex items-center gap-1.5">
          <span
            className={cn(
              'flex items-center gap-1.5 rounded-md border px-2 py-1 font-mono text-[11px] font-medium tabular-nums',
              paused
                ? 'border-amber-400/25 bg-amber-400/10 text-amber-300'
                : 'border-red-400/20 bg-red-500/10 text-red-300',
            )}
            title={
              paused
                ? 'Paused — the timer and the recording are frozen'
                : 'Recording — the timer excludes paused time'
            }
          >
            <span
              className={cn(
                'size-1.5 rounded-full',
                paused ? 'bg-amber-400' : 'animate-pulse bg-red-400',
              )}
            />
            {formatElapsed(snapshot.elapsed)}
          </span>
          <Button
            size="sm"
            variant="ghost"
            onClick={togglePause}
            title={paused ? 'Resume recording' : 'Pause recording'}
            aria-label={paused ? 'Resume recording' : 'Pause recording'}
          >
            {paused ? <Play className="size-3.5" /> : <Pause className="size-3.5" />}
          </Button>
          <Button size="sm" variant="danger" onClick={stop} title="Stop recording (⌘/Ctrl+Shift+.)">
            <CircleStop className="size-3.5" />
            Stop
          </Button>
        </div>
      ) : (
        <div className="flex items-center gap-1">
          <Button
            size="sm"
            variant="subtle"
            onClick={start}
            disabled={starting || blocked !== null}
            title={blocked ?? 'Record the screen, camera and microphone'}
          >
            <Disc3 className={cn('size-3.5 text-red-400', starting && 'animate-pulse')} />
            {starting ? 'Starting…' : 'Record'}
          </Button>
          <Button
            size="sm"
            variant="ghost"
            onClick={() => setSettingsOpen((open) => !open)}
            aria-expanded={settingsOpen}
            aria-label="Recording settings"
            title="Recording settings"
            disabled={starting}
          >
            <Settings2 className="size-3.5" />
          </Button>
        </div>
      )}

      {settingsOpen && !active ? (
        <div
          role="dialog"
          aria-label="Recording settings"
          className="absolute right-0 top-9 z-50 w-[284px] rounded-xl border border-white/10 bg-[#0a0f15]/95 p-2.5 shadow-[0_24px_70px_-16px_rgba(0,0,0,0.9)] backdrop-blur-xl"
        >
          <div className="flex flex-col gap-1.5">
            <label className="flex items-center justify-between gap-3 rounded-lg px-1.5 py-1 text-[11px] text-zinc-400">
              <span>Camera</span>
              <select
                value={camera}
                onChange={(event) => setCamera(event.target.value)}
                className="h-7 w-[150px] rounded-md border border-white/10 bg-[#0d131a] px-2 text-[11px] text-zinc-200 [color-scheme:dark] focus:border-emerald-400/50 focus:outline-none"
              >
                {cameraOptions.map((option) => (
                  <option key={`camera-${option.id || 'default'}`} value={option.id}>
                    {option.label}
                  </option>
                ))}
              </select>
            </label>

            <label className="flex items-center justify-between gap-3 rounded-lg px-1.5 py-1 text-[11px] text-zinc-400">
              <span>Microphone</span>
              <select
                value={microphone}
                onChange={(event) => setMicrophone(event.target.value)}
                className="h-7 w-[150px] rounded-md border border-white/10 bg-[#0d131a] px-2 text-[11px] text-zinc-200 [color-scheme:dark] focus:border-emerald-400/50 focus:outline-none"
              >
                {microphoneOptions.map((option) => (
                  <option key={`mic-${option.id || 'default'}`} value={option.id}>
                    {option.label}
                  </option>
                ))}
              </select>
            </label>

            <label
              htmlFor="rec-system-audio"
              className="flex cursor-pointer items-center justify-between gap-3 rounded-lg px-1.5 py-1 text-[11px] text-zinc-400"
            >
              <span>System audio</span>
              <input
                id="rec-system-audio"
                type="checkbox"
                checked={systemAudio}
                onChange={(event) => setSystemAudio(event.target.checked)}
                className="size-3.5 accent-emerald-400"
              />
            </label>

            <label
              htmlFor="rec-telemetry"
              className="flex cursor-pointer items-center justify-between gap-3 rounded-lg px-1.5 py-1 text-[11px] text-zinc-400"
            >
              <span>
                Cursor &amp; clicks
                <span className="ml-1 text-[10px] text-zinc-600">this tab</span>
              </span>
              <input
                id="rec-telemetry"
                type="checkbox"
                checked={telemetry}
                onChange={(event) => setTelemetry(event.target.checked)}
                className="size-3.5 accent-emerald-400"
              />
            </label>

            <label
              htmlFor="rec-self-tab"
              className="flex cursor-pointer items-center justify-between gap-3 rounded-lg px-1.5 py-1 text-[11px] text-zinc-400"
            >
              <span>
                Include this tab
                <span className="ml-1 text-[10px] text-zinc-600">for telemetry</span>
              </span>
              <input
                id="rec-self-tab"
                type="checkbox"
                checked={includeSelfTab}
                onChange={(event) => setIncludeSelfTab(event.target.checked)}
                className="size-3.5 accent-emerald-400"
              />
            </label>

            <label className="flex items-center justify-between gap-3 rounded-lg px-1.5 py-1 text-[11px] text-zinc-400">
              <span>Countdown</span>
              <select
                value={String(countdown)}
                onChange={(event) => setCountdown(Number(event.target.value))}
                className="h-7 w-[150px] rounded-md border border-white/10 bg-[#0d131a] px-2 text-[11px] text-zinc-200 [color-scheme:dark] focus:border-emerald-400/50 focus:outline-none"
              >
                <option value="0">No countdown</option>
                <option value="3">3 seconds</option>
                <option value="5">5 seconds</option>
              </select>
            </label>
          </div>

          <div className="mt-2 space-y-1.5 border-t border-white/5 px-1.5 pt-2 text-[10px] leading-relaxed text-zinc-500">
            <p>
              {capabilities.panel === 'pip'
                ? 'The floating panel stays above other apps and is kept out of the capture on Windows. Full-screen takes shrink it to a dot.'
                : 'Floating controls are unavailable here; the panel stays in this tab and can appear in the capture.'}
            </p>
            <p>
              Stop with ⌘/Ctrl+Shift+., pause with ⌘/Ctrl+Shift+,. The shortcut works while this tab
              or the floating panel has focus.
            </p>
            {blocked ? <p className="text-red-400">{blocked}</p> : null}
            {capabilities.errors.length === 0 && catalog.cameras.length === 0 ? (
              <p>Device names appear after you allow access once.</p>
            ) : null}
          </div>
        </div>
      ) : null}

      {counting && snapshot ? (
        <div
          role="dialog"
          aria-label="Recording countdown"
          className="fixed inset-0 z-[70] grid place-items-center bg-[#04060a]/75 backdrop-blur-md"
        >
          <div className="flex flex-col items-center gap-6">
            <div className="relative grid size-36 place-items-center">
              <span className="absolute inset-0 animate-ping rounded-full border border-emerald-400/25" />
              <span className="absolute inset-5 rounded-full border border-emerald-400/15 bg-emerald-400/[0.04]" />
              <span
                key={snapshot.countdown}
                className="text-6xl font-semibold tabular-nums tracking-tight text-emerald-300"
              >
                {snapshot.countdown > 0 ? snapshot.countdown : 'GO'}
              </span>
            </div>
            <p className="text-[11px] font-medium uppercase tracking-[0.28em] text-zinc-400">
              Get ready to record
            </p>
            <Button variant="subtle" size="sm" onClick={cancel}>
              Cancel
            </Button>
          </div>
        </div>
      ) : null}

      {error ? (
        <div className="fixed bottom-6 left-1/2 z-[75] flex max-w-[min(92vw,560px)] -translate-x-1/2 items-start gap-2 rounded-xl border border-red-500/25 bg-[#1a0c0e]/95 px-3 py-2 text-[11px] leading-relaxed text-red-200 shadow-2xl backdrop-blur">
          <AlertTriangle className="mt-0.5 size-3.5 shrink-0 text-red-400" />
          <span className="min-w-0 flex-1">{error}</span>
          <button
            type="button"
            onClick={() => setError(null)}
            aria-label="Dismiss error"
            className="rounded p-0.5 text-red-300/60 transition-colors hover:bg-white/5 hover:text-red-200"
          >
            <X className="size-3" />
          </button>
        </div>
      ) : null}

      {!error && warning ? (
        <div className="fixed bottom-6 left-1/2 z-[74] flex max-w-[min(92vw,560px)] -translate-x-1/2 items-start gap-2 rounded-xl border border-amber-400/25 bg-[#1a1408]/95 px-3 py-2 text-[11px] leading-relaxed text-amber-200 shadow-2xl backdrop-blur">
          <AlertTriangle className="mt-0.5 size-3.5 shrink-0 text-amber-400" />
          <span className="min-w-0 flex-1">{warning}</span>
          <button
            type="button"
            onClick={() => setWarning(null)}
            aria-label="Dismiss warning"
            className="rounded p-0.5 text-amber-300/60 transition-colors hover:bg-white/5 hover:text-amber-200"
          >
            <X className="size-3" />
          </button>
        </div>
      ) : null}
    </div>
  );
}
