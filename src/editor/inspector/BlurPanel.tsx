import { Blend, Focus, Plus, Trash2 } from 'lucide-react';
import { type PointerEvent as ReactPointerEvent, useRef, useState } from 'react';
import { formatTimecode } from '@/editor/timeline/timecode';
import { createBlurBlock } from '@/engine/effects/blur';
import type { BlurBlock, BlurFollowMode } from '@/state/schema';
import { transport } from '@/state/transport';
import { Button, IconButton, NumberScrub, Slider, Tabs } from '@/ui';
import { cn } from '@/ui/cn';
import { EmptyHint, InspectorLabel, InspectorSection, SectionNote } from './InspectorSection';

export interface BlurPanelProps {
  blocks: readonly BlurBlock[];
  /** Receives the whole list after every edit; the host commits it. */
  onChange: (blocks: BlurBlock[]) => void;
  /** Timeline length in seconds; keeps starts and durations inside the cut. */
  duration: number;
  /**
   * Optional gesture hooks so the host can group a slider drag into one undo
   * entry with `beginTransaction` / `commitTransaction`.
   */
  onGestureStart?: () => void;
  onGestureEnd?: () => void;
  /** Canvas aspect used by the positioning pad (defaults to 16:9). */
  aspect?: number;
  /** Project frame rate for timecode; defaults to 60. */
  fps?: number;
  /** Controlled selection; falls back to local state and the first block. */
  selectedId?: string | null;
  onSelect?: (id: string | null) => void;
}

const FOLLOW_ITEMS: Array<{ value: BlurFollowMode; label: string }> = [
  { value: 'fixed', label: 'Fixed' },
  { value: 'cursor', label: 'Cursor' },
  { value: 'zoom', label: 'Zoom' },
];

const GRID_LINES = [25, 50, 75];

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}

/**
 * Controlled blur / redaction inspector section. `BlurSection` binds the
 * project store; the component stays usable on its own for tests and previews.
 */
