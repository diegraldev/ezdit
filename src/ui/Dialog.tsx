import { X } from 'lucide-react';
import { type ReactNode, useEffect, useId, useRef } from 'react';
import { cn } from './cn';
import { IconButton } from './IconButton';

export interface DialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: ReactNode;
  description?: ReactNode;
  icon?: ReactNode;
  children: ReactNode;
  footer?: ReactNode;
  size?: 'sm' | 'md' | 'lg' | 'xl';
  /** Set false for a full-bleed body (e.g. media previews). */
  padded?: boolean;
  className?: string;
  /** Prevent closing while a job is running. */
  dismissible?: boolean;
  /** Sets aria-busy and blocks Escape/backdrop dismissal. */
  busy?: boolean;
}

const sizes = {
  sm: 'w-[min(92vw,420px)]',
  md: 'w-[min(92vw,560px)]',
  lg: 'w-[min(94vw,720px)]',
  xl: 'w-[min(96vw,900px)]',
};

/**
 * Native modal dialog: focus containment, Escape handling and a blurred scrim
 * for free. The panel itself is opaque `panel-raised` with a 12px radius.
 */
export function Dialog({
  open,
  onOpenChange,
  title,
  description,
  icon,
  children,
  footer,
  size = 'md',
  padded = true,
  className,
  dismissible = true,
  busy = false,
}: DialogProps) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const descriptionId = useId();
  const canDismiss = dismissible && !busy;

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) {
      dialog.showModal();
      dialog.focus();
    } else if (!open && dialog.open) {
      dialog.close();
    }
  }, [open]);

  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      aria-describedby={description ? descriptionId : undefined}
      aria-busy={busy || undefined}
      className={cn(
        'm-auto max-h-[86dvh] overflow-hidden rounded-xl border border-line-strong bg-panel-raised p-0 text-ink shadow-dialog outline-none',
        sizes[size],
        className,
      )}
      onCancel={(event) => {
        event.preventDefault();
        if (canDismiss) onOpenChange(false);
      }}
      onPointerDown={(event) => {
        if (!canDismiss) return;
        if (event.target === ref.current) onOpenChange(false);
      }}
    >
      {open ? (
        <div className="flex max-h-[86dvh] flex-col">
          <header className="flex min-h-[52px] items-center gap-3 border-b border-line px-5 py-3">
            {icon ? (
              <div className="grid size-8 shrink-0 place-items-center rounded-sm border border-line-strong bg-raised text-muted">
                {icon}
              </div>
            ) : null}
            <div className="min-w-0 flex-1">
              <h2
                id={titleId}
                className="text-base font-[560] leading-6 tracking-[-0.01em] text-ink"
              >
                {title}
              </h2>
              {description ? (
                <p id={descriptionId} className="mt-1 text-xs leading-5 text-muted">
                  {description}
                </p>
              ) : null}
            </div>
            <IconButton
              label="Close"
              tooltip={false}
              size="sm"
              onClick={() => onOpenChange(false)}
              disabled={!canDismiss}
              className="-mr-1"
            >
              <X />
            </IconButton>
          </header>

          <div className={cn('min-h-0 flex-1 overflow-y-auto', padded ? 'p-5' : '')}>
            {children}
          </div>

          {footer ? (
            <footer className="flex min-h-14 items-center gap-2 border-t border-line bg-canvas/30 px-5 py-2.5">
              {footer}
            </footer>
          ) : null}
        </div>
      ) : null}
    </dialog>
  );
}
