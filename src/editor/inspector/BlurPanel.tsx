import { Blend, Focus, Plus, Trash } from 'lucide-react';
import { type PointerEvent as ReactPointerEvent, useRef, useState } from 'react';
import { createBlurBlock } from '@/engine/effects/blur';
import type { BlurBlock, BlurFollowMode } from '@/state/schema';
import { transport } from '@/state/transport';

export interface BlurPanelProps {
  blocks: readonly BlurBlock[];
  /** Receives the whole list after every edit; host decides how to commit it. */
  onChange: (blocks: BlurBlock[]) => void;
  /** Timeline length in seconds; keeps starts and durations inside the cut. */
  duration: number;
  /**
   * Optional gesture hooks so a host can group a slider drag into one undo
   * entry with `beginTransaction` / `commitTransaction`.
   */
  onGestureStart?: () => void;
  onGestureEnd?: () => void;
  /** Canvas aspect used by the positioning pad (defaults to 16:9). */
  aspect?: number;
}

const FOLLOW_OPTIONS: Array<{ value: BlurFollowMode; label: string }> = [
  { value: 'fixed', label: 'Fixed' },
  { value: 'cursor', label: 'Cursor' },
  { value: 'zoom', label: 'Zoom' },
];

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}

function formatTime(seconds: number): string {
  const safe = Number.isFinite(seconds) ? Math.max(0, seconds) : 0;
  const minutes = Math.floor(safe / 60);
  const secs = safe - minutes * 60;
  return `${minutes}:${secs.toFixed(1).padStart(4, '0')}`;
}

function Control({
  label,
  value,
  min,
  max,
  step,
  suffix,
  onChange,
  onGestureStart,
  onGestureEnd,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  suffix?: string;
  onChange: (value: number) => void;
  onGestureStart?: () => void;
  onGestureEnd?: () => void;
}) {
  const precision = step < 0.005 ? 3 : step < 0.05 ? 2 : step < 1 ? 1 : 0;
  return (
    <label className="block">
      <span className="mb-1.5 flex items-center justify-between text-[11px] text-zinc-500">
        {label}
        <span className="font-mono tabular-nums text-zinc-400">
          {value.toFixed(precision)}
          {suffix}
        </span>
      </span>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(event) => onChange(Number(event.target.value))}
        onPointerDown={onGestureStart}
        onPointerUp={onGestureEnd}
        onPointerCancel={onGestureEnd}
        className="h-1 w-full cursor-pointer accent-emerald-400"
      />
    </label>
  );
}

function sectionTitle(title: string) {
  return (
    <h3 className="text-[10px] font-semibold uppercase tracking-[0.16em] text-zinc-600">{title}</h3>
  );
}

/**
 * Self-contained inspector panel for timeline blur / redaction blocks.
 *
 * The shell does not expose a section registry yet, so this component is
 * controlled by props. Wire it into `Inspector` and a store action:
 *
 * ```tsx
 * <BlurPanel
 *   blocks={project.blurs ?? []}
 *   duration={projectDuration(project)}
 *   aspect={project.canvas.width / project.canvas.height}
 *   onChange={(blurs) => updateBlurs(blurs)}
 *   onGestureStart={beginTransaction}
 *   onGestureEnd={commitTransaction}
 * />
 * ```
 *
 * `updateBlurs` is one store action backed by `setBlurBlocks` from
 * `@/engine/effects/blurOps`; preview drag needs a blur selection id in the
 * store and is intentionally left to the shell workstream.
 */
