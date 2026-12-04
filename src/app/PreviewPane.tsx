import { Pause, Play, Scan } from 'lucide-react';
import { useEffect, useRef } from 'react';
import { PreviewCanvas } from '@/editor/preview/PreviewCanvas';
import { formatTimecode } from '@/editor/timeline/timecode';
import { useProjectStore } from '@/state/projectStore';
import { allClips } from '@/state/schema';
import { transport } from '@/state/transport';
import { useTransportPlaying } from '@/state/useTransport';
import { IconButton } from '@/ui';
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

/** Center column: a 36px preview strip and the WebGL stage. */
export function PreviewPane({ onImport, onOpenShortcuts }: PreviewPaneProps) {
  const project = useProjectStore((state) => state.project);
  const playing = useTransportPlaying();
  const empty = allClips(project).length === 0;

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col bg-canvas">
      <div className="flex h-9 shrink-0 items-center gap-2 border-b border-line bg-panel px-3">
        <span className="shrink-0 text-[11px] font-medium text-ink">Preview</span>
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
          <span
            role="img"
            aria-label="Fit to stage"
            title="Fit to stage"
            className="ml-1 flex items-center gap-1 px-1 text-[10.5px] text-faint"
          >
            <Scan className="size-3" aria-hidden />
            Fit
          </span>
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
