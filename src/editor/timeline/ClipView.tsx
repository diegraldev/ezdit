import { Mic, Monitor, UserRound, Volume2 } from 'lucide-react';
import { type PointerEvent as ReactPointerEvent, useRef, useState } from 'react';
import { useProjectStore } from '@/state/projectStore';
import type { Clip, ClipKind } from '@/state/schema';
import { cn } from '@/ui/cn';

const CLIP_STYLES: Record<ClipKind, { shell: string; badge: string; icon: typeof Monitor }> = {
  screen: {
    shell: 'border-emerald-400/35 bg-emerald-500/15 hover:bg-emerald-500/20',
    badge: 'bg-emerald-400/80',
    icon: Monitor,
  },
  webcam: {
    shell: 'border-sky-400/35 bg-sky-500/15 hover:bg-sky-500/20',
    badge: 'bg-sky-400/80',
    icon: UserRound,
  },
  video: {
    shell: 'border-indigo-400/35 bg-indigo-500/15 hover:bg-indigo-500/20',
    badge: 'bg-indigo-400/80',
    icon: Monitor,
  },
  image: {
    shell: 'border-fuchsia-400/35 bg-fuchsia-500/15 hover:bg-fuchsia-500/20',
    badge: 'bg-fuchsia-400/80',
    icon: Monitor,
  },
  audio: {
    shell: 'border-violet-400/35 bg-violet-500/15 hover:bg-violet-500/20',
    badge: 'bg-violet-400/80',
    icon: Mic,
  },
};

function waveform(clipId: string, bars: number): number[] {
  let seed = 0;
  for (let index = 0; index < clipId.length; index += 1)
    seed = (seed * 31 + clipId.charCodeAt(index)) | 0;
  return Array.from({ length: bars }, (_, index) => {
    seed = (seed * 1664525 + 1013904223) | 0;
    const noise = ((seed >>> 8) & 255) / 255;
    const envelope = 0.35 + 0.65 * Math.abs(Math.sin((index / bars) * Math.PI * 3));
    return 0.18 + noise * envelope * 0.82;
  });
}

const MIN_DURATION = 0.1;

interface ClipViewProps {
  clip: Clip;
  trackId: string;
  pixelsPerSecond: number;
  selected: boolean;
  onSelect: () => void;
}

type GestureMode = 'move' | 'start' | 'end';

export function ClipView({ clip, trackId, pixelsPerSecond, selected, onSelect }: ClipViewProps) {
  const [preview, setPreview] = useState<{ start: number; duration: number } | null>(null);
  const gesture = useRef<{ x: number; mode: GestureMode; start: number; duration: number } | null>(
    null,
  );
  const style = CLIP_STYLES[clip.kind];
  const Icon = style.icon;
  const start = preview?.start ?? clip.start;
  const duration = preview?.duration ?? clip.duration;
  const bars = waveform(clip.id, 56).map((height, index) => ({
    id: `${clip.id}:${index}`,
    height,
  }));

  const begin = (mode: GestureMode) => (event: ReactPointerEvent<HTMLElement>) => {
    event.stopPropagation();
    event.currentTarget.setPointerCapture(event.pointerId);
    onSelect();
    gesture.current = { x: event.clientX, mode, start: clip.start, duration: clip.duration };
  };

  const move = (event: ReactPointerEvent<HTMLElement>) => {
    const active = gesture.current;
    if (!active) return;
    const delta = (event.clientX - active.x) / pixelsPerSecond;
    if (active.mode === 'move') {
      setPreview({ start: Math.max(0, active.start + delta), duration: active.duration });
      return;
    }
    if (active.mode === 'start') {
      const end = active.start + active.duration;
      const nextStart = Math.min(Math.max(active.start + delta, 0), end - MIN_DURATION);
      setPreview({ start: nextStart, duration: end - nextStart });
      return;
    }
    setPreview({
      start: active.start,
      duration: Math.max(MIN_DURATION, active.duration + delta),
    });
  };

  const end = () => {
    const active = gesture.current;
    gesture.current = null;
    if (active && preview) {
      const store = useProjectStore.getState();
      if (active.mode === 'move') store.moveClip(clip.id, trackId, preview.start);
      if (active.mode === 'start') store.trimClip(clip.id, 'start', preview.start);
      if (active.mode === 'end') store.trimClip(clip.id, 'end', preview.start + preview.duration);
    }
    setPreview(null);
  };

  return (
    <div
      className={cn(
        'group absolute top-1 bottom-1 overflow-hidden rounded-md border transition-[background-color,box-shadow] duration-100',
        style.shell,
        selected && 'ring-1 ring-emerald-300/80 ring-offset-1 ring-offset-[#080c12]',
      )}
      style={{
        left: start * pixelsPerSecond,
        width: Math.max(12, duration * pixelsPerSecond),
        touchAction: 'none',
      }}
      data-testid={`clip-${clip.id}`}
      onPointerDown={begin('move')}
      onPointerMove={move}
      onPointerUp={end}
      onPointerCancel={end}
    >
      <div className="pointer-events-none flex h-full flex-col justify-between px-2 py-1">
        <div className="flex min-w-0 items-center gap-1.5">
          <span className={cn('grid size-4 shrink-0 place-items-center rounded-sm', style.badge)}>
            <Icon className="size-2.5 text-[#05070a]" strokeWidth={2.5} />
          </span>
          <span className="truncate text-[11px] font-medium text-zinc-100">{clip.name}</span>
          {clip.muted ? <Volume2 className="size-3 shrink-0 text-zinc-600" /> : null}
        </div>
        {clip.kind === 'audio' ? (
          <div className="flex h-5 items-center gap-[2px] opacity-80">
            {bars.map((bar) => (
              <span
                key={bar.id}
                className="w-[2px] rounded-full bg-violet-300/70"
                style={{ height: `${Math.max(8, bar.height * 100)}%` }}
              />
            ))}
          </div>
        ) : (
          <span className="text-[10px] tabular-nums text-zinc-500">{formatDuration(duration)}</span>
        )}
      </div>
      <span
        className="absolute inset-y-0 left-0 w-2 cursor-ew-resize bg-white/0 transition-colors hover:bg-white/15"
        onPointerDown={begin('start')}
        onPointerMove={move}
        onPointerUp={end}
        onPointerCancel={end}
      />
      <span
        className="absolute inset-y-0 right-0 w-2 cursor-ew-resize bg-white/0 transition-colors hover:bg-white/15"
        onPointerDown={begin('end')}
        onPointerMove={move}
        onPointerUp={end}
        onPointerCancel={end}
      />
    </div>
  );
}

function formatDuration(seconds: number): string {
  const rounded = Math.max(0, seconds);
  return `${rounded.toFixed(1)}s`;
}
