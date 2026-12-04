import { Image as ImageIcon, Mic, Monitor, UserRound, Video, VolumeX } from 'lucide-react';
import { type PointerEvent as ReactPointerEvent, useRef } from 'react';
import { useProjectStore } from '@/state/projectStore';
import type { Clip, ClipKind, Track } from '@/state/schema';
import { transport } from '@/state/transport';
import { cn } from '@/ui/cn';
import { Filmstrip, WaveformCanvas } from './ClipMedia';
import type { TimelineMediaSource } from './media';
import { formatDuration } from './timecode';
import {
  clampFade,
  collectSnapTargets,
  MIN_CLIP_DURATION,
  majorTickInterval,
  SNAP_THRESHOLD_PX,
  type SnapTarget,
  snapEdge,
  snapMove,
} from './timelineMath';
import type { TimelineInteractions } from './types';

const CLIP_STYLES: Record<
  ClipKind,
  { shell: string; badge: string; icon: typeof Monitor; glow: string }
> = {
  screen: {
    shell: 'border-emerald-300/35 bg-emerald-500/12',
    badge: 'bg-emerald-300',
    icon: Monitor,
    glow: 'shadow-[0_0_0_1px_rgba(110,231,183,0.08),0_6px_18px_-6px_rgba(16,185,129,0.45)]',
  },
  webcam: {
    shell: 'border-sky-300/35 bg-sky-500/12',
    badge: 'bg-sky-300',
    icon: UserRound,
    glow: 'shadow-[0_0_0_1px_rgba(125,211,252,0.08),0_6px_18px_-6px_rgba(14,165,233,0.45)]',
  },
  video: {
    shell: 'border-indigo-300/35 bg-indigo-500/12',
    badge: 'bg-indigo-300',
    icon: Video,
    glow: 'shadow-[0_6px_18px_-6px_rgba(99,102,241,0.45)]',
  },
  image: {
    shell: 'border-fuchsia-300/35 bg-fuchsia-500/12',
    badge: 'bg-fuchsia-300',
    icon: ImageIcon,
    glow: 'shadow-[0_6px_18px_-6px_rgba(217,70,239,0.45)]',
  },
  audio: {
    shell: 'border-violet-300/35 bg-violet-500/12',
    badge: 'bg-violet-300',
    icon: Mic,
    glow: 'shadow-[0_6px_18px_-6px_rgba(139,92,246,0.5)]',
  },
};

type GestureMode = 'move' | 'trim-start' | 'trim-end' | 'fade-in' | 'fade-out';

interface Gesture {
  mode: GestureMode;
  pointerId: number;
  startX: number;
  startY: number;
  clipStart: number;
  clipDuration: number;
  selectedIds: string[];
  starts: Map<string, number>;
  snapTargets: SnapTarget[];
  snapThreshold: number;
  fadeIn: number;
  fadeOut: number;
  clipLeft: number;
  clipRight: number;
  finalDelta: number;
  finalTime: number | null;
  fadeValue: number;
  targetTrackId: string | null;
  moved: boolean;
}

function fadeValues(clip: Clip): { in: number; out: number } {
  if (clip.kind === 'audio') return { in: clip.fadeIn, out: clip.fadeOut };
  return { in: clip.videoFadeIn, out: clip.videoFadeOut };
}

interface ClipViewProps {
  clip: Clip;
  track: Track;
  pixelsPerSecond: number;
  selected: boolean;
  selectedIds: string[];
  bladeMode: boolean;
  media?: TimelineMediaSource;
  interactions: TimelineInteractions;
}

