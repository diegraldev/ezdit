import {
  cloneElement,
  type FocusEvent,
  type ReactElement,
  type ReactNode,
  type PointerEvent as ReactPointerEvent,
  type Ref,
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
} from 'react';
import { createPortal } from 'react-dom';
import { cn } from './cn';
import { overlayRoot } from './portal';

type Side = 'top' | 'bottom' | 'left' | 'right';

interface TriggerProps {
  'aria-describedby'?: string;
  ref?: Ref<HTMLElement>;
  onPointerEnter?: (event: ReactPointerEvent<HTMLElement>) => void;
  onPointerLeave?: (event: ReactPointerEvent<HTMLElement>) => void;
  onPointerDown?: (event: ReactPointerEvent<HTMLElement>) => void;
  onFocus?: (event: FocusEvent<HTMLElement>) => void;
  onBlur?: (event: FocusEvent<HTMLElement>) => void;
}

interface TooltipProps {
  label: ReactNode;
  side?: Side;
  delay?: number;
  children: ReactElement<TriggerProps>;
  className?: string;
  /** Set false when the trigger is inside another interactive surface. */
  disabled?: boolean;
}

interface Position {
  top: number;
  left: number;
  placement: Side;
}

const OFFSET = 8;
const HIDE_DELAY = 90;

function place(rect: DOMRect, side: Side): Position {
  if (side === 'top' || side === 'bottom') {
    const top = side === 'top' ? rect.top - OFFSET : rect.bottom + OFFSET;
    return { top, left: rect.left + rect.width / 2, placement: side };
  }
  const left = side === 'left' ? rect.left - OFFSET : rect.right + OFFSET;
  return { top: rect.top + rect.height / 2, left, placement: side };
}

/**
 * Hover/focus tooltip: 420ms in, 90ms out, 8px offset, opaque overlay surface.
 * Portalled so it never clips inside scrolling panels or a modal dialog.
 */
export function Tooltip({
  label,
  side = 'top',
  delay = 420,
  children,
  className,
  disabled,
}: TooltipProps) {
  const id = useId();
  const [position, setPosition] = useState<Position | null>(null);
  const triggerRef = useRef<HTMLElement | null>(null);
  const showTimer = useRef<number | null>(null);
  const hideTimer = useRef<number | null>(null);

  const clearTimers = useCallback(() => {
    if (showTimer.current !== null) window.clearTimeout(showTimer.current);
    if (hideTimer.current !== null) window.clearTimeout(hideTimer.current);
    showTimer.current = null;
    hideTimer.current = null;
  }, []);

  const hideNow = useCallback(() => {
    clearTimers();
    setPosition(null);
  }, [clearTimers]);

  const show = useCallback(() => {
    if (disabled) return;
    clearTimers();
    showTimer.current = window.setTimeout(() => {
      if (!triggerRef.current) return;
      setPosition(place(triggerRef.current.getBoundingClientRect(), side));
    }, delay);
  }, [clearTimers, delay, disabled, side]);

  const scheduleHide = useCallback(() => {
    clearTimers();
    hideTimer.current = window.setTimeout(() => setPosition(null), HIDE_DELAY);
  }, [clearTimers]);

  useEffect(() => hideNow, [hideNow]);

  useEffect(() => {
    if (!position) return;
    window.addEventListener('scroll', hideNow, true);
    window.addEventListener('resize', hideNow);
    return () => {
      window.removeEventListener('scroll', hideNow, true);
      window.removeEventListener('resize', hideNow);
    };
  }, [hideNow, position]);

  const trigger = cloneElement(children, {
    'aria-describedby': position ? id : children.props['aria-describedby'],
    ref: (node: HTMLElement | null) => {
      triggerRef.current = node;
      const original = children.props.ref;
      if (typeof original === 'function') original(node);
      else if (original && typeof original === 'object') {
        (original as { current: HTMLElement | null }).current = node;
      }
    },
    onPointerEnter: (event: ReactPointerEvent<HTMLElement>) => {
      children.props.onPointerEnter?.(event);
      show();
    },
    onPointerLeave: (event: ReactPointerEvent<HTMLElement>) => {
      children.props.onPointerLeave?.(event);
      scheduleHide();
    },
    onPointerDown: (event: ReactPointerEvent<HTMLElement>) => {
      children.props.onPointerDown?.(event);
      hideNow();
    },
    onFocus: (event: FocusEvent<HTMLElement>) => {
      children.props.onFocus?.(event);
      show();
    },
    onBlur: (event: FocusEvent<HTMLElement>) => {
      children.props.onBlur?.(event);
      hideNow();
    },
  });

  const root = position ? overlayRoot(triggerRef.current) : null;

  const tooltip =
    position && root ? (
      <div
        id={id}
        role="tooltip"
        className={cn(
          'pointer-events-none fixed z-[80] max-w-64 animate-fade-micro rounded-[5px] border border-line-strong bg-overlay px-2 py-1 text-[11px] font-medium leading-4 text-ink shadow-popover',
          className,
        )}
        style={{
          top: position.top,
          left: position.left,
          transform:
            position.placement === 'top'
              ? 'translate(-50%, -100%)'
              : position.placement === 'bottom'
                ? 'translate(-50%, 0)'
                : position.placement === 'left'
                  ? 'translate(-100%, -50%)'
                  : 'translate(0, -50%)',
        }}
      >
        {label}
      </div>
    ) : null;

  return (
    <>
      {trigger}
      {root && tooltip ? createPortal(tooltip, root) : null}
    </>
  );
}
