import { ChevronDown, type LucideIcon } from 'lucide-react';
import { type ReactNode, useId, useState } from 'react';
import { Collapse } from '@/ui/Collapse';
import { cn } from '@/ui/cn';

interface InspectorSectionProps {
  title: string;
  icon: LucideIcon;
  children: ReactNode;
  defaultOpen?: boolean;
  badge?: ReactNode;
  actions?: ReactNode;
  /** Show the reset dot only when the section differs from its defaults. */
  dirty?: boolean;
  onReset?: () => void;
  resetLabel?: string;
}

/**
 * Collapsible property section: a 36px header with a 10/600 label, a 14px
 * chevron and an optional reset dot. The body opens on a grid-row transition
 * (200ms) and is inert while closed, so no hidden control can take focus.
 */
export function InspectorSection({
  title,
  icon: Icon,
  children,
  defaultOpen = true,
  badge,
  actions,
  dirty = false,
  onReset,
  resetLabel,
}: InspectorSectionProps) {
  const [open, setOpen] = useState(defaultOpen);
  const contentId = useId();

  return (
    <section className="border-b border-line [contain:layout_paint]">
      <div className="flex h-9 items-center">
        <button
          type="button"
          aria-expanded={open}
          aria-controls={contentId}
          onClick={() => setOpen((value) => !value)}
          className="group flex h-full min-w-0 flex-1 items-center gap-2 px-4 text-left outline-none transition-colors focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-inset"
        >
          <Icon className="size-3.5 shrink-0 text-ghost transition-colors group-hover:text-muted" />
          <span className="truncate text-[10px] font-semibold uppercase leading-3 tracking-[0.08em] text-faint transition-colors group-hover:text-muted">
            {title}
          </span>
          {badge}
          <ChevronDown
            className={cn(
              'ml-auto size-3.5 shrink-0 text-faint transition-transform duration-[140ms] ease-[var(--ease-out)] group-hover:text-muted',
              open ? 'rotate-0' : '-rotate-90',
            )}
          />
        </button>
        <span className="grid size-6 shrink-0 place-items-center">
          {onReset && dirty ? (
            <button
              type="button"
              aria-label={resetLabel ?? `Reset ${title.toLowerCase()}`}
              title={resetLabel ?? `Reset ${title.toLowerCase()}`}
              onClick={onReset}
              className="grid size-6 place-items-center rounded-xs outline-none transition-colors hover:bg-raised focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2 focus-visible:ring-offset-panel"
            >
              <span className="size-1 rounded-full bg-accent" aria-hidden />
            </button>
          ) : null}
        </span>
        {actions ? <div className="flex shrink-0 items-center gap-0.5 pr-2">{actions}</div> : null}
      </div>
      <Collapse open={open} id={contentId}>
        <div className="space-y-3 px-4 py-3.5 [contain:layout_paint]">{children}</div>
      </Collapse>
    </section>
  );
}

/** Uppercase eyebrow used for sub-groups inside a section. */
export function InspectorLabel({
  children,
  className,
}: {
  children: ReactNode;
  className?: string;
}) {
  return (
    <span
      className={cn(
        'block text-[10px] font-semibold uppercase leading-3 tracking-[0.08em] text-faint',
        className,
      )}
    >
      {children}
    </span>
  );
}

/** Small inline empty state for a list that can gain entries. */
export function EmptyHint({ children }: { children: ReactNode }) {
  return (
    <div className="rounded-sm border border-line bg-sunken px-3 py-2.5 text-center text-[10.5px] leading-4 text-faint">
      {children}
    </div>
  );
}
