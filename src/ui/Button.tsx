import { Loader2 } from 'lucide-react';
import type { ButtonHTMLAttributes, ReactNode } from 'react';
import { cn } from './cn';

export type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'subtle' | 'danger';
export type ButtonSize = 'xs' | 'sm' | 'md';

const variants: Record<ButtonVariant, string> = {
  primary:
    'bg-accent text-accent-ink shadow-[0_1px_0_rgba(255,255,255,0.22)_inset,0_8px_20px_-12px_rgba(52,211,153,0.65)] hover:bg-accent-bright active:bg-accent-dim',
  secondary:
    'border border-line-strong bg-raised text-ink hover:bg-hover hover:border-line-strong active:bg-panel-raised',
  ghost: 'text-muted hover:bg-white/[0.055] hover:text-ink active:bg-white/[0.08]',
  subtle:
    'border border-line bg-white/[0.035] text-ink hover:bg-white/[0.065] hover:border-line-strong active:bg-white/[0.09]',
  danger:
    'border border-danger/25 bg-danger-soft text-danger hover:border-danger/40 hover:bg-danger/15 active:bg-danger/20',
};

const sizes: Record<ButtonSize, string> = {
  xs: 'h-6 gap-1 rounded-md px-1.5 text-[10.5px]',
  sm: 'h-7 gap-1.5 rounded-md px-2 text-[11px]',
  md: 'h-9 gap-2 rounded-lg px-3 text-xs',
};

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  loading?: boolean;
  leading?: ReactNode;
  trailing?: ReactNode;
}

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
      className={cn(
        'inline-flex select-none items-center justify-center whitespace-nowrap font-medium transition-[background-color,border-color,color,transform,box-shadow] duration-150 disabled:pointer-events-none disabled:opacity-40 motion-safe:active:scale-[0.985]',
        variants[variant],
        sizes[size],
        className,
      )}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      {...props}
    >
      {loading ? <Loader2 className="size-3.5 animate-spin" aria-hidden /> : leading}
      {children}
      {trailing}
    </button>
  );
}
