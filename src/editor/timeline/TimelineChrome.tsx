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
import { useProjectStore } from '@/state/projectStore';
import { transport } from '@/state/transport';
import { useTransportPlaying } from '@/state/useTransport';
import { cn, IconButton } from '@/ui';
import { formatTimecode } from './timecode';
import { buildTicks, RULER_HEIGHT, type TimeRange } from './timelineMath';

function TransportClock() {
  const fps = useProjectStore((state) => state.project.canvas.fps);
  const ref = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const update = () => {
      if (ref.current) ref.current.textContent = formatTimecode(transport.time, fps);
    };
    update();
    return transport.subscribe(update);
  }, [fps]);
  return (
    <span
      ref={ref}
      className="min-w-[84px] select-none text-center font-mono text-xs tabular-nums text-ink"
    >
      00:00:00:00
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
      data-testid="timeline-ruler"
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
            <span className="absolute top-1 pl-1.5 font-mono text-[10px] font-medium tabular-nums text-faint">
              {tick.label}
            </span>
          ) : null}
          <span className={cn('w-px', tick.major ? 'h-2.5 bg-ghost' : 'h-1.5 bg-line-strong')} />
        </div>
      ))}
      <RulerPlayhead pixelsPerSecond={pixelsPerSecond} />
    </div>
  );
}

function PlayheadFlag() {
  return <span className="absolute -left-[3px] top-0 h-px w-[7px] bg-accent" />;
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
      className="pointer-events-none absolute inset-y-0 left-0 z-20 w-px bg-accent"
      style={{ willChange: 'transform' }}
    >
      <PlayheadFlag />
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
    <div className="flex h-9 shrink-0 items-center gap-1 overflow-x-auto border-b border-line bg-surface px-2 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
      <IconButton
        variant="solid"
        size="xs"
        label={playing ? 'Pause' : 'Play'}
        tooltip={false}
        onClick={() => transport.toggle()}
      >
        {playing ? <Pause /> : <Play className="translate-x-px" />}
      </IconButton>
      <TransportClock />
      <span className="mx-1 h-4 w-px bg-line" />

      <ToolButton
        active={!bladeMode}
        label="Select tool (V)"
        onClick={() => {
          if (bladeMode) onToggleBlade();
        }}
      >
        <MousePointer2 />
      </ToolButton>
      <ToolButton active={bladeMode} label="Blade tool (C)" onClick={onToggleBlade}>
        <Scissors />
      </ToolButton>

      <span className="mx-1 h-4 w-px bg-line" />
      <IconButton label="Split at current time (S)" tooltip="Split (S)" size="xs" onClick={onSplit}>
        <Scissors />
      </IconButton>
      <IconButton
        label="Delete selected clips"
        tooltip="Delete"
        size="xs"
        onClick={onDelete}
        disabled={selectedCount === 0}
      >
        <Trash2 />
      </IconButton>
      <IconButton
        label="Ripple delete (Shift Delete)"
        tooltip="Ripple (Shift Delete)"
        size="xs"
        onClick={onRippleDelete}
        disabled={clipCount === 0}
        className="hidden sm:inline-flex"
      >
        <Eraser />
      </IconButton>

      <div className="ml-auto flex shrink-0 items-center gap-1">
        <IconButton
          label="Toggle snapping"
          tooltip="Snapping"
          size="xs"
          variant="ghost"
          aria-pressed={snapEnabled}
          onClick={onToggleSnap}
          className={cn(snapEnabled && 'bg-accent-soft text-accent')}
        >
          <Magnet />
        </IconButton>
        <IconButton
          label="Zoom out"
          size="xs"
          variant="ghost"
          onClick={onZoomOut}
          className="hidden sm:inline-flex"
        >
          <ZoomOut />
        </IconButton>
        <input
          type="range"
          min={8}
          max={480}
          step={2}
          value={pixelsPerSecond}
          onChange={(event) => onZoom(Number(event.target.value))}
          className="hidden h-0.5 w-24 cursor-pointer accent-accent md:block"
          aria-label="Timeline zoom"
        />
        <IconButton
          label="Zoom in"
          size="xs"
          variant="ghost"
          onClick={onZoomIn}
          className="hidden sm:inline-flex"
        >
          <ZoomIn />
        </IconButton>
        <IconButton label="Fit timeline" size="xs" variant="ghost" onClick={onFit}>
          <Maximize2 />
        </IconButton>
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
    <IconButton
      label={label}
      tooltip={label}
      size="xs"
      variant="ghost"
      aria-pressed={active}
      onClick={onClick}
      className={cn(active && 'bg-accent-soft text-accent')}
    >
      {children}
    </IconButton>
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
      className="pointer-events-none absolute left-0 z-30 w-px bg-accent"
      style={{ top: 0, height, willChange: 'transform' }}
      data-testid="playhead"
    >
      <PlayheadFlag />
    </div>
  );
}
