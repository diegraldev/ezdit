import {
  type KeyboardEvent,
  type ReactNode,
  type PointerEvent as ReactPointerEvent,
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
  /** Controlled collapsed state; the panel animates to `railWidth`. */
  collapsed?: boolean;
  railWidth?: number;
  /** Slim rail rendered while collapsed (a single expand button). */
  rail?: ReactNode;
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
  collapsed = false,
  railWidth = 40,
  rail,
}: ResizablePanelProps) {
  const bounds = { min, max, fallback: defaultSize };
  const [size, setSize] = useState(() =>
    resolvePanelSize(String(readStoredSize(storageKey, defaultSize)), bounds),
  );
  const [dragging, setDragging] = useState(false);
  const elementRef = useRef<HTMLDivElement>(null);
  const sizeRef = useRef(size);
  const drag = useRef<{ start: number; startSize: number; pointerId: number } | null>(null);
  const separatorId = useId();

  const horizontal = side !== 'bottom';
  const targetSize = collapsed ? railWidth : size;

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

  const onPointerDown = (event: ReactPointerEvent<HTMLHRElement>) => {
    if (event.button !== 0) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = {
      start: horizontal ? event.clientX : event.clientY,
      startSize: sizeRef.current,
      pointerId: event.pointerId,
    };
    setDragging(true);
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
    setDragging(false);
    document.body.style.userSelect = '';
    document.body.style.cursor = '';
    if (!active) return;
    if (event.currentTarget.hasPointerCapture(active.pointerId)) {
      event.currentTarget.releasePointerCapture(active.pointerId);
    }
    applySize(sizeRef.current, true);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLHRElement>) => {
    if (event.key === 'Home') {
      event.preventDefault();
      applySize(defaultSize, true);
      return;
    }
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
      className={cn(
        'relative min-h-0 shrink-0',
        horizontal ? 'h-full' : 'w-full',
        !dragging &&
          (horizontal
            ? 'transition-[width] duration-200 ease-[var(--ease-out)]'
            : 'transition-[height] duration-200 ease-[var(--ease-out)]'),
        'motion-reduce:transition-none',
        className,
      )}
      style={horizontal ? { width: targetSize } : { height: targetSize }}
      data-panel={side}
      data-collapsed={collapsed || undefined}
      data-resizing={dragging || undefined}
    >
      <div
        className="absolute inset-0 overflow-hidden"
        aria-hidden={collapsed || undefined}
        inert={collapsed || undefined}
      >
        <div
          className={cn(horizontal ? 'h-full' : 'w-full')}
          style={horizontal ? { width: size } : { height: size }}
        >
          {children}
        </div>
      </div>
      {rail ? (
        <div
          className={cn(
            'absolute inset-0 z-10 bg-panel transition-opacity duration-[180ms] ease-[var(--ease-out)] motion-reduce:transition-none',
            collapsed ? 'opacity-100' : 'pointer-events-none opacity-0',
          )}
          aria-hidden={collapsed ? undefined : true}
          inert={collapsed ? undefined : true}
        >
          {rail}
        </div>
      ) : null}
      {collapsed ? null : (
        <hr
          id={separatorId}
          aria-label={`Resize ${label}`}
          aria-orientation={horizontal ? 'vertical' : 'horizontal'}
          aria-valuenow={Math.round(size)}
          aria-valuemin={min}
          aria-valuemax={max}
          aria-valuetext={`${Math.round(size)} pixels. Arrow keys resize, Home or double-click resets.`}
          aria-keyshortcuts="Home"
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
              : 'inset-x-0 h-2 cursor-row-resize before:inset-x-0 before:top-1/2 before:h-px before:-translate-y-1/2',
            side === 'bottom' &&
              "after:absolute after:top-1/2 after:left-1/2 after:h-1 after:w-8 after:-translate-x-1/2 after:-translate-y-1/2 after:rounded-full after:bg-line-strong after:content-[''] after:transition-colors after:duration-[140ms] after:ease-[var(--ease-out)] hover:after:bg-accent/70 focus-visible:after:bg-accent",
            side === 'bottom' && dragging && 'after:bg-accent',
            side === 'left' && '-right-[3px]',
            side === 'right' && '-left-[3px]',
            side === 'bottom' && '-top-[3px]',
          )}
          title={`Drag to resize ${label}. Double-click or press Home to reset.`}
        />
      )}
    </div>
  );
}
