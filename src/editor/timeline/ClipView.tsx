import { Image as ImageIcon, Mic, Monitor, UserRound, Video, VolumeX } from 'lucide-react';
import {
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  useRef,
} from 'react';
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

const CLIP_STYLES: Record<ClipKind, { shell: string; stripe: string; icon: typeof Monitor }> = {
  screen: {
    shell: 'border-edge-screen bg-lane-screen text-ink-screen',
    stripe: 'bg-accent',
    icon: Monitor,
  },
  webcam: {
    shell: 'border-edge-webcam bg-lane-webcam text-ink-webcam',
    stripe: 'bg-warning',
    icon: UserRound,
  },
  video: {
    shell: 'border-edge-video bg-lane-video text-ink-video',
    stripe: 'bg-success',
    icon: Video,
  },
  image: {
    shell: 'border-edge-image bg-lane-image text-ink-image',
    stripe: 'bg-ink-image',
    icon: ImageIcon,
  },
  audio: {
    shell: 'border-edge-audio bg-lane-audio text-ink-audio',
    stripe: 'bg-accent-dim',
    icon: Mic,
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
  const fps = useProjectStore((state) => state.project.canvas.fps);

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

  const onKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>): void => {
    if (event.metaKey || event.ctrlKey) return;
    const key = event.key;
    if (key === 'Enter') {
      event.preventDefault();
      event.stopPropagation();
      interactions.selectOnly(clip.id);
      return;
    }
    if (locked) return;
    if (key === 'Delete' || key === 'Backspace') {
      event.preventDefault();
      event.stopPropagation();
      interactions.deleteClip(clip.id);
      return;
    }
    if (key.toLowerCase() === 'b') {
      const time = transport.time;
      if (time > clip.start && time < clip.start + clip.duration) {
        event.preventDefault();
        event.stopPropagation();
        interactions.splitClip(clip.id, time);
      }
      return;
    }
    if (key !== 'ArrowLeft' && key !== 'ArrowRight') return;

    event.preventDefault();
    event.stopPropagation();
    const frame = 1 / Math.max(1, Math.round(fps));
    const step = frame * (event.shiftKey ? 10 : 1);
    const direction = key === 'ArrowRight' ? 1 : -1;
    if (event.altKey) {
      if (direction < 0) {
        const nextStart = Math.max(0, clip.start - step);
        if (nextStart < clip.start + clip.duration - MIN_CLIP_DURATION) {
          interactions.trimClip(clip.id, 'start', nextStart);
        }
      } else {
        interactions.trimClip(clip.id, 'end', clip.start + clip.duration + step);
      }
      return;
    }
    interactions.moveClips([
      { clipId: clip.id, trackId: track.id, start: Math.max(0, clip.start + direction * step) },
    ]);
  };

  return (
    // biome-ignore lint/a11y/useSemanticElements: a clip owns drag gestures and nests trim/fade buttons, so it cannot be a <button>.
    <div
      ref={rootRef}
      data-clip-id={clip.id}
      data-testid={`clip-${clip.id}`}
      role="button"
      tabIndex={0}
      aria-pressed={selected}
      aria-label={`${clip.name}, ${Math.round(clip.duration)} seconds, track ${track.name}`}
      className={cn(
        'group pointer-events-auto absolute top-1 bottom-1 select-none overflow-hidden rounded-sm border text-left transition-[background-color,border-color,box-shadow] duration-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2 focus-visible:ring-offset-canvas',
        style.shell,
        selected && 'z-10 ring-1 ring-accent ring-offset-1 ring-offset-canvas',
        bladeMode && !locked && 'cursor-crosshair',
        !bladeMode && !locked && 'cursor-grab active:cursor-grabbing',
        locked && 'cursor-default opacity-70',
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
      onKeyDown={onKeyDown}
    >
      <span
        aria-hidden="true"
        className={cn('pointer-events-none absolute inset-y-0 left-0 z-[7] w-0.5', style.stripe)}
      />

      {isAudio ? (
        <div className="pointer-events-none absolute inset-0 px-1 py-1">
          <WaveformCanvas
            clipId={clip.id}
            peaks={media?.waveform?.(clip)?.peaks}
            width={clipWidth}
            height={34}
          />
        </div>
      ) : (
        <Filmstrip clipId={clip.id} data={media?.filmstrip?.(clip)} />
      )}

      <div className="pointer-events-none absolute inset-x-0 top-0 h-6 bg-canvas/55" />

      <div
        ref={fadeInRef}
        className="pointer-events-none absolute inset-y-0 left-0 z-[5]"
        style={{
          width: fades.in * pixelsPerSecond,
          background:
            'linear-gradient(to right, color-mix(in srgb, var(--color-canvas) 82%, transparent), transparent)',
        }}
      />
      <div
        ref={fadeOutRef}
        className="pointer-events-none absolute inset-y-0 right-0 z-[5]"
        style={{
          width: fades.out * pixelsPerSecond,
          background:
            'linear-gradient(to left, color-mix(in srgb, var(--color-canvas) 82%, transparent), transparent)',
        }}
      />

      <div className="pointer-events-none absolute inset-x-0 top-0 z-[6] flex min-w-0 items-center gap-1.5 px-2 py-1">
        <Icon className="size-3 shrink-0 text-muted" />
        <span className="truncate text-[11px] font-medium leading-none">{clip.name}</span>
        {clip.muted ? <VolumeX className="size-3 shrink-0 text-muted" /> : null}
        <span className="ml-auto shrink-0 font-mono text-[10px] tabular-nums text-muted">
          {formatDuration(clip.duration)}
        </span>
      </div>

      <span
        ref={fadeLabelRef}
        className="pointer-events-none absolute bottom-1.5 left-1/2 z-30 -translate-x-1/2 rounded-xs bg-panel/90 px-1.5 py-0.5 font-mono text-[10px] text-ink opacity-0 transition-opacity"
      />

      {!locked && !bladeMode ? (
        <>
          <button
            type="button"
            tabIndex={-1}
            aria-label="Trim clip start"
            className="absolute inset-y-0 left-0 z-10 w-2 cursor-ew-resize focus-visible:outline-none"
            onPointerDown={begin('trim-start')}
          >
            <span
              className={cn(
                'absolute inset-y-1 left-0 w-0.5 bg-bone/70 transition-opacity',
                selected ? 'opacity-100' : 'opacity-0 group-hover:opacity-100',
              )}
            />
          </button>
          <button
            type="button"
            tabIndex={-1}
            aria-label="Trim clip end"
            className="absolute inset-y-0 right-0 z-10 w-2 cursor-ew-resize focus-visible:outline-none"
            onPointerDown={begin('trim-end')}
          >
            <span
              className={cn(
                'absolute inset-y-1 right-0 w-0.5 bg-bone/70 transition-opacity',
                selected ? 'opacity-100' : 'opacity-0 group-hover:opacity-100',
              )}
            />
          </button>
          <button
            type="button"
            tabIndex={-1}
            aria-label="Fade in"
            title="Drag to set fade in"
            className={cn(
              'absolute bottom-1 left-1 z-20 grid size-3.5 cursor-ew-resize place-items-center transition-opacity',
              selected ? 'opacity-100' : 'opacity-0 group-hover:opacity-100',
            )}
            onPointerDown={begin('fade-in')}
          >
            <span className="size-2 rotate-45 border border-bone-ink/40 bg-bone/85" />
          </button>
          <button
            type="button"
            tabIndex={-1}
            aria-label="Fade out"
            title="Drag to set fade out"
            className={cn(
              'absolute bottom-1 right-1 z-20 grid size-3.5 cursor-ew-resize place-items-center transition-opacity',
              selected ? 'opacity-100' : 'opacity-0 group-hover:opacity-100',
            )}
            onPointerDown={begin('fade-out')}
          >
            <span className="size-2 rotate-45 border border-bone-ink/40 bg-bone/85" />
          </button>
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