export function BlurPanel({
  blocks,
  onChange,
  duration,
  onGestureStart,
  onGestureEnd,
  aspect = 16 / 9,
  fps = 60,
  selectedId,
  onSelect,
}: BlurPanelProps) {
  const [localSelectedId, setLocalSelectedId] = useState<string | null>(null);
  const dragging = useRef(false);
  const dragOrigin = useRef<{ x: number; y: number; pointerX: number; pointerY: number } | null>(
    null,
  );
  const timeline = Math.max(0.1, Number.isFinite(duration) ? duration : 30);
  const activeId = selectedId === undefined ? localSelectedId : selectedId;
  const selected = blocks.find((block) => block.id === activeId) ?? blocks[0] ?? null;
  const maxStart = Math.max(0, timeline - 0.1);

  const select = (id: string | null) => {
    setLocalSelectedId(id);
    onSelect?.(id);
  };

  const commit = (next: BlurBlock[]) => {
    onChange([...next].sort((a, b) => a.start - b.start));
  };

  const patchSelected = (patch: Partial<BlurBlock>) => {
    if (!selected) return;
    const start = clamp(patch.start ?? selected.start, 0, maxStart);
    const durationValue = clamp(
      patch.duration ?? selected.duration,
      0.1,
      Math.max(0.1, timeline - start),
    );
    commit(
      blocks.map((block) =>
        block.id === selected.id
          ? createBlurBlock({ ...block, ...patch, id: block.id, start, duration: durationValue })
          : block,
      ),
    );
  };

  const add = () => {
    const start = clamp(transport.time, 0, maxStart);
    const block = createBlurBlock({
      start,
      duration: Math.min(3, Math.max(0.5, timeline - start)),
      x: 0.5,
      y: 0.5,
      width: 0.28,
      height: 0.22,
    });
    commit([...blocks, block]);
    select(block.id);
  };

  const remove = (id: string) => {
    onChange(blocks.filter((block) => block.id !== id));
    if (selected?.id === id) select(null);
  };

  const updateFromPointer = (event: ReactPointerEvent<HTMLDivElement>) => {
    const origin = dragOrigin.current;
    if (!selected || !origin) return;
    const rect = event.currentTarget.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    patchSelected({
      x: clamp(origin.x + (event.clientX - origin.pointerX) / rect.width, 0, 1),
      y: clamp(origin.y + (event.clientY - origin.pointerY) / rect.height, 0, 1),
    });
  };

  const beginPad = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (selected?.follow !== 'fixed') return;
    event.currentTarget.setPointerCapture(event.pointerId);
    dragging.current = true;
    dragOrigin.current = {
      x: selected.x,
      y: selected.y,
      pointerX: event.clientX,
      pointerY: event.clientY,
    };
  };

  const movePad = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (dragging.current) updateFromPointer(event);
  };

  const endPad = () => {
    if (!dragging.current) return;
    dragging.current = false;
    dragOrigin.current = null;
  };

  return (
    <InspectorSection
      title="Blur / Redaction"
      icon={Blend}
      badge={
        blocks.length > 0 ? (
          <span className="rounded-xs bg-accent-soft px-1.5 py-0.5 font-mono text-[10px] leading-none text-accent">
            {blocks.length}
          </span>
        ) : null
      }
      actions={
        <IconButton label="Add blur block" tooltip="Add block at playhead" size="xs" onClick={add}>
          <Plus />
        </IconButton>
      }
    >
      <div
        className="space-y-3"
        onPointerDown={onGestureStart}
        onPointerUp={onGestureEnd}
        onPointerCancel={onGestureEnd}
      >
        {blocks.length === 0 ? (
          <EmptyHint>
            No blur blocks yet. Add one to hide a password, token or customer detail.
          </EmptyHint>
        ) : (
          <div className="space-y-1">
            {blocks.map((block, index) => {
              const active = block.id === selected?.id;
              return (
                <div key={block.id} className="flex h-7 items-center gap-1">
                  <button
                    type="button"
                    aria-pressed={active}
                    onClick={() => select(block.id)}
                    className={cn(
                      'flex h-7 min-w-0 flex-1 items-center gap-2 rounded-sm border px-2 text-left outline-none transition-colors duration-[140ms] focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2 focus-visible:ring-offset-panel',
                      active
                        ? 'border-accent/50 bg-accent-soft'
                        : 'border-line bg-sunken hover:border-line-strong',
                    )}
                  >
                    <Blend
                      className={cn('size-3 shrink-0', active ? 'text-accent' : 'text-ghost')}
                    />
                    <span
                      className={cn(
                        'truncate text-[11px] leading-4',
                        active ? 'text-ink' : 'text-muted',
                      )}
                    >
                      Blur {index + 1}
                    </span>
                    <span className="ml-auto shrink-0 font-mono text-[10px] tabular-nums text-faint">
                      {formatTimecode(block.start, fps)} · {block.duration.toFixed(1)}s
                    </span>
                  </button>
                  <IconButton
                    label={`Remove blur ${index + 1}`}
                    tooltip={false}
                    size="xs"
                    className="size-7 text-ghost hover:text-danger-ink"
                    onClick={() => remove(block.id)}
                  >
                    <Trash2 />
                  </IconButton>
                </div>
              );
            })}
          </div>
        )}

        {selected ? (
          <>
            <div
              className={cn(
                'relative w-full overflow-hidden rounded-sm border border-line bg-sunken',
                selected.follow === 'fixed' ? 'cursor-crosshair' : 'cursor-default',
              )}
              style={{ aspectRatio: `${aspect}` }}
              onPointerDown={beginPad}
              onPointerMove={movePad}
              onPointerUp={endPad}
              onPointerCancel={endPad}
            >
              {GRID_LINES.map((position) => (
                <span
                  key={`x-${position}`}
                  className="pointer-events-none absolute inset-y-0 w-px bg-line"
                  style={{ left: `${position}%` }}
                />
              ))}
              {GRID_LINES.map((position) => (
                <span
                  key={`y-${position}`}
                  className="pointer-events-none absolute inset-x-0 h-px bg-line"
                  style={{ top: `${position}%` }}
                />
              ))}
              <div
                className="pointer-events-none absolute border border-accent bg-accent/15"
                style={{
                  left: `${selected.x * 100}%`,
                  top: `${selected.y * 100}%`,
                  width: `${selected.width * 100}%`,
                  height: `${selected.height * 100}%`,
                  transform: `translate(-50%, -50%) rotate(${selected.rotation}deg)`,
                  borderRadius: `${Math.min(selected.radius ?? 0.22, 0.5) * 100}%`,
                }}
              />
              <span className="pointer-events-none absolute right-1.5 bottom-1.5 flex items-center gap-1 rounded-xs border border-line bg-panel-raised px-1.5 py-0.5 text-[10px] text-faint">
                <Focus className="size-2.5" />
                {selected.follow === 'fixed' ? 'drag to position' : `follows ${selected.follow}`}
              </span>
            </div>

            <Tabs
              aria-label="Blur follow mode"
              value={selected.follow}
              onValueChange={(value) => patchSelected({ follow: value as BlurFollowMode })}
              items={FOLLOW_ITEMS}
            />
            <SectionNote>
              Fixed keeps the authored centre. Zoom tracks the active zoom focus; cursor uses the
              smoothed pointer supplied by the host.
            </SectionNote>

            <div className="grid grid-cols-2 gap-2">
              <NumberScrub
                label="Center X"
                value={Math.round(selected.x * 100)}
                min={0}
                max={100}
                step={1}
                suffix="%"
                onValueChange={(value) => patchSelected({ x: value / 100 })}
              />
              <NumberScrub
                label="Center Y"
                value={Math.round(selected.y * 100)}
                min={0}
                max={100}
                step={1}
                suffix="%"
                onValueChange={(value) => patchSelected({ y: value / 100 })}
              />
              <NumberScrub
                label="Width"
                value={Math.round(selected.width * 100)}
                min={1}
                max={150}
                step={1}
                suffix="%"
                onValueChange={(value) => patchSelected({ width: value / 100 })}
              />
              <NumberScrub
                label="Height"
                value={Math.round(selected.height * 100)}
                min={1}
                max={150}
                step={1}
                suffix="%"
                onValueChange={(value) => patchSelected({ height: value / 100 })}
              />
              <NumberScrub
                label="Rotation"
                value={Math.round(selected.rotation)}
                min={-180}
                max={180}
                step={1}
                suffix="°"
                onValueChange={(rotation) => patchSelected({ rotation })}
              />
              <NumberScrub
                label="Corner"
                value={Math.round((selected.radius ?? 0.22) * 100)}
                min={0}
                max={50}
                step={1}
                suffix="%"
                onValueChange={(value) => patchSelected({ radius: value / 100 })}
              />
            </div>
            <Slider
              label="Strength"
              value={Math.round(selected.strength * 100)}
              min={0}
              max={100}
              step={1}
              suffix="%"
              onValueChange={(value) => patchSelected({ strength: value / 100 })}
            />
            <Slider
              label="Feather"
              value={Math.round(selected.feather * 100)}
              min={0}
              max={50}
              step={1}
              suffix="%"
              onValueChange={(value) => patchSelected({ feather: value / 100 })}
            />

            <div className="border-t border-line pt-3">
              <div className="mb-1.5 flex h-7 items-center justify-between">
                <InspectorLabel>Timing</InspectorLabel>
                <span className="font-mono text-[10px] tabular-nums text-faint">
                  {formatTimecode(selected.start, fps)} →{' '}
                  {formatTimecode(selected.start + selected.duration, fps)}
                </span>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <NumberScrub
                  label="Start"
                  value={selected.start}
                  min={0}
                  max={maxStart}
                  step={0.05}
                  suffix="s"
                  onValueChange={(start) => patchSelected({ start })}
                />
                <NumberScrub
                  label="Duration"
                  value={selected.duration}
                  min={0.1}
                  max={Math.max(0.1, timeline - selected.start)}
                  step={0.05}
                  suffix="s"
                  onValueChange={(value) => patchSelected({ duration: value })}
                />
              </div>
              <Slider
                label="Fade"
                value={selected.fade ?? 0}
                min={0}
                max={0.6}
                step={0.01}
                suffix="s"
                onValueChange={(fade) => patchSelected({ fade })}
              />
            </div>

            <Button
              variant="danger"
              size="sm"
              className="w-full"
              onClick={() => remove(selected.id)}
              leading={<Trash2 className="size-3.5" />}
            >
              Remove block
            </Button>
          </>
        ) : null}
      </div>
    </InspectorSection>
  );
}
