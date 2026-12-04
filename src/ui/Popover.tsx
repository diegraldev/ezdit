import {
  type ReactNode,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import { createPortal } from 'react-dom';
import { cn } from './cn';

type Placement = 'bottom-start' | 'bottom-end' | 'top-start' | 'top-end';

interface TriggerProps {
  ref: (node: HTMLButtonElement | null) => void;
  onClick: () => void;
  'aria-expanded': boolean;
  'aria-haspopup': 'dialog';
  'aria-controls': string | undefined;
}

export interface PopoverProps {
  trigger: (props: TriggerProps) => ReactNode;
  children: ReactNode | ((close: () => void) => ReactNode);
  label: string;
  placement?: Placement;
  className?: string;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
}

interface Coords {
  top: number;
  left: number;
  origin: string;
}

const GAP = 6;

function coordsFor(rect: DOMRect, placement: Placement): Coords {
  const top = placement.startsWith('top') ? rect.top - GAP : rect.bottom + GAP;
  const left = placement.endsWith('end') ? rect.right : rect.left;
  return {
    top,
    left,
    origin: `${placement.startsWith('top') ? 'bottom' : 'top'} ${
      placement.endsWith('end') ? 'right' : 'left'
    }`,
  };
}

/** Anchored floating panel with outside-click and Escape dismissal. */
export function Popover({
  trigger,
  children,
  label,
  placement = 'bottom-start',
  className,
  open,
  onOpenChange,
}: PopoverProps) {
  const panelId = useId();
  const [internalOpen, setInternalOpen] = useState(false);
  const isOpen = open ?? internalOpen;
  const [coords, setCoords] = useState<Coords | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const panelRef = useRef<HTMLDivElement | null>(null);

  const setOpen = useCallback(
    (next: boolean) => {
      if (open === undefined) setInternalOpen(next);
      onOpenChange?.(next);
    },
    [onOpenChange, open],
  );

  const close = useCallback(() => setOpen(false), [setOpen]);

  const reposition = useCallback(() => {
    if (!triggerRef.current) return;
    setCoords(coordsFor(triggerRef.current.getBoundingClientRect(), placement));
  }, [placement]);

  useLayoutEffect(() => {
    if (!isOpen) {
      setCoords(null);
      return;
    }
    reposition();
    const frame = requestAnimationFrame(() => panelRef.current?.focus());
    return () => cancelAnimationFrame(frame);
  }, [isOpen, reposition]);

  useEffect(() => {
    if (!isOpen) return;
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node | null;
      if (!target) return;
      if (panelRef.current?.contains(target) || triggerRef.current?.contains(target)) return;
      close();
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.stopPropagation();
        close();
        triggerRef.current?.focus();
      }
    };
    const onViewportChange = () => reposition();
    document.addEventListener('pointerdown', onPointerDown, true);
    document.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('resize', onViewportChange);
    window.addEventListener('scroll', onViewportChange, true);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown, true);
      document.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener('resize', onViewportChange);
      window.removeEventListener('scroll', onViewportChange, true);
    };
  }, [close, isOpen, reposition]);

  const panel =
    isOpen && coords ? (
      <div
        ref={panelRef}
        id={panelId}
        role="dialog"
        aria-label={label}
        tabIndex={-1}
        className={cn(
          'fixed z-[70] animate-scale-in rounded-xl border border-line-strong bg-panel-raised/95 p-3 text-ink shadow-[0_24px_70px_-20px_rgba(0,0,0,0.95)] outline-none backdrop-blur-xl',
          className,
        )}
        style={{ top: coords.top, left: coords.left, transformOrigin: coords.origin }}
      >
        {typeof children === 'function' ? children(close) : children}
      </div>
    ) : null;

  return (
    <>
      {trigger({
        ref: (node) => {
          triggerRef.current = node;
        },
        onClick: () => setOpen(!isOpen),
        'aria-expanded': isOpen,
        'aria-haspopup': 'dialog',
        'aria-controls': isOpen ? panelId : undefined,
      })}
      {panel ? createPortal(panel, document.body) : null}
    </>
  );
}
