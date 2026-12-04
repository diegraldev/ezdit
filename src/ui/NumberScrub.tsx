import {
  type KeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  useRef,
  useState,
} from 'react';
import { cn } from './cn';
import { clamp, formatNumber, parseNumericInput, roundToStep, scrubValue } from './number';

export interface NumberScrubProps {
  value: number;
  min: number;
  max: number;
  step?: number;
  onValueChange: (value: number) => void;
  label?: string;
  suffix?: string;
  disabled?: boolean;
  className?: string;
  /** Decimals shown while not editing; inferred from step by default. */
  precision?: number;
  'aria-label'?: string;
}

const DRAG_THRESHOLD = 3;

/**
 * Compact numeric field: drag horizontally to scrub, click to type.
 * Shift scrubs ×10, Alt ×0.1; arrow keys nudge by one step.
 */
export function NumberScrub({
  value,
  min,
  max,
  step = 1,
  onValueChange,
  label,
  suffix = '',
  disabled = false,
  className,
  precision,
  'aria-label': ariaLabel,
}: NumberScrubProps) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState('');
  const gesture = useRef<{
    pointerId: number;
    startX: number;
    startValue: number;
    dragging: boolean;
  } | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const plain = (n: number): string => {
    if (precision === undefined) return formatNumber(n, step);
    return n.toFixed(precision);
  };

  const format = (n: number): string => `${plain(n)}${suffix}`;

  const commit = (raw: string) => {
    const parsed = parseNumericInput(raw, value);
    const next = clamp(roundToStep(parsed, step), min, max);
    if (next !== value) onValueChange(next);
  };

  const onPointerDown = (event: ReactPointerEvent<HTMLInputElement>) => {
    if (disabled || event.button !== 0) return;
    gesture.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startValue: value,
      dragging: false,
    };
    event.currentTarget.setPointerCapture(event.pointerId);
  };

  const onPointerMove = (event: ReactPointerEvent<HTMLInputElement>) => {
    const active = gesture.current;
    if (!active || disabled) return;
    const delta = event.clientX - active.startX;
    if (!active.dragging && Math.abs(delta) < DRAG_THRESHOLD) return;
    if (!active.dragging) {
      active.dragging = true;
      if (editing) {
        setEditing(false);
        event.currentTarget.blur();
      }
      document.body.style.cursor = 'ew-resize';
      document.body.style.userSelect = 'none';
    }
    const modifier = event.shiftKey ? 'coarse' : event.altKey ? 'fine' : null;
    onValueChange(scrubValue(active.startValue, delta, { step, min, max, modifier }));
  };

  const endGesture = (event: ReactPointerEvent<HTMLInputElement>) => {
    const active = gesture.current;
    gesture.current = null;
    document.body.style.cursor = '';
    document.body.style.userSelect = '';
    if (!active) return;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    if (!active.dragging) {
      inputRef.current?.focus();
      inputRef.current?.select();
    }
  };

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Enter') {
      commit(draft);
      setEditing(false);
      event.currentTarget.blur();
      return;
    }
    if (event.key === 'Escape') {
      setEditing(false);
      event.currentTarget.blur();
      return;
    }
    if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
      event.preventDefault();
      const direction = event.key === 'ArrowUp' ? 1 : -1;
      const scale = event.shiftKey ? 10 : event.altKey ? 0.1 : 1;
      const next = clamp(roundToStep(value + direction * step * scale, step), min, max);
      onValueChange(next);
      if (editing) setDraft(plain(next));
    }
  };

  return (
    <label className={cn('group block min-w-0', className)}>
      {label ? (
        <span className="mb-1 block truncate text-[11px] leading-4 text-muted">{label}</span>
      ) : null}
      <span className="relative block">
        <input
          ref={inputRef}
          type="text"
          inputMode="decimal"
          role="spinbutton"
          aria-label={ariaLabel ?? label ?? 'Numeric value'}
          aria-valuenow={value}
          aria-valuemin={min}
          aria-valuemax={max}
          aria-valuetext={format(value)}
          disabled={disabled}
          value={editing ? draft : plain(value)}
          onFocus={() => {
            if (disabled) return;
            setEditing(true);
            setDraft(plain(value));
            requestAnimationFrame(() => inputRef.current?.select());
          }}
          onChange={(event) => setDraft(event.target.value)}
          onBlur={() => {
            if (editing) commit(draft);
            setEditing(false);
          }}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={endGesture}
          onPointerCancel={endGesture}
          onKeyDown={onKeyDown}
          className={cn(
            'h-[30px] w-full cursor-ew-resize rounded-sm border border-line-control bg-field px-2 text-right font-mono text-[12px] tabular-nums text-ink shadow-control outline-none transition-[border-color,background-color,box-shadow] duration-[140ms] hover:border-faint focus:cursor-text focus-visible:border-accent/50 focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2 focus-visible:ring-offset-canvas',
            suffix ? 'pr-7' : '',
            disabled && 'cursor-not-allowed opacity-40',
          )}
        />
        {suffix ? (
          <span className="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 text-[11px] text-faint">
            {suffix}
          </span>
        ) : null}
      </span>
    </label>
  );
}
