import type { ButtonHTMLAttributes, ReactNode } from 'react';
import { cn } from './cn';
import { Tooltip } from './Tooltip';

export type IconButtonVariant = 'ghost' | 'subtle' | 'solid' | 'danger';
export type IconButtonSize = 'xs' | 'sm' | 'md';

const variants: Record<IconButtonVariant, string> = {
  ghost: 'text-muted hover:bg-white/[0.06] hover:text-ink active:bg-white/[0.1]',
  subtle:
    'border border-line bg-white/[0.035] text-ink hover:border-line-strong hover:bg-white/[0.07]',
  solid: 'bg-accent text-accent-ink hover:bg-accent-bright',
  danger: 'border border-danger/25 bg-danger-soft text-danger hover:bg-danger/15',
};

const sizes: Record<IconButtonSize, string> = {
  xs: 'size-6 rounded-md',
  sm: 'size-7 rounded-md',
  md: 'size-9 rounded-lg',
};

const iconSizes: Record<IconButtonSize, string> = {
  xs: 'size-3',
  sm: 'size-3.5',
  md: 'size-4',
};

export interface IconButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  /** Required: the button is icon-only, so it needs a spoken name. */
  label: string;
  tooltip?: string | false;
  tooltipSide?: 'top' | 'bottom' | 'left' | 'right';
  variant?: IconButtonVariant;
  size?: IconButtonSize;
  children: ReactNode;
}

export function IconButton({
  label,
  tooltip,
  tooltipSide = 'bottom',
  variant = 'ghost',
  size = 'sm',
  className,
  children,
  ...props
}: IconButtonProps) {
  const button = (
    <button
      type="button"
      aria-label={label}
      className={cn(
        'inline-flex shrink-0 select-none items-center justify-center transition-[background-color,color,border-color,transform] duration-150 disabled:pointer-events-none disabled:opacity-40 motion-safe:active:scale-95 [&_svg]:shrink-0',
        variants[variant],
        sizes[size],
        iconSizes[size],
        className,
      )}
      {...props}
    >
      {children}
    </button>
  );

  if (tooltip === false) return button;
  return (
    <Tooltip label={tooltip ?? label} side={tooltipSide}>
      {button}
    </Tooltip>
  );
}
