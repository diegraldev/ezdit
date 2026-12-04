import type { ReactNode } from 'react';
import { cn } from './cn';

export interface FieldProps {
  label?: ReactNode;
  hint?: ReactNode;
  htmlFor?: string;
  children: ReactNode;
  className?: string;
  /** Align the label and control on one row instead of stacking. */
  inline?: boolean;
}

/** Label + control + hint, the basic unit of every inspector section. */
export function Field({ label, hint, htmlFor, children, className, inline = false }: FieldProps) {
  return (
    <div
      className={cn(inline ? 'flex items-center justify-between gap-3' : 'space-y-1', className)}
    >
      {label ? (
        <label
          htmlFor={htmlFor}
          className={cn('block text-[11px] text-muted', inline && 'shrink-0', !inline && 'mb-1')}
        >
          {label}
        </label>
      ) : null}
      <div className={cn(inline && 'min-w-0 flex-1')}>{children}</div>
      {hint ? <p className="text-[10px] leading-relaxed text-faint">{hint}</p> : null}
    </div>
  );
}

export function Kbd({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <kbd
      className={cn(
        'inline-flex h-5 min-w-5 items-center justify-center rounded-[5px] border border-line-strong bg-white/[0.045] px-1 font-sans text-[10px] font-medium text-muted shadow-[0_1px_0_rgba(255,255,255,0.05)_inset]',
        className,
      )}
    >
      {children}
    </kbd>
  );
}
