import { Mic, RotateCcw, Square } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Button, cn, Dialog, Field, Input } from '@/ui';
import { toast } from '@/ui/toast';
import type { VoiceoverTake } from './types';
import { describeMicError, formatRecordingTime, pickAudioMimeType } from './voiceover';

interface VoiceoverDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onRecorded: (take: VoiceoverTake) => void;
}

type Phase = 'ready' | 'recording' | 'review';

interface Take {
  blob: Blob;
  url: string;
  duration: number;
}

const BAR_COUNT = 36;

interface MeterBar {
  id: string;
  height: number;
  delay: number;
  duration: number;
}

function meterBars(): MeterBar[] {
  return Array.from({ length: BAR_COUNT }, (_, index) => {
    const wave = Math.abs(Math.sin(index * 0.65)) * 0.65 + Math.abs(Math.sin(index * 0.21));
    return {
      id: `meter-${index}`,
      height: Math.round(10 + Math.min(wave, 1.4) * 26),
      delay: (index % 9) * 70,
      duration: 900 + (index % 5) * 120,
    };
  });
}

export function VoiceoverDialog({ open, onOpenChange, onRecorded }: VoiceoverDialogProps) {
  const [phase, setPhase] = useState<Phase>('ready');
  const [elapsed, setElapsed] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [take, setTake] = useState<Take | null>(null);
  const [name, setName] = useState('Voiceover');
  const streamRef = useRef<MediaStream | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const startedAtRef = useRef(0);
  const durationRef = useRef(0);
  const intervalRef = useRef<number | null>(null);
  const takeUrlRef = useRef<string | null>(null);
  const mountedRef = useRef(true);
  const bars = useRef(meterBars()).current;

  const stopTracks = useCallback(() => {
    for (const track of streamRef.current?.getTracks() ?? []) track.stop();
    streamRef.current = null;
  }, []);

  const stopTimer = useCallback(() => {
    if (intervalRef.current !== null) window.clearInterval(intervalRef.current);
    intervalRef.current = null;
  }, []);

  const discardTake = useCallback(() => {
    if (takeUrlRef.current) URL.revokeObjectURL(takeUrlRef.current);
    takeUrlRef.current = null;
    setTake(null);
  }, []);

  const reset = useCallback(() => {
    stopTimer();
    stopTracks();
    recorderRef.current = null;
    chunksRef.current = [];
    durationRef.current = 0;
    setElapsed(0);
    setPhase('ready');
    setError(null);
    setName('Voiceover');
    discardTake();
  }, [discardTake, stopTimer, stopTracks]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      stopTimer();
      stopTracks();
      if (takeUrlRef.current) URL.revokeObjectURL(takeUrlRef.current);
    };
  }, [stopTimer, stopTracks]);

  useEffect(() => {
    if (!open) reset();
  }, [open, reset]);

  const finishRecording = useCallback(() => {
    stopTimer();
    stopTracks();
    const duration = Math.max(durationRef.current, 0.1);
    const chunks = chunksRef.current;
    chunksRef.current = [];
    if (chunks.length === 0) {
      setPhase('ready');
      setError('Nothing was captured. Check the microphone and try again.');
      return;
    }
    const type = recorderRef.current?.mimeType || chunks[0]?.type || 'audio/webm';
    const blob = new Blob(chunks, { type });
    const url = URL.createObjectURL(blob);
    if (takeUrlRef.current) URL.revokeObjectURL(takeUrlRef.current);
    takeUrlRef.current = url;
    setTake({ blob, url, duration });
    setPhase('review');
  }, [stopTimer, stopTracks]);

  const startRecording = async () => {
    setError(null);
    discardTake();
    setPhase('ready');
    try {
      if (!navigator.mediaDevices?.getUserMedia) {
        throw new Error('This browser does not expose microphone capture.');
      }
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      });
      if (!mountedRef.current) {
        for (const track of stream.getTracks()) track.stop();
        return;
      }
      const mimeType = pickAudioMimeType();
      const recorder = mimeType
        ? new MediaRecorder(stream, { mimeType })
        : new MediaRecorder(stream);
      streamRef.current = stream;
      recorderRef.current = recorder;
      chunksRef.current = [];
      recorder.ondataavailable = (event) => {
        if (event.data.size > 0) chunksRef.current.push(event.data);
      };
      recorder.onerror = () => {
        stopTimer();
        stopTracks();
        setPhase('ready');
        setError('Recording stopped unexpectedly. Try a shorter take.');
      };
      recorder.onstop = () => finishRecording();
      startedAtRef.current = performance.now();
      durationRef.current = 0;
      setElapsed(0);
      recorder.start(250);
      setPhase('recording');
      intervalRef.current = window.setInterval(() => {
        const seconds = (performance.now() - startedAtRef.current) / 1000;
        durationRef.current = seconds;
        setElapsed(seconds);
      }, 100);
    } catch (cause) {
      const message = describeMicError(cause);
      setError(message);
      setPhase('ready');
      toast.error('Microphone unavailable', message);
    }
  };

  const stopRecording = () => {
    durationRef.current = (performance.now() - startedAtRef.current) / 1000;
    setElapsed(durationRef.current);
    stopTimer();
    const recorder = recorderRef.current;
    if (recorder && recorder.state !== 'inactive') recorder.stop();
  };

  const confirmTake = () => {
    if (!take) return;
    onRecorded({
      blob: take.blob,
      duration: Number(take.duration.toFixed(2)),
      name: name.trim() || 'Voiceover',
    });
    toast.success('Voiceover captured', 'It is in the media bin and ready for the timeline.');
    onOpenChange(false);
  };

  const footer =
    phase === 'recording' ? (
      <>
        <span className="mr-auto flex items-center gap-2 text-[11px] text-muted">
          <span className="size-1.5 rounded-full bg-danger" aria-hidden />
          Recording
        </span>
        <Button
          variant="danger"
          size="sm"
          onClick={stopRecording}
          leading={<Square className="size-3" />}
        >
          Stop recording
        </Button>
      </>
    ) : phase === 'review' ? (
      <>
        <Button
          variant="ghost"
          size="sm"
          onClick={startRecording}
          leading={<RotateCcw className="size-3.5" />}
        >
          Retake
        </Button>
        <div className="ml-auto flex items-center gap-2">
          <Button variant="ghost" size="sm" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button variant="primary" size="sm" onClick={confirmTake}>
            Use voiceover
          </Button>
        </div>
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
          onClick={startRecording}
          leading={<Mic className="size-3.5" />}
        >
          Start recording
        </Button>
      </>
    );

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title="Record voiceover"
      description="Mic only, nothing leaves this device. The take lands in your media bin with its exact length."
      icon={<Mic className="size-4" />}
      size="md"
      dismissible={phase !== 'recording'}
      footer={footer}
    >
      <div className="space-y-4">
        <div className="relative overflow-hidden rounded-md border border-line bg-surface px-4 py-5">
          {phase === 'review' && take ? (
            <div className="space-y-3">
              <div className="flex items-baseline justify-between">
                <span className="text-[11.5px] font-medium text-ink">Take ready</span>
                <span className="font-mono text-[11px] tabular-nums text-muted">
                  {formatRecordingTime(take.duration)}
                </span>
              </div>
              {/* biome-ignore lint/a11y/useMediaCaption: user-recorded voiceover has no transcript yet */}
              <audio
                src={take.url}
                controls
                className="h-9 w-full"
                aria-label="Voiceover preview"
              />
            </div>
          ) : (
            <div className="flex h-[76px] flex-col items-center justify-center gap-3">
              <div className="flex h-12 items-center gap-[3px]" aria-hidden>
                {bars.map((bar) => (
                  <span
                    key={bar.id}
                    className={cn(
                      'w-1 rounded-full',
                      phase === 'recording' ? 'animate-pulse-soft bg-accent/80' : 'bg-accent/25',
                    )}
                    style={{
                      height:
                        phase === 'recording'
                          ? `${bar.height}px`
                          : `${Math.round(bar.height * 0.55)}px`,
                      animationDelay: `${bar.delay}ms`,
                      animationDuration: `${bar.duration}ms`,
                    }}
                  />
                ))}
              </div>
              <div className="flex items-center gap-2 font-mono text-[12px] tabular-nums text-ink">
                {phase === 'recording' ? (
                  <>
                    <span className="size-1.5 rounded-full bg-danger" aria-hidden />
                    <span className="text-danger-ink">REC</span>
                    <span>{formatRecordingTime(elapsed)}</span>
                  </>
                ) : (
                  <span className="font-sans text-[11.5px] font-medium text-muted">
                    Ready when you are
                  </span>
                )}
              </div>
            </div>
          )}
        </div>

        {phase === 'review' ? (
          <Field label="Take name" htmlFor="voiceover-name">
            <Input
              id="voiceover-name"
              value={name}
              inputSize="sm"
              onChange={(event) => setName(event.target.value)}
            />
          </Field>
        ) : null}

        {error ? (
          <p
            role="alert"
            className="rounded-sm border border-danger/30 bg-danger-soft px-3 py-2 text-[11px] leading-4 text-danger-ink"
          >
            {error}
          </p>
        ) : null}

        {phase !== 'review' ? (
          <p className="text-[10.5px] leading-4 text-faint">
            Uses your default microphone. The timer is measured locally; the file is stored in this
            browser until you export.
          </p>
        ) : null}
      </div>
    </Dialog>
  );
}
