import { CircleStop, Disc3 } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { formatTimecode } from '@/editor/timeline/timecode';
import { Button } from '@/ui/Button';
import { type ControlPanel, createControlPanel } from './controlPanel';
import { startDisplayCapture, stopStream } from './displayCapture';
import { isControlPanelSupported, openControlPanel } from './pipPanel';

type Status = 'idle' | 'starting' | 'recording';

export function RecordButton() {
  const [status, setStatus] = useState<Status>('idle');
  const [elapsed, setElapsed] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const stream = useRef<MediaStream | null>(null);
  const panel = useRef<ControlPanel | null>(null);
  const pipWindow = useRef<Window | null>(null);
  const interval = useRef<number | null>(null);

  const stop = useCallback(() => {
    if (interval.current !== null) window.clearInterval(interval.current);
    interval.current = null;
    stopStream(stream.current);
    stream.current = null;
    pipWindow.current?.close();
    pipWindow.current = null;
    panel.current = null;
    setStatus('idle');
    setElapsed(0);
  }, []);

  useEffect(() => stop, [stop]);

  const start = async () => {
    setStatus('starting');
    setError(null);
    try {
      const capture = await startDisplayCapture({ includeSystemAudio: true });
      stream.current = capture.stream;
      const controlPanel = createControlPanel(() => stop());
      panel.current = controlPanel;

      const startedAt = performance.now();
      interval.current = window.setInterval(() => {
        setElapsed((performance.now() - startedAt) / 1000);
      }, 250);

      if (isControlPanelSupported()) {
        pipWindow.current = await openControlPanel(controlPanel.element).catch(() => null);
      }
      capture.stream.getVideoTracks()[0]?.addEventListener('ended', () => stop());
      setStatus('recording');
    } catch (cause) {
      setStatus('idle');
      setError(cause instanceof Error ? cause.message : 'Could not start screen capture');
    }
  };

  if (status === 'recording') {
    return (
      <div className="flex items-center gap-2">
        <span className="flex items-center gap-1.5 rounded-md border border-red-400/20 bg-red-500/10 px-2 py-1 text-[11px] font-medium text-red-300">
          <span className="size-1.5 animate-pulse rounded-full bg-red-400" />
          {formatTimecode(elapsed)}
        </span>
        <Button variant="danger" size="sm" onClick={stop}>
          <CircleStop className="size-3.5" />
          Stop
        </Button>
      </div>
    );
  }

  return (
    <div className="flex items-center gap-2">
      {error ? (
        <span className="max-w-40 truncate text-[10px] text-red-400" title={error}>
          {error}
        </span>
      ) : null}
      <Button
        variant="subtle"
        size="sm"
        onClick={start}
        disabled={status === 'starting'}
        title="Capture a screen, window or tab"
      >
        <Disc3 className="size-3.5 text-red-400" />
        {status === 'starting' ? 'Starting…' : 'Capture'}
      </Button>
    </div>
  );
}
