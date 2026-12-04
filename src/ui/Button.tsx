import type { ButtonHTMLAttributes } from 'react';
import { cn } from './cn';

type Variant = 'primary' | 'ghost' | 'subtle' | 'danger';
type Size = 'sm' | 'md';

const variants: Record<Variant, string> = {
  primary:
    'bg-emerald-400 text-emerald-950 hover:bg-emerald-300 active:bg-emerald-500 shadow-[0_1px_0_rgba(255,255,255,0.25)_inset]',
  ghost: 'text-zinc-400 hover:bg-white/5 hover:text-zinc-100',
  subtle: 'bg-white/5 text-zinc-200 hover:bg-white/10 border border-white/5',
  danger: 'bg-red-500/15 text-red-300 hover:bg-red-500/25 border border-red-500/20',
};

const sizes: Record<Size, string> = {
  sm: 'h-7 gap-1.5 rounded-md px-2 text-[11px]',
  md: 'h-9 gap-2 rounded-lg px-3 text-xs',
};

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: Variant;
  size?: Size;
}

export function Button({ className, variant = 'ghost', size = 'md', ...props }: ButtonProps) {
  return (
    <button
      type="button"
      className={cn(
        'inline-flex select-none items-center justify-center font-medium transition-colors duration-100 disabled:pointer-events-none disabled:opacity-40 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-400',
        variants[variant],
        sizes[size],
        className,
      )}
      {...props}
    />
  );
}
