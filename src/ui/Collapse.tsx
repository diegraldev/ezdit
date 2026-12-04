import { type ReactNode, useEffect, useRef } from 'react';
import { cn } from './cn';

export interface CollapseProps {
  open: boolean;
  id?: string;
  children: ReactNode;
  className?: string;
}

/**
 * Grid-row disclosure: the row animates 0fr → 1fr, so the content keeps its
 * natural height without measuring it in JavaScript. Closed content is inert
 * and hidden from assistive tech; motion follows the global reduced-motion rule.
 */
export function Collapse({ open, id, children, className }: CollapseProps) {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (open) return;
    const active = document.activeElement;
    if (active instanceof HTMLElement && ref.current?.contains(active)) active.blur();
  }, [open]);

  return (
    <div
      ref={ref}
      id={id}
      aria-hidden={open ? undefined : true}
      inert={open ? undefined : true}
      className={cn(
        'grid transition-[grid-template-rows,opacity] duration-200 ease-[var(--ease-out)] motion-reduce:transition-none',
        open ? 'grid-rows-[1fr] opacity-100' : 'grid-rows-[0fr] opacity-0',
        className,
      )}
    >
      <div className="min-h-0 overflow-hidden">{children}</div>
    </div>
  );
}
