import { Pause, Play, Scissors } from 'lucide-react';
import { useEffect, useRef } from 'react';
import { useProjectStore } from '@/state/projectStore';
import { transport } from '@/state/transport';
import { useTransportPlaying } from '@/state/useTransport';
import { Button } from '@/ui/Button';
import { formatTimecode } from './timecode';
import { buildTicks, timeToX } from './timelineMath';

function TransportClock() {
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
      className="min-w-[74px] rounded-md bg-black/40 px-2 py-1 text-center font-mono text-[12px] tabular-nums text-zinc-300"
    >
      00:00.00
    </span>
  );
}

interface TimelineRulerProps {
  duration: number;
  pixelsPerSecond: number;
  onSeek: (clientX: number, element: HTMLElement) => void;
}

export function TimelineRuler({ duration, pixelsPerSecond, onSeek }: TimelineRulerProps) {
  const ref = useRef<HTMLDivElement>(null);
  const dragging = useRef(false);
  const ticks = buildTicks(duration, pixelsPerSecond);

  return (
    <div
      ref={ref}
      className="relative h-[30px] flex-1 cursor-ew-resize select-none"
      onPointerDown={(event) => {
        dragging.current = true;
        event.currentTarget.setPointerCapture(event.pointerId);
        onSeek(event.clientX, event.currentTarget);
      }}
      onPointerMove={(event) => {
        if (dragging.current) onSeek(event.clientX, event.currentTarget);
      }}
      onPointerUp={() => {
        dragging.current = false;
      }}
      onPointerCancel={() => {
        dragging.current = false;
      }}
    >
      {ticks.map((tick) => (
        <div
          key={tick.time}
          className="absolute top-0 flex h-full flex-col justify-end"
          style={{ left: timeToX(tick.time, pixelsPerSecond) }}
        >
          <span
            className="absolute top-1.5 pl-1.5 text-[10px] font-medium tabular-nums text-zinc-500"
            style={{ left: 0 }}
          >
            {tick.label}
          </span>
          <span className="h-2 w-px bg-white/15" />
        </div>
      ))}
    </div>
  );
}

interface ToolbarProps {
  pixelsPerSecond: number;
  onZoom: (value: number) => void;
}

export function TimelineToolbar({ pixelsPerSecond, onZoom }: ToolbarProps) {
  const playing = useTransportPlaying();
  const selectedClipId = useProjectStore((state) => state.selectedClipId);
  const addTrack = useProjectStore((state) => state.addTrack);
  const splitClip = useProjectStore((state) => state.splitClip);

  const split = () => {
    if (selectedClipId) splitClip(selectedClipId, transport.time);
  };

  return (
    <div className="flex h-10 shrink-0 items-center gap-1.5 border-b border-white/5 bg-[#080c12] px-2.5">
      <Button
        variant="primary"
        size="sm"
        className="size-7 rounded-md p-0"
        onClick={() => transport.toggle()}
        aria-label={playing ? 'Pause' : 'Play'}
      >
        {playing ? <Pause className="size-3.5" /> : <Play className="size-3.5 translate-x-px" />}
      </Button>
      <TransportClock />
      <div className="mx-1 h-4 w-px bg-white/10" />
      <Button
        size="sm"
        variant="ghost"
        onClick={split}
        disabled={!selectedClipId}
        title="Split at playhead (B)"
      >
        <Scissors className="size-3.5" />
        Split
      </Button>
      <div className="mx-1 h-4 w-px bg-white/10" />
      <Button size="sm" variant="ghost" onClick={() => addTrack('video')}>
        + Video track
      </Button>
      <Button size="sm" variant="ghost" onClick={() => addTrack('audio')}>
        + Audio track
      </Button>
      <div className="ml-auto flex items-center gap-2">
        <span className="text-[10px] uppercase tracking-widest text-zinc-600">Zoom</span>
        <input
          type="range"
          min={30}
          max={240}
          step={10}
          value={pixelsPerSecond}
          onChange={(event) => onZoom(Number(event.target.value))}
          className="h-1 w-24 cursor-pointer accent-emerald-400"
          aria-label="Timeline zoom"
        />
      </div>
    </div>
  );
}

interface PlayheadProps {
  pixelsPerSecond: number;
  labelWidth: number;
  top: number;
  height: number;
}

export function Playhead({ pixelsPerSecond, labelWidth, top, height }: PlayheadProps) {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const update = () => {
      if (ref.current) {
        ref.current.style.transform = `translateX(${labelWidth + transport.time * pixelsPerSecond}px)`;
      }
    };
    update();
    return transport.subscribe(update);
  }, [labelWidth, pixelsPerSecond]);

  return (
    <div
      ref={ref}
      className="pointer-events-none absolute z-30 w-px bg-emerald-400"
      style={{ top, height, left: 0, willChange: 'transform' }}
      data-testid="playhead"
    >
      <span className="absolute -left-[5px] -top-[1px] size-[11px] rounded-b-sm bg-emerald-400" />
    </div>
  );
}
