import { Maximize2, Minimize2, Pause, Play } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { PreviewCanvas } from '@/editor/preview/PreviewCanvas';
import { formatTimecode } from '@/editor/timeline/timecode';
import { useProjectStore } from '@/state/projectStore';
import { allClips, projectDuration } from '@/state/schema';
import { transport } from '@/state/transport';
import { useTransportPlaying } from '@/state/useTransport';
import { cn, IconButton } from '@/ui';
import { toast } from '@/ui/toast';
import { WelcomeState } from './WelcomeState';

const GRAIN =
  "url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='140' height='140'%3E%3Cfilter id='n'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='0.85' numOctaves='3' stitchTiles='stitch'/%3E%3CfeColorMatrix type='saturate' values='0'/%3E%3C/filter%3E%3Crect width='140' height='140' filter='url(%23n)'/%3E%3C/svg%3E\")";

function TransportReadout() {
  const ref = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const update = () => {
      if (ref.current) ref.current.textContent = formatTimecode(transport.time, true);
    };
    update();
    return transport.subscribe(update);
  }, []);
  return (
    <span
      ref={ref}
      className="min-w-[58px] text-center font-mono text-[10.5px] tabular-nums text-muted"
    >
      00:00.00
    </span>
  );
}

interface PreviewPaneProps {
  onImport: () => void;
  onOpenShortcuts: () => void;
}

/** Center column: a 36px strip, the WebGL stage and the empty state. */
export function PreviewPane({ onImport, onOpenShortcuts }: PreviewPaneProps) {
  const project = useProjectStore((state) => state.project);
  const playing = useTransportPlaying();
  const clips = allClips(project);
  const empty = clips.length === 0;
  const duration = empty ? 0 : projectDuration(project);
  const paneRef = useRef<HTMLDivElement>(null);
  const [fullscreen, setFullscreen] = useState(false);

  useEffect(() => {
    const onChange = () => setFullscreen(document.fullscreenElement === paneRef.current);
    document.addEventListener('fullscreenchange', onChange);
    return () => document.removeEventListener('fullscreenchange', onChange);
  }, []);

  const toggleFullscreen = () => {
    const pane = paneRef.current;
    if (!pane) return;
    if (document.fullscreenElement === pane) {
      void document.exitFullscreen().catch(() => undefined);
      return;
    }
    void pane.requestFullscreen().catch(() => {
      toast.info('Full screen is unavailable', 'Your browser blocked the request.');
    });
  };

  return (
    <div ref={paneRef} className="flex min-h-0 min-w-0 flex-1 flex-col bg-canvas">
      <div className="flex h-9 shrink-0 items-center gap-2 border-b border-line bg-panel px-3">
        <span className="flex shrink-0 items-center gap-1.5 text-[11px] font-medium text-ink">
          <span
            className={cn('size-1.5 rounded-full', playing ? 'bg-accent' : 'bg-ghost')}
            aria-hidden
          />
          Preview
        </span>
        <span className="h-3 w-px shrink-0 bg-line" aria-hidden />
        <span className="hidden shrink-0 font-mono text-[10.5px] tabular-nums text-faint sm:inline">
          {project.canvas.width}×{project.canvas.height}
        </span>
        <span className="hidden shrink-0 text-[10.5px] text-faint md:inline">
          {empty
            ? 'Empty timeline'
            : `${clips.length} clip${clips.length === 1 ? '' : 's'} · ${formatTimecode(duration)}`}
        </span>
        <div className="ml-auto flex shrink-0 items-center gap-1">
          <TransportReadout />
          <IconButton
            label="Transport"
            tooltip={playing ? 'Pause (Space)' : 'Play (Space)'}
            size="sm"
            onClick={() => transport.toggle()}
          >
            {playing ? <Pause /> : <Play className="translate-x-px" />}
          </IconButton>
          <span className="mx-0.5 h-4 w-px bg-line" aria-hidden />
          <IconButton
            label={fullscreen ? 'Exit full screen' : 'Full screen preview'}
            tooltip={fullscreen ? 'Exit full screen' : 'Full screen preview'}
            size="sm"
            aria-pressed={fullscreen}
            onClick={toggleFullscreen}
          >
            {fullscreen ? <Minimize2 /> : <Maximize2 />}
          </IconButton>
        </div>
      </div>

      <div className="relative flex min-h-0 flex-1 flex-col overflow-hidden">
        <PreviewCanvas />
        <div
          className="pointer-events-none absolute inset-0 z-10"
          style={{ backgroundImage: GRAIN, backgroundRepeat: 'repeat', opacity: 0.016 }}
          aria-hidden
        />
        {empty ? <WelcomeState onImport={onImport} onOpenShortcuts={onOpenShortcuts} /> : null}
      </div>
    </div>
  );
}
