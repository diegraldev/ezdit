import { ChevronDown } from 'lucide-react';
import { cn } from './cn';

export interface SelectOption {
  value: string;
  label: string;
  disabled?: boolean;
}

export interface SelectProps {
  value: string;
  onValueChange: (value: string) => void;
  options: SelectOption[];
  label?: string;
  'aria-label'?: string;
  disabled?: boolean;
  className?: string;
  id?: string;
}

/** Native select with design-system chrome: reliable keyboard and mobile behaviour. */
export function Select({
  value,
  onValueChange,
  options,
  label,
  'aria-label': ariaLabel,
  disabled = false,
  className,
  id,
}: SelectProps) {
  return (
    <div className={cn('relative min-w-0', className)}>
      <select
        id={id}
        value={value}
        disabled={disabled}
        aria-label={ariaLabel ?? label}
        onChange={(event) => onValueChange(event.target.value)}
        className={cn(
          'h-7 w-full cursor-pointer appearance-none truncate rounded-md border border-line bg-black/25 pl-2 pr-6 text-[11px] text-ink outline-none transition-colors',
          'hover:border-line-strong hover:bg-black/35 focus:border-accent/50 focus:ring-2 focus:ring-accent/15',
          disabled && 'cursor-not-allowed opacity-40',
        )}
      >
        {options.map((option) => (
          <option key={option.value} value={option.value} disabled={option.disabled}>
            {option.label}
          </option>
        ))}
      </select>
      <ChevronDown
        aria-hidden
        className="pointer-events-none absolute right-1.5 top-1/2 size-3 -translate-y-1/2 text-faint"
      />
    </div>
  );
}
