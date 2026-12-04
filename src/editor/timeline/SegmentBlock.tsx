import { type ReactNode, type PointerEvent as ReactPointerEvent, useRef } from 'react';
import { cn } from '@/ui/cn';

type GestureMode = 'move' | 'trim-start' | 'trim-end';

interface Gesture {
  mode: GestureMode;
  pointerId: number;
  startX: number;
  start: number;
  end: number;
  finalStart: number;
  finalEnd: number;
  moved: boolean;
}

interface SegmentBlockProps {
  start: number;
  end: number;
  pixelsPerSecond: number;
  selected: boolean;
  minDuration: number;
  accent: 'amber' | 'sky';
  testId?: string;
  title?: string;
  onSelect: () => void;
  onMove: (start: number) => void;
  onTrim: (edge: 'start' | 'end', time: number) => void;
  onDoubleClick?: () => void;
  children: ReactNode;
}

const ACCENTS = {
  amber: {
    shell: 'border-amber-300/40 bg-amber-400/12 hover:bg-amber-400/18',
    ring: 'ring-amber-300/90',
    selectedBg: 'bg-amber-400/20',
  },
  sky: {
    shell: 'border-sky-300/40 bg-sky-400/12 hover:bg-sky-400/18',
    ring: 'ring-sky-300/90',
    selectedBg: 'bg-sky-400/20',
  },
} as const;

/**
 * Movable / trimmable block used by the Effects and Captions lanes. Keeps
 * drag previews on the DOM so pointer moves never re-render React.
 */
export function SegmentBlock({
  start,
  end,
  pixelsPerSecond,
  selected,
  minDuration,
  accent,
  testId,
  title,
  onSelect,
  onMove,
  onTrim,
  onDoubleClick,
  children,
}: SegmentBlockProps) {
  const rootRef = useRef<HTMLDivElement>(null);
  const gestureRef = useRef<Gesture | null>(null);
  const style = ACCENTS[accent];

  const begin =
    (mode: GestureMode) =>
    (event: ReactPointerEvent<HTMLElement>): void => {
      event.stopPropagation();
      event.preventDefault();
      onSelect();
      const root = rootRef.current;
      root?.setPointerCapture(event.pointerId);
      gestureRef.current = {
        mode,
        pointerId: event.pointerId,
        startX: event.clientX,
        start,
        end,
        finalStart: start,
        finalEnd: end,
        moved: false,
      };
    };

  const onPointerMove = (event: ReactPointerEvent<HTMLDivElement>): void => {
    const gesture = gestureRef.current;
    if (!gesture || gesture.pointerId !== event.pointerId) return;
    const dx = event.clientX - gesture.startX;
    if (Math.abs(dx) > 1) gesture.moved = true;
    const root = rootRef.current;
    if (!root) return;

    if (gesture.mode === 'move') {
      root.style.transform = `translate3d(${dx}px, 0, 0)`;
      gesture.finalStart = Math.max(0, gesture.start + dx / pixelsPerSecond);
      return;
    }
    if (gesture.mode === 'trim-start') {
      const nextStart = Math.max(
        0,
        Math.min(gesture.start + dx / pixelsPerSecond, gesture.end - minDuration),
      );
      root.style.left = `${nextStart * pixelsPerSecond}px`;
      root.style.width = `${Math.max(6, (gesture.end - nextStart) * pixelsPerSecond)}px`;
      gesture.finalStart = nextStart;
      return;
    }
    const nextEnd = Math.max(gesture.start + minDuration, gesture.end + dx / pixelsPerSecond);
    root.style.width = `${Math.max(6, (nextEnd - gesture.start) * pixelsPerSecond)}px`;
    gesture.finalEnd = nextEnd;
  };

  const finish = (event: ReactPointerEvent<HTMLDivElement>): void => {
    const gesture = gestureRef.current;
    if (!gesture || gesture.pointerId !== event.pointerId) return;
    gestureRef.current = null;
    const root = rootRef.current;
    if (root?.hasPointerCapture(event.pointerId)) root.releasePointerCapture(event.pointerId);

    if (root) {
      root.style.transform = '';
      root.style.left = `${start * pixelsPerSecond}px`;
      root.style.width = `${Math.max(6, (end - start) * pixelsPerSecond)}px`;
    }
    if (!gesture.moved) return;

    if (gesture.mode === 'move') {
      if (Math.abs(gesture.finalStart - start) > 1e-4) onMove(gesture.finalStart);
      return;
    }
    if (gesture.mode === 'trim-start') {
      if (Math.abs(gesture.finalStart - start) > 1e-4) onTrim('start', gesture.finalStart);
      return;
    }
    if (Math.abs(gesture.finalEnd - end) > 1e-4) onTrim('end', gesture.finalEnd);
  };

  return (
    // biome-ignore lint/a11y/useSemanticElements: a draggable timeline segment is not a fieldset.
    <div
      ref={rootRef}
      data-segment-id={testId}
      title={title}
      role="group"
      aria-label={title ?? 'Timeline segment'}
      className={cn(
        'group pointer-events-auto absolute top-1 bottom-1 min-w-0 select-none overflow-hidden rounded-md border transition-[background-color,box-shadow] duration-100',
        style.shell,
        selected && cn('z-10 ring-2 ring-offset-1 ring-offset-[#080c12]', style.ring),
        'cursor-grab active:cursor-grabbing',
      )}
      style={{
        left: start * pixelsPerSecond,
        width: Math.max(6, (end - start) * pixelsPerSecond),
        touchAction: 'none',
      }}
      onPointerDown={begin('move')}
      onPointerMove={onPointerMove}
      onPointerUp={finish}
      onPointerCancel={finish}
      onDoubleClick={(event) => {
        event.stopPropagation();
        onDoubleClick?.();
      }}
    >
      <div className="pointer-events-none relative flex h-full items-center gap-1.5 overflow-hidden px-2">
        {children}
      </div>
      <button
        type="button"
        aria-label="Trim start"
        className={cn(
          'absolute inset-y-0 left-0 z-10 w-1.5 cursor-ew-resize bg-white/0 transition-colors hover:bg-white/25',
          selected ? 'opacity-100' : 'opacity-0 group-hover:opacity-100',
        )}
        onPointerDown={begin('trim-start')}
        onDoubleClick={(event) => event.stopPropagation()}
      />
      <button
        type="button"
        aria-label="Trim end"
        className={cn(
          'absolute inset-y-0 right-0 z-10 w-1.5 cursor-ew-resize bg-white/0 transition-colors hover:bg-white/25',
          selected ? 'opacity-100' : 'opacity-0 group-hover:opacity-100',
        )}
        onPointerDown={begin('trim-end')}
        onDoubleClick={(event) => event.stopPropagation()}
      />
    </div>
  );
}
