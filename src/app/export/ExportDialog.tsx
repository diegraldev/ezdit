import {
  CheckCircle2,
  Cpu,
  Download,
  Film,
  Gauge,
  MonitorUp,
  RotateCcw,
  Sparkles,
  TriangleAlert,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { formatBytes } from '@/app/media/types';
import type { Project } from '@/state/schema';
import { Button, Dialog, Field, Tabs } from '@/ui';
import { toast } from '@/ui/toast';
import type { ExportProgress, SceneExportResult } from './exportScene';
import {
  ASPECTS,
  type AspectId,
  aspectForCanvas,
  canvasFor,
  defaultFilename,
  type ExportFps,
  type ExportSettings,
  estimateFrameCount,
  estimateSizeBytes,
  FPS_OPTIONS,
  QUALITY_OPTIONS,
  RESOLUTIONS,
  type ResolutionId,
  sanitizeFilename,
} from './exportSettings';

interface ExportDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  project: Project;
  duration: number;
}

type Phase = 'setup' | 'exporting' | 'done' | 'error';

function formatEta(seconds: number | null): string {
  if (seconds === null || !Number.isFinite(seconds)) return 'estimating…';
  if (seconds < 1) return 'almost done';
  if (seconds < 60) return `${Math.ceil(seconds)}s left`;
  const minutes = Math.floor(seconds / 60);
  return `${minutes}m ${Math.ceil(seconds % 60)}s left`;
}

function formatClock(seconds: number): string {
  const safe = Math.max(0, seconds);
  const minutes = Math.floor(safe / 60);
  const secs = Math.floor(safe % 60);
  return `${minutes}:${String(secs).padStart(2, '0')}`;
}

