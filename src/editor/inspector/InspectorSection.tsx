import { ChevronDown, type LucideIcon } from 'lucide-react';
import { type ReactNode, useId, useState } from 'react';
import { cn } from '@/ui/cn';

interface InspectorSectionProps {
  title: string;
  icon: LucideIcon;
  children: ReactNode;
  defaultOpen?: boolean;
  badge?: ReactNode;
  actions?: ReactNode;
}

/** Collapsible section with a quiet header and a hairline divider. */
export function InspectorSection({
  title,
  icon: Icon,
  children,
  defaultOpen = true,
  badge,
  actions,
}: InspectorSectionProps) {
  const [open, setOpen] = useState(defaultOpen);
  const contentId = useId();

  return (
    <section className="border-b border-line/70">
      <div className="flex items-center">
        <button
          type="button"
          aria-expanded={open}
          aria-controls={contentId}
          onClick={() => setOpen((value) => !value)}
          className="group flex min-w-0 flex-1 items-center gap-2 px-4 py-2.5 text-left"
        >
          <Icon className="size-3.5 shrink-0 text-ghost transition-colors group-hover:text-muted" />
          <span className="truncate text-[10px] font-semibold uppercase tracking-[0.14em] text-muted">
            {title}
          </span>
          {badge}
          <ChevronDown
            className={cn(
              'ml-auto size-3 shrink-0 text-ghost transition-transform duration-200',
              open ? 'rotate-0' : '-rotate-90',
            )}
          />
        </button>
        {actions ? <div className="flex items-center gap-0.5 pr-3">{actions}</div> : null}
      </div>
      {open ? (
        <div id={contentId} className="animate-fade-in space-y-3 px-4 pb-4">
          {children}
        </div>
      ) : null}
    </section>
  );
}

/** Small inline hint for features owned by a later workstream. */
export function SectionNote({ children, badge }: { children: ReactNode; badge?: string }) {
  return (
    <p className="flex items-start gap-1.5 rounded-md border border-line bg-black/15 px-2 py-1.5 text-[10px] leading-relaxed text-faint">
      {badge ? (
        <span className="mt-px shrink-0 rounded border border-line-strong bg-white/[0.04] px-1 py-0.5 font-mono text-[8.5px] uppercase tracking-wider text-ghost">
          {badge}
        </span>
      ) : null}
      <span className="min-w-0">{children}</span>
    </p>
  );
}

export function EmptyHint({ children }: { children: ReactNode }) {
  return (
    <div className="rounded-lg border border-dashed border-line bg-black/10 px-3 py-3 text-center text-[10px] leading-relaxed text-faint">
      {children}
    </div>
  );
}
