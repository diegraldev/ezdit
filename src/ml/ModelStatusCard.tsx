import { Cpu, HardDrive, RefreshCw, TriangleAlert, X } from 'lucide-react';
import { Badge, Button } from '@/ui';
import type { ModelStatus } from './models';
import { formatBytes } from './models';

export interface ModelInstallView {
  /** `0..1` aggregate download progress. */
  ratio: number;
  /** Byte counts from the installer, when known. */
  loaded: number;
  total: number;
  /** Current file or step, for the status line. */
  message: string;
}

export interface ModelStatusCardProps {
  label: string;
  /** `null` while the cache is being inspected. */
  status: ModelStatus | null;
  /** Runtime variant the browser will use, e.g. "WebGPU · fp16 + q4". */
  variantLabel: string;
  /** Download in flight; renders the progress bar. */
  progress?: ModelInstallView | null;
  /** Last install/load failure, already user-readable. */
  error?: string | null;
  /** Disables the install/clear actions while caption generation runs. */
  busy?: boolean;
  onInstall: () => void;
  onCancel: () => void;
  onClear: () => void;
}

const STATE_COPY = {
  ready: 'Ready',
  partial: 'Incomplete',
  missing: 'Not installed',
  unsupported: 'Unsupported',
} as const;

function tone(state: ModelStatus['state']): 'success' | 'warning' | 'neutral' | 'danger' {
  if (state === 'ready') return 'success';
  if (state === 'partial') return 'warning';
  if (state === 'unsupported') return 'danger';
  return 'neutral';
}

function statusDetail(status: ModelStatus | null): string {
  if (!status) return 'Checking the offline model cache…';
  if (status.state === 'ready') {
    return `Ready offline · ${formatBytes(status.cachedBytes)} cached in this browser.`;
  }
  if (status.state === 'partial') {
    return `${status.filesCached} of ${status.filesTotal} files cached (${formatBytes(status.cachedBytes)} of ${formatBytes(status.totalBytes)}).`;
  }
  if (status.state === 'unsupported') {
    return 'This browser cannot store the model offline.';
  }
  return `${formatBytes(status.totalBytes)} one-time download, then works offline.`;
}

/**
 * Model acquisition status for the caption dialog. Deliberately presentational:
 * the cache and installer live in `src/ml/models.ts`, so the inspector can show
 * the same card without owning model logic.
 */
export function ModelStatusCard({
  label,
  status,
  variantLabel,
  progress,
  error,
  busy,
  onInstall,
  onCancel,
  onClear,
}: ModelStatusCardProps) {
  const state = status?.state ?? 'missing';
  const ready = state === 'ready';
  const downloading = Boolean(progress);
  const percent = progress ? Math.round(Math.min(1, Math.max(0, progress.ratio)) * 100) : 0;
  const badge = downloading ? 'Downloading' : status ? STATE_COPY[state] : 'Checking';
  const badgeTone = downloading ? 'info' : tone(state);

  return (
    <div className="rounded-sm border border-line bg-surface p-2.5">
      <div className="flex items-center gap-3">
        <div className="grid size-10 shrink-0 place-items-center rounded-sm border border-line-strong bg-panel text-muted">
          <Cpu className="size-4" aria-hidden />
        </div>
        <div className="min-w-0 flex-1">
          <p className="flex flex-wrap items-center gap-1.5 text-xs font-medium text-ink">
            {label}
            <Badge tone={badgeTone}>{badge}</Badge>
          </p>
          <p className="mt-0.5 text-[10.5px] leading-4 text-faint">{statusDetail(status)}</p>
        </div>
        {ready && !downloading ? (
          <Button
            variant="ghost"
            size="xs"
            disabled={busy}
            onClick={onInstall}
            leading={<RefreshCw className="size-3" />}
            title="Verify the cached files and re-download anything missing"
          >
            Verify
          </Button>
        ) : null}
      </div>

      <div className="mt-2 flex items-center gap-1.5 text-[10.5px] leading-4 text-faint">
        <HardDrive className="size-3 shrink-0" aria-hidden />
        <span className="truncate">{variantLabel}</span>
        {status && !downloading ? (
          <button
            type="button"
            className="ml-auto shrink-0 text-faint underline decoration-line-strong underline-offset-2 transition-colors hover:text-ink disabled:opacity-50"
            disabled={busy}
            onClick={onClear}
          >
            Clear cache
          </button>
        ) : null}
      </div>

      {downloading && progress ? (
        <div className="mt-2.5 space-y-1.5">
          <div className="flex items-center justify-between gap-3 text-[10.5px] text-muted">
            <span className="truncate">{progress.message}</span>
            <span className="shrink-0 font-mono tabular-nums text-ink">
              {progress.total > 0
                ? `${formatBytes(progress.loaded)} / ${formatBytes(progress.total)}`
                : formatBytes(progress.loaded)}
            </span>
          </div>
          <div
            role="progressbar"
            aria-label="Model download progress"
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
          <div className="flex items-center justify-between">
            <span className="font-mono text-[10.5px] tabular-nums text-faint">{percent}%</span>
            <Button variant="ghost" size="xs" onClick={onCancel} leading={<X className="size-3" />}>
              Cancel download
            </Button>
          </div>{' '}
        </div>
      ) : null}

      {error && !downloading ? (
        <div
          role="alert"
          className="mt-2.5 flex gap-2 rounded-sm border border-danger/30 bg-danger-soft p-2"
        >
          <TriangleAlert className="mt-0.5 size-3.5 shrink-0 text-danger-ink" aria-hidden />
          <p className="min-w-0 text-[10.5px] leading-4 text-muted">{error}</p>
        </div>
      ) : null}
    </div>
  );
}
