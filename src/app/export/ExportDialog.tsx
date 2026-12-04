import {
  CheckCircle2,
  Download,
  Film,
  Gauge,
  MonitorUp,
  RotateCcw,
  TriangleAlert,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { formatBytes } from '@/app/media/types';
import type { Project } from '@/state/schema';
import { Badge, Button, Dialog, Field, Input, Tabs } from '@/ui';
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

const SECTION_LABEL = 'text-[10px] font-semibold uppercase tracking-[0.08em] text-faint';
const OPTION =
  'rounded-sm border px-3 py-2 text-left transition-[background-color,border-color] duration-[140ms] ease-[var(--ease-out)]';
const OPTION_IDLE = 'border-line bg-surface hover:border-line-strong hover:bg-raised';
const OPTION_SELECTED = 'border-accent bg-accent-soft';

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
  const percent = Math.round(Math.min(1, Math.max(0, progress.ratio)) * 100);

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
          <span className="size-1.5 rounded-full bg-accent" aria-hidden />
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
          ? 'A deterministic offline render, on this device. Every frame is composited at its exact timestamp.'
          : phase === 'exporting'
            ? 'Encoding H.264. Keep this tab open until the file is ready.'
            : undefined
      }
      icon={
        phase === 'error' ? <TriangleAlert className="size-4" /> : <MonitorUp className="size-4" />
      }
      size="md"
      dismissible={phase !== 'exporting'}
      busy={phase === 'exporting'}
      footer={footer}
    >
      {phase === 'setup' ? (
        <div className="space-y-3">
          <div className="flex items-center gap-3 rounded-sm border border-line bg-surface p-2.5">
            <div className="relative grid h-[54px] w-24 shrink-0 place-items-center overflow-hidden rounded-xs border border-line-strong bg-panel">
              <Film className="size-4 text-faint" aria-hidden />
              <span className="absolute inset-y-2 left-1/2 w-px bg-accent/60" aria-hidden />
            </div>
            <div className="min-w-0 flex-1">
              <p className="truncate text-xs font-medium text-ink">
                {sanitizeFilename(filename) || 'Untitled export'}
              </p>
              <p className="mt-1 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[10.5px] text-faint">
                <span className="font-mono tabular-nums">{formatClock(duration)}</span>
                <span aria-hidden>·</span>
                <span>MP4</span>
                <span aria-hidden>·</span>
                <span>H.264 + AAC</span>
              </p>
              <p className="mt-0.5 truncate text-[10px] text-faint">
                Auto codec · falls back to HEVC → VP9 → AV1
              </p>
            </div>
            <Badge tone="neutral" className="shrink-0">
              {outputSize.width}×{outputSize.height}
            </Badge>
          </div>

          <section>
            <h3 className={`mb-1.5 ${SECTION_LABEL}`}>Aspect</h3>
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
                    className={`${OPTION} ${selected ? OPTION_SELECTED : OPTION_IDLE}`}
                  >
                    <span className="flex items-center gap-2">
                      <span
                        aria-hidden
                        className={`${preview} shrink-0 rounded-[2px] border ${
                          selected ? 'border-accent bg-accent/20' : 'border-line-control bg-raised'
                        }`}
                      />
                      <span className="min-w-0">
                        <span className="block text-[11.5px] font-medium text-ink">
                          {option.label}
                        </span>
                        <span className="block text-[10px] text-faint">{option.hint}</span>
                      </span>
                    </span>
                  </button>
                );
              })}
            </div>
          </section>

          <section>
            <h3 className={`mb-1.5 ${SECTION_LABEL}`}>Resolution</h3>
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
                    className={`${OPTION} ${selected ? OPTION_SELECTED : OPTION_IDLE}`}
                  >
                    <span className="flex items-center gap-1.5">
                      <span className="text-[12px] font-[560] text-ink">{option.label}</span>
                      {option.hint === 'Recommended' ? (
                        <Badge tone="neutral" className="h-4 px-1">
                          Recommended
                        </Badge>
                      ) : null}
                    </span>
                    <span className="mt-0.5 block font-mono text-[10px] tabular-nums text-faint">
                      {size.width}×{size.height}
                    </span>
                  </button>
                );
              })}
            </div>
          </section>

          <div className="grid grid-cols-2 gap-4">
            <section>
              <h3 className={`mb-1.5 ${SECTION_LABEL}`}>Frame rate</h3>
              <div className="grid grid-cols-2 gap-2">
                {FPS_OPTIONS.map((option) => {
                  const selected = option.value === fps;
                  return (
                    <button
                      key={option.value}
                      type="button"
                      aria-pressed={selected}
                      onClick={() => setFps(option.value)}
                      className={`${OPTION} px-2 ${selected ? OPTION_SELECTED : OPTION_IDLE}`}
                    >
                      <span className="block text-[11.5px] font-medium text-ink">
                        {option.label}
                      </span>
                      <span className="block text-[10px] text-faint">{option.hint}</span>
                    </button>
                  );
                })}
              </div>
            </section>

            <section>
              <h3 className={`mb-1.5 ${SECTION_LABEL}`}>Quality</h3>
              <Tabs
                aria-label="Export quality"
                value={quality}
                onValueChange={(value) => setQuality(value as ExportSettings['quality'])}
                items={QUALITY_OPTIONS.map((option) => ({
                  value: option.id,
                  label: option.label,
                }))}
              />
              <p className="mt-1.5 text-[10px] text-faint">
                {QUALITY_OPTIONS.find((option) => option.id === quality)?.hint}
              </p>
            </section>
          </div>

          <Field label="File name" htmlFor="export-filename">
            <Input
              id="export-filename"
              value={filename}
              spellCheck={false}
              onChange={(event) => setFilename(event.target.value)}
              onBlur={() => setFilename(sanitizeFilename(filename))}
            />
          </Field>

          <div className="grid grid-cols-3 divide-x divide-line rounded-sm border border-line bg-surface">
            <div className="p-2">
              <span className="flex items-center gap-1 text-[10px] uppercase tracking-[0.08em] text-faint">
                <Film className="size-2.5" aria-hidden /> Duration
              </span>
              <span className="mt-1 block font-mono text-[11.5px] tabular-nums text-ink">
                {formatClock(duration)}
              </span>
            </div>
            <div className="p-2">
              <span className="flex items-center gap-1 text-[10px] uppercase tracking-[0.08em] text-faint">
                <Gauge className="size-2.5" aria-hidden /> Frames
              </span>
              <span className="mt-1 block font-mono text-[11.5px] tabular-nums text-ink">
                {frames.toLocaleString()}
              </span>
            </div>
            <div className="p-2">
              <span className="flex items-center gap-1 text-[10px] uppercase tracking-[0.08em] text-faint">
                <Download className="size-2.5" aria-hidden /> Est. size
              </span>
              <span className="mt-1 block font-mono text-[11.5px] tabular-nums text-ink">
                ~{formatBytes(estimatedBytes)}
              </span>
            </div>
          </div>
        </div>
      ) : null}

      {phase === 'exporting' ? (
        <div className="space-y-5 py-1">
          <div className="flex items-center justify-between gap-4">
            <span className="flex items-center gap-2 text-xs font-medium text-ink">
              <span className="size-1.5 rounded-full bg-accent" aria-hidden />
              Encoding {aspect} · {resolution} · {fps} fps
            </span>
            <span className="font-mono text-[13px] tabular-nums text-ink" aria-live="polite">
              {percent}%
            </span>
          </div>
          <div
            role="progressbar"
            aria-label="Export progress"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={percent}
            className="h-1 overflow-hidden rounded-full bg-raised"
          >
            <div
              className="h-full origin-left rounded-full bg-accent transition-transform duration-200 ease-[var(--ease-out)]"
              style={{ transform: `scaleX(${Math.min(1, Math.max(0, progress.ratio))})` }}
            />
          </div>
          <div className="flex items-center justify-between text-[10.5px] text-faint">
            <span>{formatEta(progress.etaSeconds)}</span>
            <span className="font-mono tabular-nums">
              {Math.round(progress.ratio * frames).toLocaleString()} / {frames.toLocaleString()}{' '}
              frames
            </span>
          </div>
          <p className="rounded-sm border border-line bg-surface px-3 py-2 text-[10.5px] leading-4 text-faint">
            Every frame is composited at its exact timestamp. Cancelling leaves the project
            untouched.
          </p>
        </div>
      ) : null}

      {phase === 'done' && result ? (
        <div className="space-y-5">
          <div className="flex flex-col items-center gap-3 py-3 text-center">
            <div className="grid size-12 place-items-center rounded-full border border-success/30 bg-success-soft text-success">
              <CheckCircle2 className="size-6" aria-hidden />
            </div>
            <div className="min-w-0">
              <p className="truncate text-[15px] font-[560] text-ink">{result.filename}</p>
              <p className="mt-1 text-[11.5px] text-muted">
                {formatBytes(result.blob.size)} · {result.frames.toLocaleString()} frames ·{' '}
                {result.codec.toUpperCase()}
              </p>
            </div>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <div className="rounded-sm border border-line bg-surface px-3 py-2">
              <span className="text-[10px] uppercase tracking-[0.08em] text-faint">Resolution</span>
              <p className="mt-1 font-mono text-[11.5px] tabular-nums text-ink">
                {outputSize.width}×{outputSize.height}
              </p>
            </div>
            <div className="rounded-sm border border-line bg-surface px-3 py-2">
              <span className="text-[10px] uppercase tracking-[0.08em] text-faint">
                Render time
              </span>
              <p className="mt-1 font-mono text-[11.5px] tabular-nums text-ink">
                {(result.milliseconds / 1000).toFixed(1)}s
              </p>
            </div>
          </div>
          {result.warnings && result.warnings.length > 0 ? (
            <div className="rounded-sm border border-warning/30 bg-warning-soft px-3 py-2 text-[10.5px] leading-4 text-warning">
              {result.warnings.join(' ')}
            </div>
          ) : null}
          <p className="text-[10.5px] leading-4 text-faint">
            The file is ready in memory. Choose Save MP4 to write it to your downloads folder.
          </p>
        </div>
      ) : null}

      {phase === 'error' ? (
        <div className="space-y-4">
          <div
            role="alert"
            className="flex items-start gap-3 rounded-sm border border-danger/30 bg-danger-soft p-3"
          >
            <TriangleAlert className="mt-0.5 size-4 shrink-0 text-danger" aria-hidden />
            <div>
              <p className="text-xs font-medium text-danger-ink">Nothing was exported</p>
              <p className="mt-1 text-[11px] leading-4 text-danger-ink/80">{error}</p>
            </div>
          </div>
          <p className="text-[10.5px] leading-4 text-faint">
            Try a lower resolution or 30 fps. Chrome and Edge on desktop have the widest hardware
            encoder support; Firefox and Safari depend on the installed codecs.
          </p>
        </div>
      ) : null}
    </Dialog>
  );
}
