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
}

const sizes = {
  sm: 'w-[min(92vw,420px)]',
  md: 'w-[min(92vw,560px)]',
  lg: 'w-[min(94vw,720px)]',
  xl: 'w-[min(96vw,900px)]',
};

/** Native modal dialog: focus containment, Escape handling and a blurred backdrop for free. */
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
}: DialogProps) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const descriptionId = useId();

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

  useEffect(() => {
    if (open) return;
    const dialog = ref.current;
    if (dialog?.open) dialog.close();
  }, [open]);

  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      aria-describedby={description ? descriptionId : undefined}
      className={cn(
        'm-auto max-h-[86dvh] overflow-hidden rounded-2xl border border-line-strong bg-panel-raised p-0 text-ink shadow-[0_40px_120px_-30px_rgba(0,0,0,0.95)] outline-none',
        sizes[size],
        className,
      )}
      onCancel={(event) => {
        event.preventDefault();
        if (dismissible) onOpenChange(false);
      }}
      onPointerDown={(event) => {
        if (!dismissible) return;
        if (event.target === ref.current) onOpenChange(false);
      }}
    >
      {open ? (
        <div className="flex max-h-[86dvh] flex-col">
          <header className="flex items-start gap-3 border-b border-line px-5 py-4">
            {icon ? (
              <div className="mt-0.5 grid size-8 shrink-0 place-items-center rounded-lg border border-line-accent bg-accent-soft text-accent">
                {icon}
              </div>
            ) : null}
            <div className="min-w-0 flex-1">
              <h2 id={titleId} className="text-[14px] font-semibold tracking-tight text-ink">
                {title}
              </h2>
              {description ? (
                <p id={descriptionId} className="mt-1 text-[11.5px] leading-relaxed text-muted">
                  {description}
                </p>
              ) : null}
            </div>
            <IconButton
              label="Close"
              tooltip={false}
              size="sm"
              onClick={() => onOpenChange(false)}
              disabled={!dismissible}
              className="-mr-1 -mt-0.5"
            >
              <X />
            </IconButton>
          </header>

          <div className={cn('min-h-0 flex-1 overflow-y-auto', padded ? 'px-5 py-5' : '')}>
            {children}
          </div>

          {footer ? (
            <footer className="flex items-center gap-2 border-t border-line bg-black/15 px-5 py-3">
              {footer}
            </footer>
          ) : null}
        </div>
      ) : null}
    </dialog>
  );
}
