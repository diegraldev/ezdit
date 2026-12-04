import { Plus, Sparkles } from 'lucide-react';
import { transport } from '@/state/transport';
import type { ZoomSegment } from './pendingOps';
import { SegmentBlock } from './SegmentBlock';
import { formatDuration } from './timecode';
import { clipIntersectsRange, LABEL_WIDTH, type TimeRange } from './timelineMath';

interface ZoomLaneProps {
  top: number;
  height: number;
  pixelsPerSecond: number;
  zooms: ZoomSegment[];
  selectedId: string | null;
  visibleRange: TimeRange;
  onSelect: (id: string | null) => void;
  onAdd: (time: number) => void;
  onMove: (id: string, start: number) => void;
  onTrim: (id: string, edge: 'start' | 'end', time: number) => void;
}

export function ZoomLane({
  top,
  height,
  pixelsPerSecond,
  zooms,
  selectedId,
  visibleRange,
  onSelect,
  onAdd,
  onMove,
  onTrim,
}: ZoomLaneProps) {
  const visible = zooms.filter((zoom) =>
    clipIntersectsRange(zoom.start, zoom.end - zoom.start, visibleRange),
  );

  return (
    <div
      className="absolute left-0 right-0 z-10 flex border-b border-white/[0.04]"
      style={{ top, height }}
      data-zoom-lane
    >
      <div
        className="sticky left-0 z-20 flex h-full shrink-0 items-center gap-1.5 border-r border-white/5 bg-[#080c12] px-2.5"
        style={{ width: LABEL_WIDTH }}
      >
        <Sparkles className="size-3 text-amber-300/85" />
        <span className="text-[9px] font-semibold uppercase tracking-[0.18em] text-zinc-600">
          Effects
        </span>
        <button
          type="button"
          onClick={() => onAdd(transport.time)}
          className="ml-auto flex items-center gap-1 rounded-md border border-white/5 bg-white/[0.03] px-1.5 py-1 text-[10px] font-medium text-zinc-400 transition-colors hover:bg-white/[0.07] hover:text-zinc-100"
          title="Add a zoom segment at the current time"
        >
          <Plus className="size-3" />
          Zoom
        </button>
      </div>
      <div
        className="relative min-w-0 flex-1 bg-[#0a0b10]"
        style={{
          backgroundImage:
            'repeating-linear-gradient(to right, rgba(251,191,36,0.05) 0 1px, transparent 1px 56px)',
        }}
      >
        <button
          type="button"
          aria-label="Add a zoom segment"
          className="absolute inset-0 z-0 cursor-crosshair"
          onPointerDown={() => onSelect(null)}
          onDoubleClick={(event) => {
            const rect = event.currentTarget.getBoundingClientRect();
            onAdd(Math.max(0, (event.clientX - rect.left) / pixelsPerSecond));
          }}
          onClick={(event) => {
            if (event.detail === 0) onAdd(transport.time);
          }}
        />
        {zooms.length === 0 ? (
          <span className="pointer-events-none absolute inset-y-0 left-3 flex items-center text-[10px] text-zinc-600">
            Double-click to add a zoom segment
          </span>
        ) : null}
        <div className="pointer-events-none absolute inset-0">
          {visible.map((zoom) => (
            <SegmentBlock
              key={zoom.id}
              testId={`zoom-${zoom.id}`}
              start={zoom.start}
              end={zoom.end}
              pixelsPerSecond={pixelsPerSecond}
              selected={zoom.id === selectedId}
              minDuration={0.2}
              accent="amber"
              title={`Zoom ${zoom.scale.toFixed(2)}× · ${zoom.focus.mode} focus`}
              onSelect={() => onSelect(zoom.id)}
              onMove={(start) => onMove(zoom.id, start)}
              onTrim={(edge, time) => onTrim(zoom.id, edge, time)}
            >
              <span className="shrink-0 rounded bg-amber-300/20 px-1 font-mono text-[9px] font-semibold text-amber-200">
                {zoom.scale.toFixed(2)}×
              </span>
              <span className="min-w-0 flex-1 truncate text-[10px] font-medium text-amber-50/90">
                Zoom
              </span>
              <span className="shrink-0 font-mono text-[9px] tabular-nums text-amber-100/60">
                {formatDuration(zoom.end - zoom.start)}
              </span>
              {zoom.spotlight?.enabled ? (
                <Sparkles className="size-2.5 shrink-0 text-amber-300/80" />
              ) : null}
            </SegmentBlock>
          ))}
        </div>
      </div>
    </div>
  );
}
