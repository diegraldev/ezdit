import {
  Eraser,
  Magnet,
  Maximize2,
  MousePointer2,
  Pause,
  Play,
  Scissors,
  Trash2,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { useEffect, useRef } from 'react';
import { transport } from '@/state/transport';
import { useTransportPlaying } from '@/state/useTransport';
import { Button } from '@/ui/Button';
import { cn } from '@/ui/cn';
import { formatTimecode } from './timecode';
import { buildTicks, RULER_HEIGHT, type TimeRange } from './timelineMath';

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
      className="min-w-[76px] rounded-md bg-black/40 px-2 py-1 text-center font-mono text-[12px] tabular-nums text-zinc-300"
    >
      00:00.00
    </span>
  );
}

interface TimelineRulerProps {
  duration: number;
  pixelsPerSecond: number;
  visibleRange: TimeRange;
  onSeek: (clientX: number, element: HTMLElement) => void;
}

export function TimelineRuler({
  duration,
  pixelsPerSecond,
  visibleRange,
  onSeek,
}: TimelineRulerProps) {
  const dragging = useRef(false);
  const ticks = buildTicks(duration, pixelsPerSecond, visibleRange);

  return (
    <div
      className="relative flex-1 cursor-ew-resize select-none"
      style={{ height: RULER_HEIGHT }}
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
          className="pointer-events-none absolute top-0 flex h-full flex-col justify-end"
          style={{ left: tick.time * pixelsPerSecond }}
        >
          {tick.major && tick.label ? (
            <span className="absolute top-1 pl-1.5 text-[10px] font-medium tabular-nums text-zinc-500">
              {tick.label}
            </span>
          ) : null}
          <span className={cn('w-px bg-white/15', tick.major ? 'h-2.5' : 'h-1.5 bg-white/10')} />
        </div>
      ))}
      <RulerPlayhead pixelsPerSecond={pixelsPerSecond} />
    </div>
  );
}

function RulerPlayhead({ pixelsPerSecond }: { pixelsPerSecond: number }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const update = () => {
      if (ref.current) {
        ref.current.style.transform = `translate3d(${transport.time * pixelsPerSecond}px, 0, 0)`;
      }
    };
    update();
    return transport.subscribe(update);
  }, [pixelsPerSecond]);
  return (
    <div
      ref={ref}
      className="pointer-events-none absolute inset-y-0 left-0 z-20 w-px bg-emerald-400"
      style={{ willChange: 'transform' }}
    >
      <span className="absolute -left-[5px] top-0 size-[11px] rounded-b-sm bg-emerald-400 shadow-[0_0_10px_rgba(52,211,153,0.65)]" />
    </div>
  );
}

interface ToolbarProps {
  pixelsPerSecond: number;
  onZoom: (value: number) => void;
  onZoomIn: () => void;
  onZoomOut: () => void;
  onFit: () => void;
  bladeMode: boolean;
  onToggleBlade: () => void;
  snapEnabled: boolean;
  onToggleSnap: () => void;
  selectedCount: number;
  clipCount: number;
  onSplit: () => void;
  onDelete: () => void;
  onRippleDelete: () => void;
}

export function TimelineToolbar({
  pixelsPerSecond,
  onZoom,
  onZoomIn,
  onZoomOut,
  onFit,
  bladeMode,
  onToggleBlade,
  snapEnabled,
  onToggleSnap,
  selectedCount,
  clipCount,
  onSplit,
  onDelete,
  onRippleDelete,
}: ToolbarProps) {
  const playing = useTransportPlaying();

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
      <div className="mx-0.5 h-4 w-px bg-white/10" />

      <ToolButton
        active={!bladeMode}
        label="Select tool (V)"
        onClick={() => {
          if (bladeMode) onToggleBlade();
        }}
      >
        <MousePointer2 className="size-3.5" />
      </ToolButton>
      <ToolButton active={bladeMode} label="Blade tool (C)" onClick={onToggleBlade}>
        <Scissors className="size-3.5" />
      </ToolButton>

      <div className="mx-0.5 h-4 w-px bg-white/10" />
      <Button size="sm" variant="ghost" onClick={onSplit} title="Split at current time (S)">
        <Scissors className="size-3.5" />
        Split
      </Button>
      <Button
        size="sm"
        variant="ghost"
        onClick={onDelete}
        disabled={selectedCount === 0}
        title="Delete selected clips"
      >
        <Trash2 className="size-3.5" />
        Delete
      </Button>
      <Button
        size="sm"
        variant="ghost"
        onClick={onRippleDelete}
        disabled={clipCount === 0}
        title="Ripple delete (⇧ Delete)"
      >
        <Eraser className="size-3.5" />
        Ripple
      </Button>

      <div className="ml-auto flex items-center gap-1.5">
        <button
          type="button"
          title="Snapping"
          aria-label="Toggle snapping"
          aria-pressed={snapEnabled}
          onClick={onToggleSnap}
          className={cn(
            'grid size-6 place-items-center rounded-md transition-colors',
            snapEnabled
              ? 'bg-emerald-400/15 text-emerald-300'
              : 'text-zinc-500 hover:bg-white/5 hover:text-zinc-200',
          )}
        >
          <Magnet className="size-3.5" />
        </button>
        <Button
          size="sm"
          variant="ghost"
          className="size-6 rounded-md p-0"
          onClick={onZoomOut}
          aria-label="Zoom out"
        >
          <ZoomOut className="size-3.5" />
        </Button>
        <input
          type="range"
          min={8}
          max={480}
          step={2}
          value={pixelsPerSecond}
          onChange={(event) => onZoom(Number(event.target.value))}
          className="h-1 w-24 cursor-pointer accent-emerald-400"
          aria-label="Timeline zoom"
        />
        <Button
          size="sm"
          variant="ghost"
          className="size-6 rounded-md p-0"
          onClick={onZoomIn}
          aria-label="Zoom in"
        >
          <ZoomIn className="size-3.5" />
        </Button>
        <Button
          size="sm"
          variant="ghost"
          className="size-6 rounded-md p-0"
          onClick={onFit}
          aria-label="Fit timeline"
          title="Fit timeline"
        >
          <Maximize2 className="size-3.5" />
        </Button>
      </div>
    </div>
  );
}

function ToolButton({
  active,
  label,
  onClick,
  children,
}: {
  active: boolean;
  label: string;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      aria-pressed={active}
      onClick={onClick}
      className={cn(
        'grid size-7 place-items-center rounded-md transition-colors',
        active
          ? 'bg-white/10 text-zinc-100 shadow-[0_1px_0_rgba(255,255,255,0.08)_inset]'
          : 'text-zinc-500 hover:bg-white/5 hover:text-zinc-200',
      )}
    >
      {children}
    </button>
  );
}

interface PlayheadProps {
  pixelsPerSecond: number;
  labelWidth: number;
  height: number;
}

export function Playhead({ pixelsPerSecond, labelWidth, height }: PlayheadProps) {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const update = () => {
      if (ref.current) {
        ref.current.style.transform = `translate3d(${labelWidth + transport.time * pixelsPerSecond}px, 0, 0)`;
      }
    };
    update();
    return transport.subscribe(update);
  }, [labelWidth, pixelsPerSecond]);

  return (
    <div
      ref={ref}
      className="pointer-events-none absolute left-0 z-30 w-px bg-emerald-400"
      style={{ top: 0, height, willChange: 'transform' }}
      data-testid="playhead"
    >
      <span className="absolute -left-[5px] -top-[1px] size-[11px] rounded-b-sm bg-emerald-400" />
    </div>
  );
}
