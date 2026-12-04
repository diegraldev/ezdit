import type { InputHTMLAttributes, ReactNode, Ref } from 'react';
import { cn } from './cn';

export interface InputProps extends InputHTMLAttributes<HTMLInputElement> {
  leading?: ReactNode;
  suffix?: ReactNode;
  invalid?: boolean;
  /** Inline validation message; also sets aria-invalid. */
  error?: ReactNode;
  inputSize?: 'sm' | 'md';
  wrapperClassName?: string;
  ref?: Ref<HTMLInputElement>;
}

const heights = {
  sm: 'h-7',
  md: 'h-[30px]',
} as const;

/**
 * Text/number input with a visible control boundary (`line-control`) and a 30px
 * default height. Labels belong in `Field`; placeholders are never the label.
 */
export function Input({
  leading,
  suffix,
  invalid = false,
  error,
  inputSize = 'md',
  wrapperClassName,
  className,
  ref,
  ...props
}: InputProps) {
  const isInvalid = invalid || Boolean(error);

  return (
    <div className={cn('min-w-0', wrapperClassName)}>
      <div className="relative">
        {leading ? (
          <span className="pointer-events-none absolute left-2 top-1/2 grid -translate-y-1/2 place-items-center text-faint [&_svg]:size-3.5">
            {leading}
          </span>
        ) : null}
        <input
          ref={ref}
          aria-invalid={isInvalid || undefined}
          className={cn(
            'w-full min-w-0 rounded-sm border bg-field text-xs text-ink shadow-control outline-none transition-[border-color,background-color,box-shadow] duration-[140ms] placeholder:text-faint disabled:cursor-not-allowed disabled:opacity-40',
            heights[inputSize],
            leading ? 'pl-8' : 'pl-2',
            suffix ? 'pr-8' : 'pr-2',
            isInvalid
              ? 'border-danger/70 hover:border-danger focus-visible:border-danger focus-visible:ring-2 focus-visible:ring-danger focus-visible:ring-offset-2 focus-visible:ring-offset-canvas'
              : 'border-line-control hover:border-faint focus-visible:border-accent/50 focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2 focus-visible:ring-offset-canvas',
            className,
          )}
          {...props}
        />
        {suffix ? (
          <span className="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 text-[11px] text-faint">
            {suffix}
          </span>
        ) : null}
      </div>
      {error ? (
        <p role="alert" className="mt-1 text-[11px] leading-4 text-danger-ink">
          {error}
        </p>
      ) : null}
    </div>
  );
}
