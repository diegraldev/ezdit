import {
  Ellipsis,
  Eraser,
  Magnet,
  Maximize2,
  MousePointer2,
  PanelBottomClose,
  Pause,
  Play,
  Scissors,
  Trash2,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { type ReactNode, useEffect, useRef } from 'react';
import { transport } from '@/state/transport';
import { useTransportPlaying } from '@/state/useTransport';
import { cn, IconButton, Kbd, Popover } from '@/ui';
import { buildTicks, RULER_HEIGHT, type TimeRange } from './timelineMath';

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
  onCollapse?: () => void;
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
  onCollapse,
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
      <span className="mx-1 h-4 w-px bg-line" />

      <div className="flex items-center gap-0.5 rounded-sm border border-line bg-panel p-0.5">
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

        <span className="mx-0.5 h-3.5 w-px bg-line" />
        <IconButton
          label="Split at current time (S)"
          tooltip="Split (S)"
          size="xs"
          onClick={onSplit}
        >
          <Scissors />
        </IconButton>
        <IconButton
          label="Toggle snapping"
          tooltip="Snapping"
          size="xs"
          aria-pressed={snapEnabled}
          onClick={onToggleSnap}
          className={cn(snapEnabled && 'bg-accent-soft text-accent')}
        >
          <Magnet />
        </IconButton>
        <Popover
          label="Clip actions"
          placement="bottom-start"
          className="w-52 p-1"
          trigger={({ ref, onClick, ...props }) => (
            <button
              ref={ref}
              type="button"
              onClick={onClick}
              {...props}
              aria-label="More clip actions"
              title="More clip actions"
              className="inline-flex size-7 shrink-0 items-center justify-center rounded-xs text-muted outline-none transition-colors duration-[140ms] hover:bg-white/5 hover:text-ink focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2 focus-visible:ring-offset-canvas [&_svg]:size-3.5"
            >
              <Ellipsis />
            </button>
          )}
        >
          {(close) => (
            <div className="space-y-0.5">
              <MenuAction
                icon={<Trash2 />}
                label="Delete"
                shortcut="Del"
                disabled={selectedCount === 0}
                onClick={() => {
                  onDelete();
                  close();
                }}
              />
              <MenuAction
                icon={<Eraser />}
                label="Ripple delete"
                shortcut="⇧ Del"
                disabled={clipCount === 0}
                onClick={() => {
                  onRippleDelete();
                  close();
                }}
              />
            </div>
          )}
        </Popover>
      </div>

      <div className="ml-auto flex items-center gap-1">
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
        <IconButton label="Fit timeline" tooltip="Fit timeline" size="xs" onClick={onFit}>
          <Maximize2 />
        </IconButton>
        {onCollapse ? (
          <>
            <span className="mx-1 h-4 w-px bg-line" />
            <IconButton
              label="Collapse timeline"
              tooltip="Collapse timeline"
              size="xs"
              onClick={onCollapse}
            >
              <PanelBottomClose />
            </IconButton>
          </>
        ) : null}
      </div>
    </div>
  );
}

function MenuAction({
  icon,
  label,
  shortcut,
  disabled,
  onClick,
}: {
  icon: ReactNode;
  label: string;
  shortcut: string;
  disabled: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      className="flex h-8 w-full items-center gap-2 rounded-xs px-2 text-left text-[11.5px] text-muted outline-none transition-colors hover:bg-raised hover:text-ink focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2 focus-visible:ring-offset-panel-raised disabled:pointer-events-none disabled:opacity-40 [&_svg]:size-3.5 [&_svg]:shrink-0"
    >
      {icon}
      <span className="min-w-0 flex-1 truncate">{label}</span>
      <span aria-hidden>
        <Kbd>{shortcut}</Kbd>
      </span>
    </button>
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
