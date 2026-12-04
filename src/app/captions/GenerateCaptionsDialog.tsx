import {
  AudioLines,
  Captions as CaptionsIcon,
  CheckCircle2,
  Sparkles,
  TriangleAlert,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { formatDuration } from '@/editor/timeline/timecode';
import { type ModelInstallView, ModelStatusCard } from '@/ml/ModelStatusCard';
import {
  clearModelCache,
  describeModelError,
  downloadModel,
  formatBytes,
  getModel,
  getModelStatus,
  type ModelStatus,
  type ModelVariantId,
  whisperVariantId,
} from '@/ml/models';
import { WHISPER_LANGUAGES } from '@/ml/transcribe';
import type { Project } from '@/state/schema';
import { Badge, Button, Dialog, Field, Select } from '@/ui';
import { toast } from '@/ui/toast';
import { engineAudioLoader } from './engineLoad';
import { type GeneratedCaptions, generateCaptions } from './generate';
import { ProjectAudioError, summarizeProjectAudio } from './projectAudio';

const WHISPER_MODEL = getModel('whisper-base-timestamped');
const MODEL_LABEL = 'Whisper base';

const LANGUAGE_OPTIONS = [
  { value: 'auto', label: 'Auto detect' },
  ...WHISPER_LANGUAGES.map((language) => ({
    value: language.code,
    label: language.name,
  })),
];

type Phase = 'setup' | 'installing' | 'working' | 'done' | 'error';

interface GenerateCaptionsDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  project: Project;
  /** Adds the captions to the document as one undo entry. */
  onGenerated: (captions: GeneratedCaptions['captions']) => void;
}

function describeError(cause: unknown): string {
  if (cause instanceof ProjectAudioError) return cause.message;
  if (cause instanceof DOMException && cause.name === 'AbortError') {
    return 'Caption generation was cancelled.';
  }
  if (cause instanceof Error && cause.message) return cause.message;
  return 'The captions could not be generated. Try again.';
}

function isAbort(cause: unknown): boolean {
  return cause instanceof DOMException && cause.name === 'AbortError';
}

function formatPercent(ratio: number): number {
  return Math.round(Math.min(1, Math.max(0, ratio)) * 100);
}

function languageLabel(code: string | null): string {
  if (!code) return 'Auto detect';
  return LANGUAGE_OPTIONS.find((option) => option.value === code)?.label ?? code.toUpperCase();
}

function variantLabel(variant: ModelVariantId | null): string {
  if (variant === 'wasm') return `${MODEL_LABEL} · WASM q8 weights`;
  if (variant === 'webgpu') return `${MODEL_LABEL} · WebGPU fp16 + q4, WASM fallback`;
  return `${MODEL_LABEL} · detecting this browser`;
}

/** Weights needed for a complete offline install on this browser. */
function requiredVariants(variant: ModelVariantId | null): ModelVariantId[] {
  if (variant === 'webgpu') return ['webgpu', 'wasm'];
  return ['wasm'];
}

