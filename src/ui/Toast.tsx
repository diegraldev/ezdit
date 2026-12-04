import { AlertTriangle, CheckCircle2, Info, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { cn } from './cn';
import {
  dismissToast,
  pauseToast,
  resumeToast,
  type ToastItem,
  type ToastTone,
  useToasts,
} from './toast';

const toneMeta: Record<ToastTone, { icon: typeof Info; iconClass: string }> = {
  info: { icon: Info, iconClass: 'text-info' },
  success: { icon: CheckCircle2, iconClass: 'text-success' },
  error: { icon: AlertTriangle, iconClass: 'text-danger' },
};

const EXIT_MS = 160;

function ToastCard({ item }: { item: ToastItem }) {
  const meta = toneMeta[item.tone];
  const Icon = meta.icon;
  const [leaving, setLeaving] = useState(false);
  const exitTimer = useRef<number | null>(null);

  useEffect(
    () => () => {
      if (exitTimer.current !== null) window.clearTimeout(exitTimer.current);
    },
    [],
  );

  const dismiss = () => {
    if (leaving) return;
    setLeaving(true);
    exitTimer.current = window.setTimeout(() => dismissToast(item.id), EXIT_MS);
  };

  return (
    <div
      role={item.tone === 'error' ? 'alert' : 'status'}
      onPointerEnter={() => pauseToast(item.id)}
      onPointerLeave={() => resumeToast(item.id)}
      className={cn(
        'pointer-events-auto flex w-[min(92vw,356px)] items-start gap-3 rounded-md border border-line-strong bg-panel-raised p-3 text-ink shadow-toast',
        leaving ? 'animate-toast-out' : 'animate-toast-in',
      )}
    >
      <Icon className={cn('mt-0.5 size-3.5 shrink-0', meta.iconClass)} aria-hidden />
      <div className="min-w-0 flex-1">
        <p className="text-[12px] font-medium leading-4">{item.title}</p>
        {item.description ? (
          <p className="mt-1 text-[11.5px] leading-4 text-muted">{item.description}</p>
        ) : null}
      </div>
      <button
        type="button"
        aria-label="Dismiss notification"
        onClick={dismiss}
        className="-mr-1 -mt-1 grid size-6 shrink-0 place-items-center rounded-xs text-faint outline-none transition-colors hover:bg-white/[0.05] hover:text-ink focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2 focus-visible:ring-offset-panel-raised"
      >
        <X className="size-3" />
      </button>
    </div>
  );
}

/** Bottom-right stack, 3 maximum, promoted to the top layer so modal dialogs cannot cover it. */
export function ToastViewport() {
  const items = useToasts();
  const viewportRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const viewport = viewportRef.current;
    if (!viewport || !('showPopover' in viewport)) return;
    if (items.length === 0) {
      if (viewport.matches(':popover-open')) viewport.hidePopover();
      return;
    }

    // Re-inserting promotes the stack above a dialog that opened after the last toast.
    const promote = () => {
      if (viewport.matches(':popover-open')) viewport.hidePopover();
      viewport.showPopover();
    };
    promote();

    const observer = new MutationObserver(promote);
    observer.observe(document.body, {
      subtree: true,
      attributes: true,
      attributeFilter: ['open'],
    });
    return () => observer.disconnect();
  }, [items.length]);

  if (items.length === 0) return null;

  return createPortal(
    <div
      ref={viewportRef}
      popover="manual"
      aria-live="polite"
      aria-atomic="false"
      className="pointer-events-none fixed inset-auto bottom-4 right-4 z-[90] m-0 flex h-auto w-auto flex-col items-end gap-2 overflow-visible border-0 bg-transparent p-0"
    >
      {items.map((item) => (
        <ToastCard key={item.id} item={item} />
      ))}
    </div>,
    document.body,
  );
}
