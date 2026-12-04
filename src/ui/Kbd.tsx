import type { ReactNode } from 'react';
import { cn } from './cn';

/** Shortcut chip: 5px radius, 10px mono, hairline edge. */
export function Kbd({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <kbd
      className={cn(
        'inline-flex h-5 min-w-5 items-center justify-center rounded-[5px] border border-line-strong bg-white/[0.045] px-1 font-mono text-[10px] font-medium tabular-nums leading-none text-muted shadow-highlight',
        className,
      )}
    >
      {children}
    </kbd>
  );
}
