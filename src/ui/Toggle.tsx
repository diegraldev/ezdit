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

/** Accessible switch with an optional visible label row. */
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
  const track = size === 'sm' ? 'h-[18px] w-[30px]' : 'h-5 w-9';
  const knob = size === 'sm' ? 'size-3' : 'size-3.5';
  const travel = size === 'sm' ? 'translate-x-3' : 'translate-x-4';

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
        'relative inline-flex shrink-0 items-center rounded-full border transition-colors duration-200 disabled:cursor-not-allowed disabled:opacity-40',
        track,
        checked
          ? 'border-accent/40 bg-accent/90'
          : 'border-line-strong bg-white/[0.07] hover:bg-white/[0.1]',
        className,
      )}
    >
      <span
        className={cn(
          'absolute left-[2px] rounded-full shadow-sm transition-transform duration-200 ease-[var(--ease-spring)]',
          knob,
          checked ? `${travel} bg-accent-ink` : 'translate-x-0 bg-zinc-300',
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
          <div id={descriptionId} className="text-[10.5px] leading-relaxed text-faint">
            {description}
          </div>
        ) : null}
      </div>
      {button}
    </div>
  );
}