export function GenerateCaptionsDialog({
  open,
  onOpenChange,
  project,
  onGenerated,
}: GenerateCaptionsDialogProps) {
  const [phase, setPhase] = useState<Phase>('setup');
  const [language, setLanguage] = useState('auto');
  const [status, setStatus] = useState<ModelStatus | null>(null);
  const [variant, setVariant] = useState<ModelVariantId | null>(null);
  const [installView, setInstallView] = useState<ModelInstallView | null>(null);
  const [installError, setInstallError] = useState<string | null>(null);
  const [ratio, setRatio] = useState(0);
  const [message, setMessage] = useState('Mixing timeline audio');
  const [error, setError] = useState<string | null>(null);
  const [failedAt, setFailedAt] = useState<'install' | 'generate' | null>(null);
  const [result, setResult] = useState<GeneratedCaptions | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const runRef = useRef(0);

  const summary = summarizeProjectAudio(project);
  const existing = project.captions.length;

  const refreshStatus = async (): Promise<ModelStatus | null> => {
    try {
      const nextVariant = variant ?? (await whisperVariantId());
      const next = await getModelStatus(WHISPER_MODEL, {
        variant: nextVariant,
        variants: requiredVariants(nextVariant),
      });
      setVariant(nextVariant);
      setStatus(next);
      return next;
    } catch {
      setStatus(null);
      return null;
    }
  };

  useEffect(() => {
    if (!open) {
      abortRef.current?.abort();
      return;
    }
    setPhase('setup');
    setRatio(0);
    setMessage('Mixing timeline audio');
    setError(null);
    setInstallError(null);
    setInstallView(null);
    setResult(null);
    setStatus(null);
    setFailedAt(null);
    let alive = true;
    void whisperVariantId()
      .then((nextVariant) =>
        getModelStatus(WHISPER_MODEL, {
          variant: nextVariant,
          variants: requiredVariants(nextVariant),
        }).then((next) => {
          if (!alive) return;
          setVariant(nextVariant);
          setStatus(next);
        }),
      )
      .catch(() => {
        if (alive) setStatus(null);
      });
    return () => {
      alive = false;
      abortRef.current?.abort();
    };
  }, [open]);

  const cancel = () => {
    runRef.current += 1;
    abortRef.current?.abort();
    abortRef.current = null;
    setInstallView(null);
    setPhase('setup');
    setRatio(0);
    setMessage('Mixing timeline audio');
  };

  /** Download (or verify) the weights; `null` when cancelled or failed. */
  const installWeights = async (
    controller: AbortController,
    run: number,
  ): Promise<ModelStatus | null> => {
    setPhase('installing');
    setRatio(0);
    setInstallError(null);
    setInstallView({ ratio: 0, loaded: 0, total: 0, message: 'Starting model download…' });
    try {
      await downloadModel(WHISPER_MODEL, {
        ...(variant ? { variant } : {}),
        ...(variant === 'webgpu' ? { allVariants: true } : {}),
        signal: controller.signal,
        retries: 1,
        onProgress: (progress) => {
          if (runRef.current !== run) return;
          setRatio(progress.progress);
          setInstallView({
            ratio: progress.progress,
            loaded: progress.loaded,
            total: progress.total,
            message: progress.file
              ? `${progress.cached ? 'Verifying' : 'Downloading'} ${progress.file}`
              : 'Finishing model download',
          });
        },
      });
      if (runRef.current !== run) return null;
      setInstallView(null);
      const next = await refreshStatus();
      return next?.state === 'ready' ? next : null;
    } catch (cause) {
      if (runRef.current !== run) return null;
      setInstallView(null);
      if (isAbort(cause)) return null;
      const nextError = describeModelError(cause);
      setInstallError(nextError);
      setError(nextError);
      setFailedAt('install');
      setPhase('error');
      toast.error('The caption model could not be downloaded', nextError);
      return null;
    }
  };

  const start = async (mode: 'generate' | 'install'): Promise<void> => {
    if (!summary || phase === 'working' || phase === 'installing') return;
    const run = runRef.current + 1;
    runRef.current = run;
    const controller = new AbortController();
    abortRef.current = controller;
    setError(null);
    setInstallError(null);
    setFailedAt(null);
    setResult(null);

    if (mode === 'install' || status?.state !== 'ready') {
      const installed = await installWeights(controller, run);
      if (!installed || runRef.current !== run) {
        if (runRef.current === run && controller.signal.aborted) setPhase('setup');
        return;
      }
      if (mode === 'install') {
        setPhase('setup');
        toast.success(
          'Caption model ready',
          `${formatBytes(installed.cachedBytes)} cached. Captions now run offline on this device.`,
        );
        return;
      }
    }

    setPhase('working');
    setRatio(0);
    setMessage('Mixing timeline audio');
    try {
      const generated = await generateCaptions(project, {
        load: engineAudioLoader,
        language: language === 'auto' ? 'auto' : language,
        signal: controller.signal,
        onProgress: (progress) => {
          if (runRef.current !== run) return;
          setRatio(progress.ratio);
          if (progress.message) setMessage(progress.message);
        },
      });
      if (runRef.current !== run) return;
      if (generated.captions.length === 0) {
        throw new Error(
          'No speech was detected in this timeline. Check the recording level and try again.',
        );
      }
      onGenerated(generated.captions);
      setResult(generated);
      setStatus((current) => (current ? { ...current, state: 'ready' } : current));
      setPhase('done');
      toast.success(
        `${generated.captions.length} caption${generated.captions.length === 1 ? '' : 's'} added`,
        'Transcribed on this device. Edit the words in the timeline or the inspector.',
      );
    } catch (cause) {
      if (runRef.current !== run) return;
      if (isAbort(cause)) {
        setPhase('setup');
        return;
      }
      const nextError = describeError(cause);
      setError(nextError);
      setFailedAt('generate');
      setPhase('error');
      toast.error('Captions could not be generated', nextError);
    } finally {
      if (runRef.current === run) abortRef.current = null;
    }
  };

  const clearWeights = async (): Promise<void> => {
    await clearModelCache(WHISPER_MODEL);
    await refreshStatus();
    setInstallError(null);
    setError(null);
    toast.success('Caption model removed', 'The next run downloads it again.');
  };

  const percent = formatPercent(ratio);
  const ready = status?.state === 'ready';

  const footer =
    phase === 'working' ? (
      <>
        <span className="mr-auto flex items-center gap-2 text-[10.5px] text-faint">
          <span className="size-1.5 rounded-full bg-accent" aria-hidden />
          Running on this device · keep this tab open
        </span>
        <Button variant="danger" size="sm" onClick={cancel}>
          Cancel transcription
        </Button>
      </>
    ) : phase === 'installing' ? (
      <span className="flex items-center gap-2 text-[10.5px] text-faint">
        <span className="size-1.5 rounded-full bg-accent" aria-hidden />
        One-time download · cached files are kept if you cancel and retry
      </span>
    ) : phase === 'done' ? (
      <>
        <Button
          variant="ghost"
          size="sm"
          onClick={() => {
            setPhase('setup');
            setResult(null);
          }}
        >
          Generate again
        </Button>
        <Button
          variant="primary"
          size="sm"
          className="ml-auto"
          onClick={() => onOpenChange(false)}
          leading={<CheckCircle2 className="size-3.5" />}
        >
          Review captions
        </Button>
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
          onClick={() => void start('generate')}
          leading={<Sparkles className="size-3.5" />}
        >
          Try again
        </Button>
      </>
    ) : (
      <>
        <Button variant="ghost" size="sm" onClick={() => onOpenChange(false)}>
          {summary ? 'Cancel' : 'Close'}
        </Button>
        {summary ? (
          <div className="ml-auto flex items-center gap-1.5">
            {!ready ? (
              <Button
                variant="ghost"
                size="sm"
                onClick={() => void start('install')}
                disabled={status === null}
              >
                Download only
              </Button>
            ) : null}
            <Button
              variant="primary"
              size="sm"
              onClick={() => void start('generate')}
              leading={<Sparkles className="size-3.5" />}
            >
              {ready
                ? existing > 0
                  ? 'Replace captions'
                  : 'Generate captions'
                : 'Download & generate'}
            </Button>
          </div>
        ) : null}
      </>
    );

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={
        phase === 'done'
          ? 'Captions ready'
          : phase === 'error'
            ? failedAt === 'install'
              ? 'The caption model could not be downloaded'
              : 'Captions could not be generated'
            : phase === 'installing'
              ? 'Downloading the caption model'
              : 'Generate captions'
      }
      description={
        phase === 'setup'
          ? 'Whisper listens to the timeline on this device and lays word-level captions onto the track. Nothing is uploaded.'
          : phase === 'installing'
            ? 'The weights are downloaded once and stored in this browser so later runs work offline.'
            : phase === 'working'
              ? 'Mixing the audible clips, then transcribing speech in a worker.'
              : undefined
      }
      icon={<CaptionsIcon className="size-4" />}
      size="md"
      dismissible={phase !== 'working' && phase !== 'installing'}
      busy={phase === 'working' || phase === 'installing'}
      footer={footer}
    >
      {phase === 'setup' ? (
        <div className="space-y-3">
          <div className="flex items-center gap-3 rounded-sm border border-line bg-surface p-2.5">
            <div className="grid size-10 shrink-0 place-items-center rounded-sm border border-line-strong bg-panel text-muted">
              <AudioLines className="size-4" aria-hidden />
            </div>
            <div className="min-w-0 flex-1">
              <p className="text-xs font-medium text-ink">
                {summary
                  ? `${summary.clips} audible clip${summary.clips === 1 ? '' : 's'} · ${formatDuration(summary.duration)}`
                  : 'No audible audio on the timeline'}
              </p>
              <p className="mt-0.5 text-[10.5px] leading-4 text-faint">
                {summary
                  ? 'The full timeline is mixed to 16 kHz mono before transcription.'
                  : 'Import a recording with a microphone or system audio, add a voiceover, or unmute the audio track.'}
              </p>
            </div>
            {existing > 0 ? (
              <Badge tone="warning" className="shrink-0">
                {existing} existing
              </Badge>
            ) : null}
          </div>

          {!summary ? (
            <div className="flex gap-2 rounded-sm border border-warning/30 bg-warning-soft p-3 text-[10.5px] leading-4 text-muted">
              <TriangleAlert className="mt-0.5 size-3.5 shrink-0 text-warning" aria-hidden />
              <p>
                There is nothing to transcribe yet. A screen-only capture with no microphone has no
                audio; record again with the mic on, or import a voiceover.
              </p>
            </div>
          ) : null}

          {summary ? (
            <>
              <ModelStatusCard
                label={MODEL_LABEL}
                status={status}
                variantLabel={variantLabel(variant)}
                error={installError}
                onInstall={() => void start('install')}
                onCancel={cancel}
                onClear={() => void clearWeights()}
              />

              <Field
                label="Spoken language"
                hint="Auto detect works for most takes. Choose a language if the result mixes languages."
              >
                <Select
                  aria-label="Spoken language"
                  value={language}
                  onValueChange={setLanguage}
                  options={LANGUAGE_OPTIONS}
                />
              </Field>

              {existing > 0 ? (
                <p className="rounded-sm border border-line bg-sunken px-3 py-2 text-[10.5px] leading-4 text-faint">
                  Generating replaces the {existing} existing caption
                  {existing === 1 ? '' : 's'} on this project. You can undo it afterwards.
                </p>
              ) : null}
            </>
          ) : null}
        </div>
      ) : null}

      {phase === 'installing' ? (
        <div className="space-y-3">
          <ModelStatusCard
            label={MODEL_LABEL}
            status={status}
            variantLabel={variantLabel(variant)}
            progress={installView}
            onInstall={() => void start('install')}
            onCancel={cancel}
            onClear={() => void clearWeights()}
          />
          <p className="text-[10.5px] leading-4 text-faint">
            The model is served from Hugging Face and stored in this browser. If the download stops,
            retry — cached files are kept and only the missing ones are fetched again.
          </p>
        </div>
      ) : null}

      {phase === 'working' ? (
        <div className="space-y-5 py-1">
          <div className="flex items-center justify-between gap-4">
            <span className="flex min-w-0 items-center gap-2 text-xs font-medium text-ink">
              <span className="size-1.5 shrink-0 rounded-full bg-accent" aria-hidden />
              <span className="truncate">{message}</span>
            </span>
            <span className="font-mono text-[13px] tabular-nums text-ink" aria-live="polite">
              {percent}%
            </span>
          </div>
          <div
            role="progressbar"
            aria-label="Caption generation progress"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={percent}
            className="h-1 overflow-hidden rounded-full bg-raised"
          >
            <div
              className="h-full origin-left rounded-full bg-accent transition-transform duration-200 ease-[var(--ease-out)]"
              style={{ transform: `scaleX(${Math.min(1, Math.max(0, ratio))})` }}
            />
          </div>
          <p className="rounded-sm border border-line bg-surface px-3 py-2 text-[10.5px] leading-4 text-faint">
            Speech recognition runs in a Web Worker with WebGPU when available, falling back to WASM
            automatically. The weights are cached, so later runs work offline.
          </p>
        </div>
      ) : null}

      {phase === 'done' && result ? (
        <div className="space-y-5">
          <div className="flex flex-col items-center gap-3 py-3 text-center">
            <div className="grid size-12 place-items-center rounded-full border border-success/30 bg-success-soft text-success">
              <CheckCircle2 className="size-6" aria-hidden />
            </div>
            <div>
              <p className="text-[15px] font-[560] text-ink">
                {result.captions.length} caption{result.captions.length === 1 ? '' : 's'} on the
                timeline
              </p>
              <p className="mt-1 text-[11.5px] leading-5 text-muted">
                Word timings are preserved. Double-click a caption block to edit the words, or
                change style in the inspector.
              </p>
            </div>
          </div>
          <div className="grid grid-cols-3 divide-x divide-line rounded-sm border border-line bg-surface">
            <div className="p-2">
              <span className="text-[10px] uppercase tracking-[0.08em] text-faint">Language</span>
              <span className="mt-1 block text-[11.5px] text-ink">
                {language === 'auto'
                  ? languageLabel(result.transcript.language)
                  : languageLabel(language)}
              </span>
            </div>
            <div className="p-2">
              <span className="text-[10px] uppercase tracking-[0.08em] text-faint">Audio</span>
              <span className="mt-1 block font-mono text-[11.5px] tabular-nums text-ink">
                {formatDuration(result.duration)}
              </span>
            </div>
            <div className="p-2">
              <span className="text-[10px] uppercase tracking-[0.08em] text-faint">Words</span>
              <span className="mt-1 block font-mono text-[11.5px] tabular-nums text-ink">
                {result.captions
                  .reduce((total, caption) => total + caption.words.length, 0)
                  .toLocaleString()}
              </span>
            </div>
          </div>
          {result.warnings.length > 0 ? (
            <p className="rounded-sm border border-warning/30 bg-warning-soft px-3 py-2 text-[10.5px] leading-4 text-muted">
              {result.warnings[0]}
            </p>
          ) : null}
        </div>
      ) : null}

      {phase === 'error' && error ? (
        <div className="space-y-3">
          <div
            role="alert"
            className="flex gap-3 rounded-sm border border-danger/30 bg-danger-soft p-3"
          >
            <TriangleAlert className="mt-0.5 size-4 shrink-0 text-danger-ink" aria-hidden />
            <div className="min-w-0">
              <p className="text-xs font-medium text-ink">Nothing was changed</p>
              <p className="mt-1 text-[11px] leading-5 text-muted">{error}</p>
            </div>
          </div>
          {status ? (
            <ModelStatusCard
              label={MODEL_LABEL}
              status={status}
              variantLabel={variantLabel(variant)}
              error={installError}
              onInstall={() => void start('install')}
              onCancel={cancel}
              onClear={() => void clearWeights()}
            />
          ) : null}
          <p className="text-[10.5px] leading-4 text-faint">
            Weights download from huggingface.co; the recognition runtime downloads its WASM kernel
            from cdn.jsdelivr.net on first use. Both need a normal CORS/CORP response because the
            editor is cross-origin isolated. If this network blocks them, self-host the files (see
            public/models/README.md).
          </p>
        </div>
      ) : null}
    </Dialog>
  );
}
