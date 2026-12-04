import { type ReactNode, useId } from 'react';
import { cn } from './cn';

export interface ToggleProps {
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
  label?: ReactNode;
  description?: ReactNode;
  disabled?: boolean;
  size?: 'sm' | 'md';
  className?: string;
  id?: string;
}

/** 28×16 switch: off is `raised`, on is steel, the thumb is always bone. */
export function Toggle({
  checked,
  onCheckedChange,
  label,
  description,
  disabled = false,
  size = 'sm',
  className,
  id,
}: ToggleProps) {
  const generatedId = useId();
  const labelId = `${id ?? generatedId}-label`;
  const descriptionId = `${id ?? generatedId}-description`;
  const track = size === 'sm' ? 'h-4 w-7' : 'h-[18px] w-8';
  const knob = size === 'sm' ? 'size-3' : 'size-3.5';
  const travel = size === 'sm' ? 'translate-x-3' : 'translate-x-3.5';

  const button = (
    <button
      type="button"
      id={id}
      role="switch"
      aria-checked={checked}
      aria-label={label ? undefined : 'Toggle'}
      aria-labelledby={label ? labelId : undefined}
      aria-describedby={description ? descriptionId : undefined}
      disabled={disabled}
      onClick={() => onCheckedChange(!checked)}
      className={cn(
        'relative inline-flex shrink-0 items-center rounded-full border transition-colors duration-[140ms] ease-[var(--ease-out)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2 focus-visible:ring-offset-canvas disabled:cursor-not-allowed disabled:opacity-40',
        track,
        checked ? 'border-accent bg-accent' : 'border-line-strong bg-raised hover:bg-hover',
        !label && !description && className,
      )}
    >
      <span
        className={cn(
          'absolute left-[2px] rounded-full bg-bone ring-1 ring-bone-ink/30 transition-transform duration-[140ms] ease-[var(--ease-out)]',
          knob,
          checked ? travel : 'translate-x-0',
        )}
      />
    </button>
  );

  if (!label && !description) return button;

  return (
    <div className={cn('flex items-start justify-between gap-3', className)}>
      <div className="min-w-0">
        {label ? (
          <div id={labelId} className="text-[11.5px] font-medium leading-5 text-ink">
            {label}
          </div>
        ) : null}
        {description ? (
          <div id={descriptionId} className="text-[10.5px] leading-4 text-faint">
            {description}
          </div>
        ) : null}
      </div>
      {button}
    </div>
  );
}
