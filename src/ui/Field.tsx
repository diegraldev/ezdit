import type { ReactNode } from 'react';
import { cn } from './cn';

export interface FieldProps {
  label?: ReactNode;
  hint?: ReactNode;
  error?: ReactNode;
  htmlFor?: string;
  children: ReactNode;
  className?: string;
  /** Align the label and control on one row instead of stacking. */
  inline?: boolean;
}

/** Label + control + hint/error, the basic unit of every inspector section. */
export function Field({
  label,
  hint,
  error,
  htmlFor,
  children,
  className,
  inline = false,
}: FieldProps) {
  return (
    <div
      className={cn(inline ? 'flex items-center justify-between gap-3' : 'space-y-1.5', className)}
    >
      {label ? (
        <label
          htmlFor={htmlFor}
          className={cn(
            'block text-xs font-medium leading-4 text-muted',
            inline ? 'shrink-0' : 'mb-1',
          )}
        >
          {label}
        </label>
      ) : null}
      <div className={cn(inline && 'min-w-0 flex-1')}>{children}</div>
      {error ? (
        <p role="alert" className="text-[11px] leading-4 text-danger-ink">
          {error}
        </p>
      ) : hint ? (
        <p className="text-[10.5px] leading-4 text-faint">{hint}</p>
      ) : null}
    </div>
  );
}

export { Kbd } from './Kbd';
