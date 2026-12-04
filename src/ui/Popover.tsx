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
import { overlayRoot } from './portal';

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
const MARGIN = 8;

/**
 * Anchored floating panel: opaque `panel-raised`, 8px radius, 12px padding,
 * 140ms pop, collision flip and focus-first. Portals into the top dialog.
 */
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
    const triggerElement = triggerRef.current;
    if (!triggerElement) return;
    const rect = triggerElement.getBoundingClientRect();
    const panel = panelRef.current;
    const width = panel?.offsetWidth ?? 240;
    const height = panel?.offsetHeight ?? 0;

    const belowTop = rect.bottom + GAP;
    const aboveTop = rect.top - GAP - height;
    const fitsBelow = belowTop + height <= window.innerHeight - MARGIN;
    const fitsAbove = aboveTop >= MARGIN;
    const preferTop = placement.startsWith('top');

    let top = preferTop ? aboveTop : belowTop;
    let originBlock = preferTop ? 'bottom' : 'top';
    if (preferTop && !fitsAbove && fitsBelow) {
      top = belowTop;
      originBlock = 'top';
    } else if (!preferTop && !fitsBelow && fitsAbove) {
      top = aboveTop;
      originBlock = 'bottom';
    }
    top = Math.max(MARGIN, Math.min(top, window.innerHeight - height - MARGIN));

    let left = placement.endsWith('end') ? rect.right - width : rect.left;
    left = Math.max(MARGIN, Math.min(left, window.innerWidth - width - MARGIN));

    setCoords({
      top,
      left,
      origin: `${originBlock} ${placement.endsWith('end') ? 'right' : 'left'}`,
    });
  }, [placement]);

  useLayoutEffect(() => {
    if (!isOpen) {
      setCoords(null);
      return;
    }
    reposition();
    const frame = requestAnimationFrame(() => {
      const panel = panelRef.current;
      if (!panel) return;
      const focusable = panel.querySelector<HTMLElement>(
        'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
      );
      (focusable ?? panel).focus({ preventScroll: true });
    });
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

  const root = isOpen ? overlayRoot(triggerRef.current) : null;

  const panel = isOpen ? (
    <div
      ref={panelRef}
      id={panelId}
      role="dialog"
      data-slot="popover"
      aria-label={label}
      tabIndex={-1}
      className={cn(
        'fixed z-[70] animate-pop-in rounded-md border border-line-strong bg-panel-raised p-3 text-ink shadow-popover outline-none',
        className,
      )}
      style={{
        top: coords?.top ?? 0,
        left: coords?.left ?? 0,
        transformOrigin: coords?.origin,
        visibility: coords ? undefined : 'hidden',
      }}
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
      {root && panel ? createPortal(panel, root) : null}
    </>
  );
}
