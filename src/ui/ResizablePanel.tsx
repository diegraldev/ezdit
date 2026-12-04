import {
  type KeyboardEvent,
  type ReactNode,
  type PointerEvent as ReactPointerEvent,
  useEffect,
  useId,
  useRef,
  useState,
} from 'react';
import { cn } from './cn';
import { resizeFromDelta, resolvePanelSize } from './split';

export interface ResizablePanelProps {
  side: 'left' | 'right' | 'bottom';
  defaultSize: number;
  min: number;
  max: number;
  storageKey: string;
  label: string;
  children: ReactNode;
  className?: string;
}

const KEYBOARD_STEP = 16;

function readStoredSize(storageKey: string, fallback: number): number {
  if (typeof window === 'undefined') return fallback;
  try {
    return Number.parseFloat(window.localStorage.getItem(storageKey) ?? '') || fallback;
  } catch {
    return fallback;
  }
}

function writeStoredSize(storageKey: string, size: number): void {
  try {
    window.localStorage.setItem(storageKey, String(size));
  } catch {
    // Private mode or a full quota: sizing is a nicety, never fatal.
  }
}

/**
 * A panel with a draggable edge. The live resize writes DOM styles so React does
 * not re-render the editor at pointer-move speed; state commits once on release.
 */
export function ResizablePanel({
  side,
  defaultSize,
  min,
  max,
  storageKey,
  label,
  children,
  className,
}: ResizablePanelProps) {
  const bounds = { min, max, fallback: defaultSize };
  const [size, setSize] = useState(() =>
    resolvePanelSize(String(readStoredSize(storageKey, defaultSize)), bounds),
  );
  const elementRef = useRef<HTMLDivElement>(null);
  const sizeRef = useRef(size);
  const drag = useRef<{ start: number; startSize: number; pointerId: number } | null>(null);
  const separatorId = useId();

  const horizontal = side !== 'bottom';

  const applySize = (next: number, persist: boolean) => {
    sizeRef.current = next;
    const element = elementRef.current;
    if (element) {
      if (horizontal) element.style.width = `${next}px`;
      else element.style.height = `${next}px`;
    }
    if (persist) {
      setSize(next);
      writeStoredSize(storageKey, next);
    }
  };

  useEffect(() => {
    const element = elementRef.current;
    if (!element) return;
    if (horizontal) {
      element.style.width = `${size}px`;
      element.style.height = '';
    } else {
      element.style.height = `${size}px`;
      element.style.width = '';
    }
  }, [horizontal, size]);

  const onPointerDown = (event: ReactPointerEvent<HTMLHRElement>) => {
    if (event.button !== 0) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = {
      start: horizontal ? event.clientX : event.clientY,
      startSize: sizeRef.current,
      pointerId: event.pointerId,
    };
    document.body.style.userSelect = 'none';
    document.body.style.cursor = horizontal ? 'col-resize' : 'row-resize';
  };

  const onPointerMove = (event: ReactPointerEvent<HTMLHRElement>) => {
    const active = drag.current;
    if (!active) return;
    const position = horizontal ? event.clientX : event.clientY;
    const invert = side === 'right' || side === 'bottom';
    applySize(resizeFromDelta(active.startSize, position - active.start, bounds, invert), false);
  };

  const endDrag = (event: ReactPointerEvent<HTMLHRElement>) => {
    const active = drag.current;
    drag.current = null;
    document.body.style.userSelect = '';
    document.body.style.cursor = '';
    if (!active) return;
    if (event.currentTarget.hasPointerCapture(active.pointerId)) {
      event.currentTarget.releasePointerCapture(active.pointerId);
    }
    applySize(sizeRef.current, true);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLHRElement>) => {
    const decrease =
      (horizontal && event.key === 'ArrowLeft') || (!horizontal && event.key === 'ArrowUp');
    const increase =
      (horizontal && event.key === 'ArrowRight') || (!horizontal && event.key === 'ArrowDown');
    if (!decrease && !increase) return;
    event.preventDefault();
    const direction = increase ? 1 : -1;
    const invert = side === 'right' || side === 'bottom';
    const step = event.shiftKey
      ? KEYBOARD_STEP * 4
      : event.altKey
        ? KEYBOARD_STEP / 4
        : KEYBOARD_STEP;
    const next = resizeFromDelta(sizeRef.current, direction * step, bounds, invert);
    applySize(next, true);
  };

  return (
    <div
      ref={elementRef}
      className={cn('relative min-h-0 shrink-0', horizontal ? 'h-full' : 'w-full', className)}
      style={horizontal ? { width: size } : { height: size }}
      data-panel={side}
    >
      {children}
      <hr
        id={separatorId}
        aria-label={`Resize ${label}`}
        aria-orientation={horizontal ? 'vertical' : 'horizontal'}
        aria-valuenow={Math.round(size)}
        aria-valuemin={min}
        aria-valuemax={max}
        aria-valuetext={`${Math.round(size)} pixels`}
        tabIndex={0}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
        onKeyDown={onKeyDown}
        onDoubleClick={() => applySize(defaultSize, true)}
        className={cn(
          "group/separator absolute z-40 m-0 touch-none border-0 bg-transparent outline-none before:absolute before:bg-line-strong before:content-[''] before:transition-colors before:duration-[140ms] before:ease-[var(--ease-out)] hover:before:bg-accent/60 focus-visible:before:bg-accent",
          horizontal
            ? 'inset-y-0 w-1.5 cursor-col-resize before:inset-y-0 before:left-1/2 before:w-px before:-translate-x-1/2'
            : 'inset-x-0 h-1.5 cursor-row-resize before:inset-x-0 before:top-1/2 before:h-px before:-translate-y-1/2',
          side === 'left' && '-right-[3px]',
          side === 'right' && '-left-[3px]',
          side === 'bottom' && '-top-[3px]',
        )}
        title={`Drag to resize ${label}. Double-click to reset.`}
      />
    </div>
  );
}
