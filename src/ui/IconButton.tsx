import type { ButtonHTMLAttributes, ReactNode } from 'react';
import { cn } from './cn';
import { Tooltip } from './Tooltip';

export type IconButtonVariant = 'ghost' | 'subtle' | 'solid' | 'danger';
export type IconButtonSize = 'xs' | 'sm' | 'md';

const variants: Record<IconButtonVariant, string> = {
  ghost:
    'border border-transparent text-muted hover:bg-white/[0.05] hover:text-ink active:bg-white/[0.08]',
  subtle: 'border border-line-strong bg-panel-raised text-ink hover:bg-raised active:bg-hover',
  solid:
    'border border-transparent bg-bone text-bone-ink shadow-button hover:bg-bone-hover active:bg-bone-active',
  danger:
    'border border-danger/30 bg-danger-soft text-danger-ink hover:border-danger/45 hover:bg-danger/15 active:bg-danger/20',
};

const sizes: Record<IconButtonSize, string> = {
  xs: 'size-7 rounded-xs [&_svg]:size-3.5',
  sm: 'size-7 rounded-sm [&_svg]:size-4',
  md: 'size-8 rounded-sm [&_svg]:size-4',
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

/** 28px target by default, 32px for primary transport. Tooltip after 420ms. */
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
      data-slot="icon-button"
      aria-label={label}
      className={cn(
        'inline-flex shrink-0 select-none items-center justify-center transition-[background-color,color,border-color,transform] duration-[140ms] ease-[var(--ease-out)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2 focus-visible:ring-offset-canvas disabled:pointer-events-none disabled:opacity-40 motion-safe:active:scale-[0.96] motion-safe:active:duration-[90ms] [&_svg]:shrink-0',
        variants[variant],
        sizes[size],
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
