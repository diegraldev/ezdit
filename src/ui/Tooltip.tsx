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

function place(rect: DOMRect, side: Side): Position {
  if (side === 'top' || side === 'bottom') {
    const top = side === 'top' ? rect.top - OFFSET : rect.bottom + OFFSET;
    return { top, left: rect.left + rect.width / 2, placement: side };
  }
  const left = side === 'left' ? rect.left - OFFSET : rect.right + OFFSET;
  return { top: rect.top + rect.height / 2, left, placement: side };
}

/**
 * Hover/focus tooltip rendered in a portal so it never clips inside scrolling panels.
 * The trigger keeps its own handlers and ref; they are chained, not replaced.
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
  const timer = useRef<number | null>(null);

  const clearTimer = useCallback(() => {
    if (timer.current !== null) window.clearTimeout(timer.current);
    timer.current = null;
  }, []);

  const hide = useCallback(() => {
    clearTimer();
    setPosition(null);
  }, [clearTimer]);

  const show = useCallback(() => {
    if (disabled) return;
    clearTimer();
    timer.current = window.setTimeout(() => {
      if (!triggerRef.current) return;
      setPosition(place(triggerRef.current.getBoundingClientRect(), side));
    }, delay);
  }, [clearTimer, delay, disabled, side]);

  useEffect(() => hide, [hide]);

  useEffect(() => {
    if (!position) return;
    const onScroll = () => hide();
    window.addEventListener('scroll', onScroll, true);
    window.addEventListener('resize', onScroll);
    return () => {
      window.removeEventListener('scroll', onScroll, true);
      window.removeEventListener('resize', onScroll);
    };
  }, [hide, position]);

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
      hide();
    },
    onPointerDown: (event: ReactPointerEvent<HTMLElement>) => {
      children.props.onPointerDown?.(event);
      hide();
    },
    onFocus: (event: FocusEvent<HTMLElement>) => {
      children.props.onFocus?.(event);
      show();
    },
    onBlur: (event: FocusEvent<HTMLElement>) => {
      children.props.onBlur?.(event);
      hide();
    },
  });

  const tooltip = position ? (
    <div
      id={id}
      role="tooltip"
      className={cn(
        'pointer-events-none fixed z-[80] max-w-64 animate-fade-in rounded-md border border-line-strong bg-overlay/95 px-2 py-1 text-[11px] font-medium leading-snug text-ink shadow-[0_12px_30px_-12px_rgba(0,0,0,0.9)] backdrop-blur-sm',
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
      {tooltip ? createPortal(tooltip, document.body) : null}
    </>
  );
}