export function BlurPanel({
  blocks,
  onChange,
  duration,
  onGestureStart,
  onGestureEnd,
  aspect = 16 / 9,
}: BlurPanelProps) {
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const dragging = useRef(false);
  const dragOrigin = useRef<{ x: number; y: number; pointerX: number; pointerY: number } | null>(
    null,
  );
  const timeline = Math.max(0.1, Number.isFinite(duration) ? duration : 30);
  const selected = blocks.find((block) => block.id === selectedId) ?? blocks[0] ?? null;
  const maxStart = Math.max(0, timeline - 0.1);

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
    onChange([...blocks, block]);
    setSelectedId(block.id);
  };

  const remove = (id: string) => {
    onChange(blocks.filter((block) => block.id !== id));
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
    onGestureStart?.();
  };

  const movePad = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (dragging.current) updateFromPointer(event);
  };

  const endPad = () => {
    if (!dragging.current) return;
    dragging.current = false;
    dragOrigin.current = null;
    onGestureEnd?.();
  };

  return (
    <section className="border-b border-white/5 px-4 py-4">
      <div className="mb-3 flex items-center justify-between">
        {sectionTitle('Blur / Redaction')}
        <button
          type="button"
          aria-label="Add blur block"
          onClick={add}
          className="flex items-center gap-1 rounded-md border border-white/5 bg-white/[0.03] px-1.5 py-1 text-[10px] font-medium text-zinc-400 transition-colors hover:bg-white/[0.07] hover:text-zinc-200"
        >
          <Plus className="size-3" />
          Add
        </button>
      </div>

      <div className="space-y-3">
        {blocks.length === 0 ? (
          <p className="rounded-lg border border-dashed border-white/10 px-3 py-4 text-center text-[11px] leading-relaxed text-zinc-600">
            No blur blocks yet. Add one to hide a password, token or customer detail.
          </p>
        ) : (
          <div className="space-y-1">
            {blocks.map((block, index) => {
              const active = block.id === selected?.id;
              return (
                <div
                  key={block.id}
                  className={`flex items-center gap-1 rounded-lg border px-1.5 py-1.5 transition-colors ${
                    active
                      ? 'border-emerald-400/25 bg-emerald-400/[0.07]'
                      : 'border-white/5 bg-white/[0.02] hover:bg-white/[0.04]'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => setSelectedId(block.id)}
                    className="flex min-w-0 flex-1 items-center gap-2 text-left"
                  >
                    <Blend
                      className={`size-3.5 shrink-0 ${active ? 'text-emerald-400' : 'text-zinc-500'}`}
                    />
                    <span
                      className={`truncate text-[11px] ${active ? 'text-zinc-200' : 'text-zinc-400'}`}
                    >
                      Blur {index + 1}
                    </span>
                    <span className="ml-auto shrink-0 font-mono text-[10px] tabular-nums text-zinc-600">
                      {formatTime(block.start)} · {block.duration.toFixed(1)}s
                    </span>
                  </button>
                  <button
                    type="button"
                    aria-label={`Remove blur ${index + 1}`}
                    onClick={() => remove(block.id)}
                    className="rounded p-1 text-zinc-600 transition-colors hover:bg-white/[0.05] hover:text-red-400"
                  >
                    <Trash className="size-3" />
                  </button>
                </div>
              );
            })}
          </div>
        )}

        {selected ? (
          <>
            <div
              className={`relative w-full overflow-hidden rounded-lg border border-white/10 bg-[#05080c] ${
                selected.follow === 'fixed' ? 'cursor-crosshair' : 'cursor-default'
              }`}
              style={{ aspectRatio: `${aspect}` }}
              onPointerDown={beginPad}
              onPointerMove={movePad}
              onPointerUp={endPad}
              onPointerCancel={endPad}
            >
              <div
                className="pointer-events-none absolute inset-0 opacity-40"
                style={{
                  backgroundImage:
                    'linear-gradient(rgba(255,255,255,0.045) 1px, transparent 1px), linear-gradient(90deg, rgba(255,255,255,0.045) 1px, transparent 1px)',
                  backgroundSize: '20px 20px',
                }}
              />
              <div
                className="pointer-events-none absolute border-2 border-emerald-400/90 bg-emerald-400/15"
                style={{
                  left: `${selected.x * 100}%`,
                  top: `${selected.y * 100}%`,
                  width: `${selected.width * 100}%`,
                  height: `${selected.height * 100}%`,
                  transform: `translate(-50%, -50%) rotate(${selected.rotation}deg)`,
                  borderRadius: `${Math.min(selected.radius ?? 0.22, 0.5) * 100}%`,
                }}
              />
              <span className="pointer-events-none absolute bottom-1.5 right-2 flex items-center gap-1 rounded bg-black/50 px-1.5 py-0.5 text-[9px] text-zinc-500 backdrop-blur">
                <Focus className="size-2.5" />
                {selected.follow === 'fixed' ? 'drag to position' : `follows ${selected.follow}`}
              </span>
            </div>

            <div className="grid grid-cols-3 gap-1 rounded-lg border border-white/5 bg-white/[0.02] p-1">
              {FOLLOW_OPTIONS.map((option) => (
                <button
                  key={option.value}
                  type="button"
                  onClick={() => patchSelected({ follow: option.value })}
                  className={`rounded-md px-1 py-1 text-[10px] font-medium transition-colors ${
                    selected.follow === option.value
                      ? 'bg-emerald-400/15 text-emerald-300'
                      : 'text-zinc-500 hover:text-zinc-300'
                  }`}
                >
                  {option.label}
                </button>
              ))}
            </div>
            <p className="text-[10px] leading-relaxed text-zinc-600">
              Zoom tracks the active zoom focus. Cursor uses the smoothed pointer supplied by the
              host.
            </p>

            <div className="grid grid-cols-2 gap-2.5">
              <Control
                label="Width"
                value={selected.width}
                min={0.01}
                max={1.5}
                step={0.01}
                onChange={(width) => patchSelected({ width })}
                onGestureStart={onGestureStart}
                onGestureEnd={onGestureEnd}
              />
              <Control
                label="Height"
                value={selected.height}
                min={0.01}
                max={1.5}
                step={0.01}
                onChange={(height) => patchSelected({ height })}
                onGestureStart={onGestureStart}
                onGestureEnd={onGestureEnd}
              />
            </div>
            <Control
              label="Rotation"
              value={selected.rotation}
              min={-180}
              max={180}
              step={1}
              suffix="°"
              onChange={(rotation) => patchSelected({ rotation })}
              onGestureStart={onGestureStart}
              onGestureEnd={onGestureEnd}
            />
            <Control
              label="Strength"
              value={selected.strength}
              min={0}
              max={1}
              step={0.01}
              onChange={(strength) => patchSelected({ strength })}
              onGestureStart={onGestureStart}
              onGestureEnd={onGestureEnd}
            />
            <Control
              label="Feather"
              value={selected.feather}
              min={0}
              max={0.5}
              step={0.005}
              onChange={(feather) => patchSelected({ feather })}
              onGestureStart={onGestureStart}
              onGestureEnd={onGestureEnd}
            />
            <Control
              label="Corner"
              value={selected.radius ?? 0.22}
              min={0}
              max={0.5}
              step={0.005}
              onChange={(radius) => patchSelected({ radius })}
              onGestureStart={onGestureStart}
              onGestureEnd={onGestureEnd}
            />

            <div className="border-t border-white/5 pt-3">{sectionTitle('Timing')}</div>
            <div className="grid grid-cols-2 gap-2.5">
              <Control
                label="Start"
                value={selected.start}
                min={0}
                max={maxStart}
                step={0.05}
                suffix="s"
                onChange={(start) => patchSelected({ start })}
                onGestureStart={onGestureStart}
                onGestureEnd={onGestureEnd}
              />
              <Control
                label="Duration"
                value={selected.duration}
                min={0.1}
                max={Math.max(0.1, timeline - selected.start)}
                step={0.05}
                suffix="s"
                onChange={(durationValue) => patchSelected({ duration: durationValue })}
                onGestureStart={onGestureStart}
                onGestureEnd={onGestureEnd}
              />
            </div>
            <Control
              label="Fade"
              value={selected.fade ?? 0.15}
              min={0}
              max={0.6}
              step={0.01}
              suffix="s"
              onChange={(fade) => patchSelected({ fade })}
              onGestureStart={onGestureStart}
              onGestureEnd={onGestureEnd}
            />
          </>
        ) : null}
      </div>
    </section>
  );
}
