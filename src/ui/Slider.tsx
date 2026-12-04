import type { CSSProperties } from 'react';
import { cn } from './cn';
import { formatNumber, percentOf } from './number';

export interface SliderProps {
  label?: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  onValueChange: (value: number) => void;
  format?: (value: number) => string;
  suffix?: string;
  disabled?: boolean;
  className?: string;
  id?: string;
  'aria-label'?: string;
  /** Hide the numeric readout (label still shows). */
  hideValue?: boolean;
}

/** 2px steel track, 10px bone thumb, live value in tabular mono. */
export function Slider({
  label,
  value,
  min,
  max,
  step = 1,
  onValueChange,
  format,
  suffix,
  disabled = false,
  className,
  id,
  'aria-label': ariaLabel,
  hideValue = false,
}: SliderProps) {
  const safeValue = Math.min(Math.max(value, min), max);
  const fill = percentOf(safeValue, min, max);
  const style = { '--range-fill': `${fill}%` } as CSSProperties;
  const display = format ? format(safeValue) : formatNumber(safeValue, step, suffix);

  return (
    <div className={cn('select-none', className)}>
      {label || !hideValue ? (
        <div className="mb-1.5 flex items-center justify-between gap-2">
          {label ? (
            <label htmlFor={id} className="text-[11px] leading-4 text-muted">
              {label}
            </label>
          ) : (
            <span />
          )}
          {hideValue ? null : (
            <span className="font-mono text-[10.5px] tabular-nums leading-4 text-faint">
              {display}
            </span>
          )}
        </div>
      ) : null}
      <input
        id={id}
        type="range"
        min={min}
        max={max}
        step={step}
        value={safeValue}
        disabled={disabled}
        aria-label={ariaLabel ?? label}
        aria-valuetext={display}
        onChange={(event) => onValueChange(Number(event.target.value))}
        style={style}
        className="block w-full disabled:cursor-not-allowed"
      />
    </div>
  );
}
