import {
  AudioLines,
  Captions as CaptionsIcon,
  CheckCircle2,
  Cpu,
  Sparkles,
  TriangleAlert,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { formatDuration } from '@/editor/timeline/timecode';
import { formatBytes, getModel, isWhisperModelCached } from '@/ml/models';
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

type Phase = 'setup' | 'working' | 'done' | 'error';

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

function formatPercent(ratio: number): number {
  return Math.round(Math.min(1, Math.max(0, ratio)) * 100);
}

function languageLabel(code: string | null): string {
  if (!code) return 'Auto detect';
  return LANGUAGE_OPTIONS.find((option) => option.value === code)?.label ?? code.toUpperCase();
}

export function GenerateCaptionsDialog({
  open,
  onOpenChange,
  project,
  onGenerated,
}: GenerateCaptionsDialogProps) {
  const [phase, setPhase] = useState<Phase>('setup');
  const [language, setLanguage] = useState('auto');
  const [cached, setCached] = useState<boolean | null>(null);
  const [ratio, setRatio] = useState(0);
  const [message, setMessage] = useState('Mixing timeline audio');
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<GeneratedCaptions | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const runRef = useRef(0);

  const summary = summarizeProjectAudio(project);
  const existing = project.captions.length;

  useEffect(() => {
    if (!open) {
      abortRef.current?.abort();
      return;
    }
    setPhase('setup');
    setRatio(0);
    setMessage('Mixing timeline audio');
    setError(null);
    setResult(null);
    setCached(null);
    let alive = true;
    void isWhisperModelCached()
      .then((ready) => {
        if (alive) setCached(ready);
      })
      .catch(() => {
        if (alive) setCached(false);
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
    setPhase('setup');
    setRatio(0);
    setMessage('Mixing timeline audio');
  };

  const start = async () => {
    if (!summary || phase === 'working') return;
    const run = runRef.current + 1;
    runRef.current = run;
    const controller = new AbortController();
    abortRef.current = controller;
    setPhase('working');
    setRatio(0);
    setMessage('Mixing timeline audio');
    setError(null);
    setResult(null);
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
      setCached(true);
      setPhase('done');
      toast.success(
        `${generated.captions.length} caption${generated.captions.length === 1 ? '' : 's'} added`,
        'Transcribed on this device. Edit the words in the timeline or the inspector.',
      );
    } catch (cause) {
      if (runRef.current !== run) return;
      if (cause instanceof DOMException && cause.name === 'AbortError') {
        setPhase('setup');
        return;
      }
      const nextError = describeError(cause);
      setError(nextError);
      setPhase('error');
      toast.error('Captions could not be generated', nextError);
    } finally {
      if (runRef.current === run) abortRef.current = null;
    }
  };

  const percent = formatPercent(ratio);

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
          onClick={() => void start()}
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
          <Button
            variant="primary"
            size="sm"
            className="ml-auto"
            onClick={() => void start()}
            leading={<Sparkles className="size-3.5" />}
          >
            {cached === false
              ? 'Download & generate'
              : existing > 0
                ? 'Replace captions'
                : 'Generate captions'}
          </Button>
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
            ? 'Captions could not be generated'
            : 'Generate captions'
      }
      description={
        phase === 'setup'
          ? 'Whisper listens to the timeline on this device and lays word-level captions onto the track. Nothing is uploaded.'
          : phase === 'working'
            ? 'Mixing the audible clips, then transcribing speech in a worker.'
            : undefined
      }
      icon={<CaptionsIcon className="size-4" />}
      size="md"
      dismissible={phase !== 'working'}
      busy={phase === 'working'}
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
              <div className="flex items-center gap-3 rounded-sm border border-line bg-surface p-2.5">
                <div className="grid size-10 shrink-0 place-items-center rounded-sm border border-line-strong bg-panel text-muted">
                  <Cpu className="size-4" aria-hidden />
                </div>
                <div className="min-w-0 flex-1">
                  <p className="flex items-center gap-1.5 text-xs font-medium text-ink">
                    {MODEL_LABEL}
                    <Badge tone={cached ? 'success' : 'neutral'}>
                      {cached === null ? 'Checking' : cached ? 'Cached' : 'First run'}
                    </Badge>
                  </p>
                  <p className="mt-0.5 text-[10.5px] leading-4 text-faint">
                    {cached
                      ? 'Ready from this browser’s model cache. No download needed.'
                      : `Downloads about ${formatBytes(WHISPER_MODEL.approxBytes)} once, then works offline.`}
                  </p>
                </div>
              </div>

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
            Speech recognition runs in a Web Worker with WebGPU when available. The first run also
            downloads the model; later runs use the cache and work offline.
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
      ) : null}
    </Dialog>
  );
}
