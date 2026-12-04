import { Loader2 } from 'lucide-react';
import type { ButtonHTMLAttributes, ReactNode } from 'react';
import { cn } from './cn';

export type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'subtle' | 'danger';
export type ButtonSize = 'xs' | 'sm' | 'md' | 'lg';

const variants: Record<ButtonVariant, string> = {
  primary:
    'border border-transparent bg-bone text-bone-ink shadow-button hover:bg-bone-hover active:bg-bone-active',
  secondary: 'border border-line-strong bg-panel-raised text-ink hover:bg-raised active:bg-hover',
  ghost:
    'border border-transparent text-muted hover:bg-white/[0.05] hover:text-ink active:bg-white/[0.08]',
  subtle:
    'border border-line bg-white/[0.035] text-ink hover:border-line-strong hover:bg-white/[0.06] active:bg-white/[0.08]',
  danger:
    'border border-danger/30 bg-danger-soft text-danger-ink hover:border-danger/45 hover:bg-danger/15 active:bg-danger/20',
};

const sizes: Record<ButtonSize, string> = {
  xs: 'h-6 rounded-xs px-1.5 text-[10.5px]',
  sm: 'h-7 rounded-sm px-2 text-[11px]',
  md: 'h-8 rounded-sm px-2.5 text-xs',
  lg: 'h-9 rounded-md px-3.5 text-xs',
};

const contentGaps: Record<ButtonSize, string> = {
  xs: 'gap-1',
  sm: 'gap-1.5',
  md: 'gap-2',
  lg: 'gap-2',
};

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  loading?: boolean;
  leading?: ReactNode;
  trailing?: ReactNode;
}

/**
 * The one action ladder: bone primary, panel secondary, quiet ghost.
 * Loading keeps the label in the layout (opacity 0) so the button width never jumps.
 */
export function Button({
  className,
  variant = 'ghost',
  size = 'md',
  loading = false,
  leading,
  trailing,
  children,
  disabled,
  ...props
}: ButtonProps) {
  return (
    <button
      type="button"
      data-slot="button"
      className={cn(
        'relative inline-flex select-none items-center justify-center whitespace-nowrap font-medium leading-none transition-[background-color,border-color,color,transform] duration-[140ms] ease-[var(--ease-out)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2 focus-visible:ring-offset-canvas disabled:pointer-events-none disabled:opacity-40 motion-safe:active:scale-[0.985] motion-safe:active:duration-[90ms] [&_svg]:shrink-0',
        variants[variant],
        sizes[size],
        className,
      )}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      {...props}
    >
      <span
        className={cn(
          'inline-flex min-w-0 items-center justify-center',
          contentGaps[size],
          loading && 'opacity-0',
        )}
      >
        {leading}
        {children}
        {trailing}
      </span>
      {loading ? (
        <Loader2 className="absolute size-3.5 animate-spin" aria-hidden focusable="false" />
      ) : null}
    </button>
  );
}