export function ClipView({
  clip,
  track,
  pixelsPerSecond,
  selected,
  selectedIds,
  bladeMode,
  media,
  interactions,
}: ClipViewProps) {
  const rootRef = useRef<HTMLDivElement>(null);
  const fadeInRef = useRef<HTMLDivElement>(null);
  const fadeOutRef = useRef<HTMLDivElement>(null);
  const fadeLabelRef = useRef<HTMLSpanElement>(null);
  const gestureRef = useRef<Gesture | null>(null);

  const style = CLIP_STYLES[clip.kind];
  const Icon = style.icon;
  const clipWidth = Math.max(10, clip.duration * pixelsPerSecond);
  const fades = fadeValues(clip);
  const isAudio = clip.kind === 'audio';
  const locked = track.locked;
  /** Same lines the lane paints, so the guide lands exactly on a visible tick. */
  const gridStep = majorTickInterval(pixelsPerSecond);

  const begin =
    (mode: GestureMode) =>
    (event: ReactPointerEvent<HTMLElement>): void => {
      event.stopPropagation();
      event.preventDefault();
      if (locked) {
        interactions.selectOnly(clip.id);
        return;
      }

      const additive = event.shiftKey || event.metaKey || event.ctrlKey;
      let ids: string[];
      if (mode === 'move') {
        if (bladeMode) {
          const rect = rootRef.current?.getBoundingClientRect();
          const time = clip.start + (rect ? (event.clientX - rect.left) / pixelsPerSecond : 0);
          interactions.selectOnly(clip.id);
          interactions.splitClip(clip.id, time);
          return;
        }
        if (additive) {
          ids = selectedIds.includes(clip.id)
            ? selectedIds.filter((id) => id !== clip.id)
            : [...selectedIds, clip.id];
          interactions.selectClip(clip.id, true);
          if (!ids.includes(clip.id)) return;
        } else if (selectedIds.includes(clip.id)) {
          ids = selectedIds;
          interactions.selectClip(clip.id, false);
        } else {
          ids = [clip.id];
          interactions.selectOnly(clip.id);
        }
      } else {
        ids = [clip.id];
        interactions.selectOnly(clip.id);
      }

      const root = rootRef.current;
      root?.setPointerCapture(event.pointerId);
      const project = useProjectStore.getState().project;
      const starts = new Map<string, number>();
      for (const candidate of project.tracks) {
        for (const trackClip of candidate.clips) {
          if (ids.includes(trackClip.id)) starts.set(trackClip.id, trackClip.start);
        }
      }
      const rect = root?.getBoundingClientRect();
      const snapshot = fadeValues(clip);
      gestureRef.current = {
        mode,
        pointerId: event.pointerId,
        startX: event.clientX,
        startY: event.clientY,
        clipStart: clip.start,
        clipDuration: clip.duration,
        selectedIds: ids,
        starts,
        snapTargets: interactions.isSnappingEnabled()
          ? collectSnapTargets(project, new Set(ids), transport.time)
          : [],
        snapThreshold: SNAP_THRESHOLD_PX / pixelsPerSecond,
        fadeIn: snapshot.in,
        fadeOut: snapshot.out,
        clipLeft: rect?.left ?? 0,
        clipRight: rect?.right ?? 0,
        finalDelta: 0,
        finalTime: null,
        fadeValue: mode === 'fade-in' ? snapshot.in : snapshot.out,
        targetTrackId: null,
        moved: false,
      };
    };

  const onPointerMove = (event: ReactPointerEvent<HTMLDivElement>): void => {
    const gesture = gestureRef.current;
    if (!gesture || gesture.pointerId !== event.pointerId) return;
    const dx = event.clientX - gesture.startX;
    if (Math.abs(dx) > 1 || Math.abs(event.clientY - gesture.startY) > 1) gesture.moved = true;

    if (gesture.mode === 'move') {
      const rawStart = Math.max(0, gesture.clipStart + dx / pixelsPerSecond);
      const snapped =
        gesture.snapTargets.length > 0
          ? snapMove(
              rawStart,
              gesture.clipDuration,
              gesture.snapTargets,
              gesture.snapThreshold,
              gridStep,
            )
          : { start: rawStart, guide: null, target: null };
      let delta = snapped.start - gesture.clipStart;
      let earliest = Number.POSITIVE_INFINITY;
      for (const start of gesture.starts.values()) earliest = Math.min(earliest, start);
      if (Number.isFinite(earliest) && earliest + delta < 0) delta = -earliest;

      let deltaY = 0;
      let targetTrackId: string | null = null;
      if (gesture.selectedIds.length === 1) {
        const drop = interactions.resolveDropTrack(track.id, event.clientY);
        if (drop) {
          deltaY = drop.deltaY;
          targetTrackId = drop.trackId;
        }
      }
      applyTranslate(
        rootRef.current,
        gesture.selectedIds,
        clip.id,
        delta * pixelsPerSecond,
        deltaY,
      );
      interactions.setDropTarget(targetTrackId);
      interactions.showGuides(snapped.guide !== null ? [snapped.guide] : []);
      gesture.finalDelta = delta;
      gesture.targetTrackId = targetTrackId;
      return;
    }

    if (gesture.mode === 'trim-start') {
      const raw = Math.max(0, gesture.clipStart + dx / pixelsPerSecond);
      const snapped =
        gesture.snapTargets.length > 0
          ? snapEdge(raw, gesture.snapTargets, gesture.snapThreshold, gridStep)
          : { time: raw, target: null };
      const maxStart = gesture.clipStart + gesture.clipDuration - MIN_CLIP_DURATION;
      const nextStart = Math.min(Math.max(snapped.time, 0), maxStart);
      const root = rootRef.current;
      if (root) {
        root.style.left = `${nextStart * pixelsPerSecond}px`;
        root.style.width = `${Math.max(
          10,
          (gesture.clipStart + gesture.clipDuration - nextStart) * pixelsPerSecond,
        )}px`;
      }
      interactions.showGuides(
        Math.abs(nextStart - snapped.time) < 1e-6 && snapped.target ? [snapped.target.time] : [],
      );
      gesture.finalTime = nextStart;
      return;
    }

    if (gesture.mode === 'trim-end') {
      const raw = gesture.clipStart + gesture.clipDuration + dx / pixelsPerSecond;
      const snapped =
        gesture.snapTargets.length > 0
          ? snapEdge(raw, gesture.snapTargets, gesture.snapThreshold, gridStep)
          : { time: raw, target: null };
      const nextEnd = Math.max(gesture.clipStart + MIN_CLIP_DURATION, snapped.time);
      const root = rootRef.current;
      if (root) {
        root.style.width = `${Math.max(10, (nextEnd - gesture.clipStart) * pixelsPerSecond)}px`;
      }
      interactions.showGuides(
        Math.abs(nextEnd - snapped.time) < 1e-6 && snapped.target ? [snapped.target.time] : [],
      );
      gesture.finalTime = nextEnd;
      return;
    }

    if (gesture.mode === 'fade-in' || gesture.mode === 'fade-out') {
      const raw =
        gesture.mode === 'fade-in'
          ? (event.clientX - gesture.clipLeft) / pixelsPerSecond
          : (gesture.clipRight - event.clientX) / pixelsPerSecond;
      const other = gesture.mode === 'fade-in' ? gesture.fadeOut : gesture.fadeIn;
      const value = clampFade(raw, gesture.clipDuration, other);
      if (gesture.mode === 'fade-in' && fadeInRef.current) {
        fadeInRef.current.style.width = `${value * pixelsPerSecond}px`;
      }
      if (gesture.mode === 'fade-out' && fadeOutRef.current) {
        fadeOutRef.current.style.width = `${value * pixelsPerSecond}px`;
      }
      if (fadeLabelRef.current) {
        fadeLabelRef.current.textContent = `${value.toFixed(2)}s`;
        fadeLabelRef.current.style.opacity = '1';
      }
      gesture.fadeValue = value;
    }
  };

  const finish = (event: ReactPointerEvent<HTMLDivElement>): void => {
    const gesture = gestureRef.current;
    if (!gesture || gesture.pointerId !== event.pointerId) return;
    gestureRef.current = null;
    const root = rootRef.current;
    if (root?.hasPointerCapture(event.pointerId)) root.releasePointerCapture(event.pointerId);
    clearPreview(root, gesture.selectedIds);
    interactions.setDropTarget(null);
    interactions.showGuides([]);
    if (fadeLabelRef.current) fadeLabelRef.current.style.opacity = '0';

    if (!gesture.moved) return;

    if (gesture.mode === 'move') {
      const changedTrack = gesture.targetTrackId && gesture.targetTrackId !== track.id;
      if (Math.abs(gesture.finalDelta) > 1e-4 || changedTrack) {
        const moves = gesture.selectedIds.map((id) => {
          const originalStart = gesture.starts.get(id) ?? 0;
          return {
            clipId: id,
            start: Math.max(0, originalStart + gesture.finalDelta),
            trackId: id === clip.id ? (gesture.targetTrackId ?? undefined) : undefined,
          };
        });
        interactions.moveClips(moves);
      }
      return;
    }

    if (gesture.mode === 'trim-start' && gesture.finalTime !== null) {
      interactions.trimClip(clip.id, 'start', gesture.finalTime);
      return;
    }
    if (gesture.mode === 'trim-end' && gesture.finalTime !== null) {
      interactions.trimClip(clip.id, 'end', gesture.finalTime);
      return;
    }
    if (gesture.mode === 'fade-in') {
      interactions.setFades(clip.id, { fadeIn: gesture.fadeValue });
      return;
    }
    if (gesture.mode === 'fade-out') {
      interactions.setFades(clip.id, { fadeOut: gesture.fadeValue });
    }
  };

  return (
    <div
      ref={rootRef}
      data-clip-id={clip.id}
      data-testid={`clip-${clip.id}`}
      className={cn(
        'group pointer-events-auto absolute top-1 bottom-1 select-none overflow-hidden rounded-lg border transition-[background-color,box-shadow] duration-100',
        style.shell,
        style.glow,
        selected && 'z-10 ring-2 ring-emerald-300/90 ring-offset-1 ring-offset-[#080c12]',
        bladeMode && !locked && 'cursor-crosshair',
        !bladeMode && !locked && 'cursor-grab active:cursor-grabbing',
        locked && 'cursor-default opacity-80',
      )}
      style={{
        left: clip.start * pixelsPerSecond,
        width: clipWidth,
        touchAction: 'none',
      }}
      onPointerDown={begin('move')}
      onPointerMove={onPointerMove}
      onPointerUp={finish}
      onPointerCancel={finish}
    >
      {isAudio ? (
        <div className="pointer-events-none absolute inset-0 px-1 pb-1 pt-6">
          <WaveformCanvas
            clipId={clip.id}
            peaks={media?.waveform?.(clip)?.peaks}
            width={clipWidth}
            height={Math.max(20, 40)}
            className="opacity-90"
          />
        </div>
      ) : (
        <Filmstrip clipId={clip.id} data={media?.filmstrip?.(clip)} />
      )}

      <div className="pointer-events-none absolute inset-x-0 top-0 h-7 bg-gradient-to-b from-black/55 to-transparent" />

      <div
        ref={fadeInRef}
        className="pointer-events-none absolute inset-y-0 left-0 z-[5]"
        style={{
          width: fades.in * pixelsPerSecond,
          background: 'linear-gradient(to right, rgba(2,6,23,0.78), rgba(2,6,23,0.02))',
        }}
      />
      <div
        ref={fadeOutRef}
        className="pointer-events-none absolute inset-y-0 right-0 z-[5]"
        style={{
          width: fades.out * pixelsPerSecond,
          background: 'linear-gradient(to left, rgba(2,6,23,0.78), rgba(2,6,23,0.02))',
        }}
      />

      <div className="pointer-events-none absolute inset-x-0 top-1 z-[6] flex min-w-0 items-center gap-1.5 px-2">
        <span className={cn('grid size-4 shrink-0 place-items-center rounded-sm', style.badge)}>
          <Icon className="size-2.5 text-[#05070a]" strokeWidth={2.5} />
        </span>
        <span className="truncate text-[11px] font-medium text-zinc-100 drop-shadow">
          {clip.name}
        </span>
        {clip.muted ? <VolumeX className="size-3 shrink-0 text-zinc-300/70" /> : null}
        <span className="ml-auto shrink-0 font-mono text-[9px] tabular-nums text-zinc-300/80">
          {formatDuration(clip.duration)}
        </span>
      </div>

      <span
        ref={fadeLabelRef}
        className="pointer-events-none absolute bottom-1.5 left-1/2 z-30 -translate-x-1/2 rounded bg-black/75 px-1.5 py-0.5 font-mono text-[9px] text-zinc-100 opacity-0 transition-opacity"
      />

      {!locked && !bladeMode ? (
        <>
          <button
            type="button"
            aria-label="Trim clip start"
            className="absolute inset-y-0 left-0 z-10 w-1.5 cursor-ew-resize bg-white/0 transition-colors hover:bg-white/25"
            onPointerDown={begin('trim-start')}
          />
          <button
            type="button"
            aria-label="Trim clip end"
            className="absolute inset-y-0 right-0 z-10 w-1.5 cursor-ew-resize bg-white/0 transition-colors hover:bg-white/25"
            onPointerDown={begin('trim-end')}
          />
          <button
            type="button"
            aria-label="Fade in"
            title="Drag to set fade in"
            className={cn(
              'absolute bottom-1 left-1 z-20 size-2.5 rounded-full border border-black/50 bg-white/80 shadow transition-opacity hover:scale-125',
              selected ? 'opacity-100' : 'opacity-0 group-hover:opacity-100',
            )}
            onPointerDown={begin('fade-in')}
          />
          <button
            type="button"
            aria-label="Fade out"
            title="Drag to set fade out"
            className={cn(
              'absolute bottom-1 right-1 z-20 size-2.5 rounded-full border border-black/50 bg-white/80 shadow transition-opacity hover:scale-125',
              selected ? 'opacity-100' : 'opacity-0 group-hover:opacity-100',
            )}
            onPointerDown={begin('fade-out')}
          />
        </>
      ) : null}
    </div>
  );
}

function applyTranslate(
  root: HTMLElement | null,
  selectedIds: string[],
  primaryId: string,
  deltaX: number,
  deltaY: number,
): void {
  const content =
    root?.closest('[data-timeline-content]') ?? document.querySelector('[data-timeline-content]');
  if (!content) return;
  const nodes = content.querySelectorAll<HTMLElement>('[data-clip-id]');
  for (const node of nodes) {
    const id = node.dataset.clipId;
    if (!id || !selectedIds.includes(id)) continue;
    const offsetY = id === primaryId ? deltaY : 0;
    node.style.transform = `translate3d(${deltaX}px, ${offsetY}px, 0)`;
    node.style.zIndex = id === primaryId ? '25' : '';
  }
}

function clearPreview(root: HTMLElement | null, selectedIds: string[]): void {
  const content =
    root?.closest('[data-timeline-content]') ?? document.querySelector('[data-timeline-content]');
  if (!content) return;
  const nodes = content.querySelectorAll<HTMLElement>('[data-clip-id]');
  for (const node of nodes) {
    const id = node.dataset.clipId;
    if (!id || !selectedIds.includes(id)) continue;
    node.style.transform = '';
    node.style.zIndex = '';
  }
}
