import { Plus, Sparkles } from 'lucide-react';
import { transport } from '@/state/transport';
import { Button } from '@/ui';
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
  /** Empty lane: render the 24px add strip instead of the full lane. */
  collapsed?: boolean;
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
  collapsed = false,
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
      className="absolute left-0 right-0 z-10 flex border-b border-line"
      style={{ top, height }}
      data-zoom-lane
    >
      <div
        className="sticky left-0 z-20 flex h-full shrink-0 items-center gap-1.5 border-r border-line bg-surface px-2"
        style={{ width: LABEL_WIDTH }}
      >
        <Sparkles className="size-3.5 shrink-0 text-muted" />
        <span className="font-mono text-[10px] font-semibold uppercase tracking-[0.08em] text-faint">
          Effects
        </span>
        <Button
          size="xs"
          variant="subtle"
          onClick={() => onAdd(transport.time)}
          title="Add a zoom segment at the current time"
          leading={<Plus className="size-3" />}
          className="ml-auto h-6 px-1.5"
        >
          Zoom
        </Button>
      </div>
      <div className="relative min-w-0 flex-1 bg-surface">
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
          <span className="pointer-events-none absolute inset-y-0 left-3 flex items-center text-[10.5px] text-faint">
            Double-click to add a zoom
          </span>
        ) : null}
        {collapsed ? null : (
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
                title={`Zoom ${zoom.scale.toFixed(2)}× · ${zoom.focus.mode} focus`}
                onSelect={() => onSelect(zoom.id)}
                onMove={(start) => onMove(zoom.id, start)}
                onTrim={(edge, time) => onTrim(zoom.id, edge, time)}
              >
                <span className="shrink-0 rounded-xs bg-accent/15 px-1 font-mono text-[10px] font-semibold text-accent">
                  {zoom.scale.toFixed(2)}×
                </span>
                <span className="min-w-0 flex-1 truncate text-[10.5px] font-medium">Zoom</span>
                <span className="shrink-0 font-mono text-[10px] tabular-nums text-muted">
                  {formatDuration(zoom.end - zoom.start)}
                </span>
                {zoom.spotlight?.enabled ? (
                  <Sparkles className="size-2.5 shrink-0 text-accent" />
                ) : null}
              </SegmentBlock>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