export function ExportDialog({ open, onOpenChange, project, duration }: ExportDialogProps) {
  const [phase, setPhase] = useState<Phase>('setup');
  const [resolution, setResolution] = useState<ResolutionId>('1080p');
  const [aspect, setAspect] = useState<AspectId>(() => aspectForCanvas(project.canvas));
  const [fps, setFps] = useState<ExportFps>(project.canvas.fps >= 60 ? 60 : 30);
  const [quality, setQuality] = useState<ExportSettings['quality']>('balanced');
  const [filename, setFilename] = useState(() => defaultFilename(project.name));
  const [progress, setProgress] = useState<ExportProgress>({ ratio: 0, etaSeconds: null });
  const [result, setResult] = useState<SceneExportResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const activeRef = useRef(true);

  useEffect(() => {
    activeRef.current = true;
    return () => {
      activeRef.current = false;
      abortRef.current?.abort();
    };
  }, []);

  useEffect(() => {
    if (!open) {
      abortRef.current?.abort();
      return;
    }
    setPhase('setup');
    setProgress({ ratio: 0, etaSeconds: null });
    setResult(null);
    setError(null);
    setFilename(defaultFilename(project.name));
    setAspect(aspectForCanvas(project.canvas));
  }, [open, project.name, project.canvas]);

  const estimatedBytes = estimateSizeBytes({ resolution, aspect, fps, quality }, duration);
  const outputSize = canvasFor(resolution, aspect);
  const frames = estimateFrameCount(duration, fps);

  const start = async () => {
    const safeName = sanitizeFilename(filename);
    setFilename(safeName);
    setPhase('exporting');
    setProgress({ ratio: 0, etaSeconds: null });
    setError(null);
    setResult(null);
    const controller = new AbortController();
    abortRef.current = controller;
    try {
      const { exportScene } = await import('./exportScene');
      const exported = await exportScene({
        project,
        settings: { resolution, aspect, fps, quality, filename: safeName },
        duration,
        signal: controller.signal,
        onProgress: (next) => {
          if (activeRef.current) setProgress(next);
        },
      });
      if (!activeRef.current) return;
      setResult(exported);
      setPhase('done');
      toast.success('Export complete', `${safeName} · ${formatBytes(exported.blob.size)}`);
    } catch (cause) {
      if (!activeRef.current) return;
      if (cause instanceof DOMException && cause.name === 'AbortError') {
        setPhase('setup');
        setProgress({ ratio: 0, etaSeconds: null });
        toast.info('Export cancelled', 'Nothing was written to disk.');
        return;
      }
      const message = cause instanceof Error ? cause.message : 'The export could not be completed.';
      setError(message);
      setPhase('error');
      toast.error('Export failed', message);
    } finally {
      abortRef.current = null;
    }
  };

  const cancel = () => {
    abortRef.current?.abort();
    setPhase('setup');
  };

  const footer =
    phase === 'exporting' ? (
      <>
        <span className="mr-auto flex items-center gap-2 text-[10.5px] text-faint">
          <span className="size-1.5 animate-pulse rounded-full bg-accent" />
          Rendering offline · cancelling keeps your project untouched
        </span>
        <Button variant="danger" size="sm" onClick={cancel}>
          Cancel export
        </Button>
      </>
    ) : phase === 'done' ? (
      <>
        <Button
          variant="ghost"
          size="sm"
          onClick={() => {
            setPhase('setup');
            setResult(null);
          }}
          leading={<RotateCcw className="size-3.5" />}
        >
          Export another
        </Button>
        <div className="ml-auto flex items-center gap-2">
          <Button variant="ghost" size="sm" onClick={() => onOpenChange(false)}>
            Done
          </Button>
          <Button
            variant="primary"
            size="sm"
            onClick={async () => {
              if (!result) return;
              const { saveExport } = await import('./exportScene');
              saveExport(result);
            }}
            leading={<Download className="size-3.5" />}
          >
            Save MP4
          </Button>
        </div>
      </>
    ) : phase === 'error' ? (
      <>
        <Button variant="ghost" size="sm" onClick={() => onOpenChange(false)}>
          Close
        </Button>
        <Button
          variant="primary"
          size="sm"
          className="ml-auto"
          onClick={start}
          leading={<RotateCcw className="size-3.5" />}
        >
          Try again
        </Button>
      </>
    ) : (
      <>
        <Button variant="ghost" size="sm" onClick={() => onOpenChange(false)}>
          Cancel
        </Button>
        <Button
          variant="primary"
          size="sm"
          className="ml-auto"
          onClick={start}
          leading={<Download className="size-3.5" />}
        >
          Export MP4
        </Button>
      </>
    );

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={
        phase === 'done' ? 'Export complete' : phase === 'error' ? 'Export failed' : 'Export video'
      }
      description={
        phase === 'setup'
          ? 'A deterministic offline render. Every frame is composited at its exact timestamp.'
          : phase === 'exporting'
            ? 'Encoding H.264. Keep this tab open until the file is ready.'
            : undefined
      }
      icon={
        phase === 'error' ? <TriangleAlert className="size-4" /> : <MonitorUp className="size-4" />
      }
      size="md"
      dismissible={phase !== 'exporting'}
      footer={footer}
    >
      {phase === 'setup' ? (
        <div className="space-y-5">
          <section>
            <h3 className="mb-2 text-[10px] font-semibold uppercase tracking-[0.14em] text-faint">
              Shape
            </h3>
            <div className="grid grid-cols-3 gap-2">
              {ASPECTS.map((option) => {
                const selected = option.id === aspect;
                const preview =
                  option.id === '16:9'
                    ? 'h-3.5 w-6'
                    : option.id === '9:16'
                      ? 'h-6 w-3.5'
                      : 'h-[18px] w-[18px]';
                return (
                  <button
                    key={option.id}
                    type="button"
                    aria-pressed={selected}
                    onClick={() => setAspect(option.id)}
                    className={
                      selected
                        ? 'rounded-lg border border-accent/60 bg-accent-soft px-3 py-2 text-left shadow-[0_0_0_1px_rgba(52,211,153,0.2)]'
                        : 'rounded-lg border border-line bg-black/20 px-3 py-2 text-left transition-colors hover:border-line-strong hover:bg-white/[0.03]'
                    }
                  >
                    <span className="flex items-center gap-2">
                      <span
                        aria-hidden
                        className={`${preview} shrink-0 rounded-[2px] border ${
                          selected
                            ? 'border-accent bg-accent/20'
                            : 'border-white/25 bg-white/[0.06]'
                        }`}
                      />
                      <span className="min-w-0">
                        <span className="block text-[11.5px] font-medium text-ink">
                          {option.label}
                        </span>
                        <span className="block text-[9px] text-faint">{option.hint}</span>
                      </span>
                    </span>
                  </button>
                );
              })}
            </div>
          </section>

          <section>
            <h3 className="mb-2 text-[10px] font-semibold uppercase tracking-[0.14em] text-faint">
              Resolution
            </h3>
            <div className="grid grid-cols-3 gap-2">
              {RESOLUTIONS.map((option) => {
                const selected = option.id === resolution;
                const size = canvasFor(option.id, aspect);
                return (
                  <button
                    key={option.id}
                    type="button"
                    aria-pressed={selected}
                    onClick={() => setResolution(option.id)}
                    className={
                      selected
                        ? 'rounded-lg border border-accent/60 bg-accent-soft px-3 py-2.5 text-left shadow-[0_0_0_1px_rgba(52,211,153,0.2)]'
                        : 'rounded-lg border border-line bg-black/20 px-3 py-2.5 text-left transition-colors hover:border-line-strong hover:bg-white/[0.03]'
                    }
                  >
                    <span className="flex items-baseline gap-1.5">
                      <span className="text-[13px] font-semibold text-ink">{option.label}</span>
                      {option.hint === 'Recommended' ? (
                        <Sparkles className="size-2.5 text-accent" />
                      ) : null}
                    </span>
                    <span className="mt-0.5 block font-mono text-[9.5px] tabular-nums text-faint">
                      {size.width}×{size.height}
                    </span>
                  </button>
                );
              })}
            </div>
          </section>

          <div className="grid grid-cols-2 gap-4">
            <section>
              <h3 className="mb-2 text-[10px] font-semibold uppercase tracking-[0.14em] text-faint">
                Frame rate
              </h3>
              <div className="grid grid-cols-2 gap-2">
                {FPS_OPTIONS.map((option) => {
                  const selected = option.value === fps;
                  return (
                    <button
                      key={option.value}
                      type="button"
                      aria-pressed={selected}
                      onClick={() => setFps(option.value)}
                      className={
                        selected
                          ? 'rounded-lg border border-accent/60 bg-accent-soft px-2 py-2 text-left'
                          : 'rounded-lg border border-line bg-black/20 px-2 py-2 text-left transition-colors hover:border-line-strong'
                      }
                    >
                      <span className="block text-[11.5px] font-medium text-ink">
                        {option.label}
                      </span>
                      <span className="block text-[9.5px] text-faint">{option.hint}</span>
                    </button>
                  );
                })}
              </div>
            </section>

            <section>
              <h3 className="mb-2 text-[10px] font-semibold uppercase tracking-[0.14em] text-faint">
                Quality
              </h3>
              <Tabs
                aria-label="Export quality"
                value={quality}
                onValueChange={(value) => setQuality(value as ExportSettings['quality'])}
                items={QUALITY_OPTIONS.map((option) => ({
                  value: option.id,
                  label: option.label,
                }))}
              />
              <p className="mt-1.5 text-[9.5px] text-faint">
                {QUALITY_OPTIONS.find((option) => option.id === quality)?.hint}
              </p>
            </section>
          </div>

          <Field label="File name" htmlFor="export-filename">
            <input
              id="export-filename"
              value={filename}
              spellCheck={false}
              onChange={(event) => setFilename(event.target.value)}
              onBlur={() => setFilename(sanitizeFilename(filename))}
              className="h-8 w-full rounded-md border border-line bg-black/25 px-2.5 font-mono text-[11px] text-ink outline-none transition-colors focus:border-accent/50 focus:ring-2 focus:ring-accent/15"
            />
          </Field>

          <div className="grid grid-cols-3 gap-2 rounded-xl border border-line bg-black/20 p-3">
            <div>
              <span className="flex items-center gap-1 text-[9.5px] uppercase tracking-wider text-faint">
                <Film className="size-2.5" /> Duration
              </span>
              <span className="mt-0.5 block font-mono text-[11.5px] tabular-nums text-zinc-300">
                {formatClock(duration)}
              </span>
            </div>
            <div>
              <span className="flex items-center gap-1 text-[9.5px] uppercase tracking-wider text-faint">
                <Gauge className="size-2.5" /> Frames
              </span>
              <span className="mt-0.5 block font-mono text-[11.5px] tabular-nums text-zinc-300">
                {frames.toLocaleString()}
              </span>
            </div>
            <div>
              <span className="flex items-center gap-1 text-[9.5px] uppercase tracking-wider text-faint">
                <Download className="size-2.5" /> Est. size
              </span>
              <span className="mt-0.5 block font-mono text-[11.5px] tabular-nums text-zinc-300">
                ~{formatBytes(estimatedBytes)}
              </span>
            </div>
          </div>

          <div className="flex items-center justify-between rounded-lg border border-line bg-black/20 px-3 py-2">
            <span className="flex items-center gap-1 text-[9.5px] uppercase tracking-wider text-faint">
              <Cpu className="size-2.5" /> Codec
            </span>
            <span className="font-mono text-[10px] text-muted">
              Auto · H.264 → HEVC → VP9 → AV1
            </span>
          </div>

          <p className="text-[10px] leading-relaxed text-faint">
            MP4 with AAC audio. The exporter asks the browser for the first encodable codec,
            preferring hardware H.264. Media never leaves this device; if no encoder exists the
            export fails with an explanation instead of a broken file.
          </p>
        </div>
      ) : null}

      {phase === 'exporting' ? (
        <div className="space-y-5 py-2">
          <div className="flex items-center justify-between">
            <span className="flex items-center gap-2 text-[12px] font-medium text-ink">
              <span className="size-2 animate-pulse rounded-full bg-accent" />
              Encoding {aspect} · {resolution} · {fps} fps
            </span>
            <span className="font-mono text-[13px] tabular-nums text-ink">
              {Math.round(progress.ratio * 100)}%
            </span>
          </div>
          <div className="relative h-2 overflow-hidden rounded-full bg-white/[0.07]">
            <div
              className="absolute inset-y-0 left-0 rounded-full bg-gradient-to-r from-accent-dim via-accent to-accent-bright transition-[width] duration-200 ease-out"
              style={{ width: `${Math.max(2, progress.ratio * 100)}%` }}
            />
            <div className="pointer-events-none absolute inset-0 bg-[linear-gradient(110deg,transparent_35%,rgba(255,255,255,0.25)_50%,transparent_65%)] bg-[length:220%_100%] animate-shimmer" />
          </div>
          <div className="flex items-center justify-between text-[10.5px] text-faint">
            <span>{formatEta(progress.etaSeconds)}</span>
            <span className="font-mono tabular-nums">
              {Math.round(progress.ratio * frames).toLocaleString()} / {frames.toLocaleString()}{' '}
              frames
            </span>
          </div>
          <p className="rounded-lg border border-line bg-black/20 px-3 py-2 text-[10px] leading-relaxed text-faint">
            Every frame is composited at its exact timestamp. Cancelling leaves the project
            untouched.
          </p>
        </div>
      ) : null}

      {phase === 'done' && result ? (
        <div className="space-y-5">
          <div className="flex flex-col items-center gap-3 py-4 text-center">
            <div className="grid size-12 place-items-center rounded-full border border-accent/30 bg-accent-soft text-accent">
              <CheckCircle2 className="size-6" />
            </div>
            <div>
              <p className="text-[14px] font-semibold text-ink">{result.filename}</p>
              <p className="mt-1 text-[11px] text-muted">
                {formatBytes(result.blob.size)} · {result.frames.toLocaleString()} frames ·{' '}
                {result.codec.toUpperCase()}
              </p>
            </div>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <div className="rounded-lg border border-line bg-black/20 px-3 py-2">
              <span className="text-[9.5px] uppercase tracking-wider text-faint">Resolution</span>
              <p className="mt-0.5 font-mono text-[11.5px] text-zinc-300">
                {outputSize.width}×{outputSize.height}
              </p>
            </div>
            <div className="rounded-lg border border-line bg-black/20 px-3 py-2">
              <span className="text-[9.5px] uppercase tracking-wider text-faint">Render time</span>
              <p className="mt-0.5 font-mono text-[11.5px] text-zinc-300">
                {(result.milliseconds / 1000).toFixed(1)}s
              </p>
            </div>
          </div>
          {result.warnings && result.warnings.length > 0 ? (
            <div className="rounded-lg border border-amber-400/25 bg-amber-400/10 px-3 py-2 text-[10px] leading-relaxed text-amber-200">
              {result.warnings.join(' ')}
            </div>
          ) : null}
          <p className="text-[10px] leading-relaxed text-faint">
            The file is ready in memory. Choose Save MP4 to write it to your downloads folder.
          </p>
        </div>
      ) : null}

      {phase === 'error' ? (
        <div className="space-y-4">
          <div className="flex items-start gap-3 rounded-xl border border-danger/25 bg-danger-soft p-3">
            <TriangleAlert className="mt-0.5 size-4 shrink-0 text-danger" />
            <div>
              <p className="text-[12px] font-medium text-danger">Nothing was exported</p>
              <p className="mt-1 text-[11px] leading-relaxed text-danger/80">{error}</p>
            </div>
          </div>
          <p className="text-[10.5px] leading-relaxed text-faint">
            Try a lower resolution or 30 fps. Chrome and Edge on desktop have the widest hardware
            encoder support; Firefox and Safari depend on the installed codecs.
          </p>
        </div>
      ) : null}
    </Dialog>
  );
}
