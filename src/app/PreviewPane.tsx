import { Pause, Play, Scan } from 'lucide-react';
import { useEffect, useRef } from 'react';
import { PreviewCanvas } from '@/editor/preview/PreviewCanvas';
import { formatTimecode } from '@/editor/timeline/timecode';
import { useProjectStore } from '@/state/projectStore';
import { allClips, projectDuration } from '@/state/schema';
import { transport } from '@/state/transport';
import { useTransportPlaying } from '@/state/useTransport';
import { IconButton } from '@/ui';
import { WelcomeState } from './WelcomeState';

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
      className="min-w-[62px] text-center font-mono text-[10.5px] tabular-nums text-muted"
    >
      00:00.00
    </span>
  );
}

interface PreviewPaneProps {
  onImport: () => void;
  onOpenShortcuts: () => void;
}

/** Center column: metadata strip, WebGL preview and the empty state. */
export function PreviewPane({ onImport, onOpenShortcuts }: PreviewPaneProps) {
  const project = useProjectStore((state) => state.project);
  const playing = useTransportPlaying();
  const clips = allClips(project);
  const empty = clips.length === 0;
  const duration = projectDuration(project);

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      <div className="flex h-9 shrink-0 items-center gap-2 border-b border-line bg-surface/40 px-3">
        <span className="flex items-center gap-1.5 rounded-md bg-white/[0.055] px-2 py-1 text-[10.5px] font-medium text-zinc-200">
          <span className={`size-1.5 rounded-full ${playing ? 'bg-accent' : 'bg-zinc-600'}`} />
          Preview
        </span>
        <span className="hidden font-mono text-[9.5px] tabular-nums text-faint sm:inline">
          {project.canvas.width}×{project.canvas.height}
        </span>
        <span className="hidden text-[9.5px] uppercase tracking-[0.14em] text-ghost md:inline">
          {clips.length} clip{clips.length === 1 ? '' : 's'} · {formatTimecode(duration)}
        </span>
        <div className="ml-auto flex items-center gap-1.5">
          <TransportReadout />
          <IconButton
            label={playing ? 'Pause' : 'Play'}
            tooltip={playing ? 'Pause (Space)' : 'Play (Space)'}
            size="xs"
            onClick={() => transport.toggle()}
          >
            {playing ? <Pause /> : <Play className="translate-x-px" />}
          </IconButton>
          <span className="ml-1 flex items-center gap-1 rounded border border-line bg-black/25 px-1.5 py-0.5 text-[9px] uppercase tracking-wider text-ghost">
            <Scan className="size-2.5" />
            Fit
          </span>
        </div>
      </div>

      <div className="relative flex min-h-0 flex-1 flex-col overflow-hidden">
        <PreviewCanvas />
        {empty ? <WelcomeState onImport={onImport} onOpenShortcuts={onOpenShortcuts} /> : null}
      </div>
    </div>
  );
}
