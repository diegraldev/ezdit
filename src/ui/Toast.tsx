import { AlertTriangle, CheckCircle2, Info, X } from 'lucide-react';
import { createPortal } from 'react-dom';
import { cn } from './cn';
import { dismissToast, type ToastItem, type ToastTone, useToasts } from './toast';

const toneMeta: Record<ToastTone, { icon: typeof Info; shell: string; iconClass: string }> = {
  info: {
    icon: Info,
    shell: 'border-line-strong',
    iconClass: 'text-info',
  },
  success: {
    icon: CheckCircle2,
    shell: 'border-accent/25',
    iconClass: 'text-accent',
  },
  error: {
    icon: AlertTriangle,
    shell: 'border-danger/30',
    iconClass: 'text-danger',
  },
};

function ToastCard({ item }: { item: ToastItem }) {
  const meta = toneMeta[item.tone];
  const Icon = meta.icon;

  return (
    <div
      role={item.tone === 'error' ? 'alert' : 'status'}
      className={cn(
        'pointer-events-auto flex w-[min(92vw,360px)] animate-toast-in items-start gap-3 rounded-xl border bg-panel-raised/95 p-3 text-ink shadow-[0_24px_60px_-20px_rgba(0,0,0,0.95)] backdrop-blur-xl',
        meta.shell,
      )}
    >
      <Icon className={cn('mt-0.5 size-4 shrink-0', meta.iconClass)} aria-hidden />
      <div className="min-w-0 flex-1">
        <p className="text-[12px] font-medium leading-snug">{item.title}</p>
        {item.description ? (
          <p className="mt-0.5 text-[11px] leading-relaxed text-muted">{item.description}</p>
        ) : null}
      </div>
      <button
        type="button"
        aria-label="Dismiss notification"
        onClick={() => dismissToast(item.id)}
        className="-mr-1 -mt-1 grid size-6 shrink-0 place-items-center rounded-md text-faint transition-colors hover:bg-white/5 hover:text-ink"
      >
        <X className="size-3" />
      </button>
    </div>
  );
}

/** Bottom-right stack, portalled above the editor. */
export function ToastViewport() {
  const items = useToasts();
  if (items.length === 0) return null;
  return createPortal(
    <div
      aria-live="polite"
      aria-atomic="false"
      className="pointer-events-none fixed bottom-4 right-4 z-[90] flex flex-col items-end gap-2"
    >
      {items.map((item) => (
        <ToastCard key={item.id} item={item} />
      ))}
    </div>,
    document.body,
  );
}
