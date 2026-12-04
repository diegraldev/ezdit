import { Check } from 'lucide-react';
import { useEffect, useState } from 'react';
import { cn } from './cn';
import { contrastingInk, normalizeHex } from './color';
import { Input } from './Input';
import { Popover } from './Popover';

/** Graphite & Bone swatches: surfaces, ink, steel and the semantic states. */
export const PRESET_COLORS = [
  '#080807',
  '#10100f',
  '#151513',
  '#1b1b18',
  '#22221f',
  '#262521',
  '#6b6459',
  '#827c72',
  '#ada79d',
  '#e9e4d8',
  '#f2efe9',
  '#ffffff',
  '#a9bcc9',
  '#8fa6a8',
  '#8fae96',
  '#c9a25f',
] as const;

export interface ColorPickerProps {
  value: string;
  onValueChange: (value: string) => void;
  label: string;
  presets?: readonly string[];
  className?: string;
  disabled?: boolean;
}

/** Swatch trigger + popover with native picker, hex entry and presets. */
export function ColorPicker({
  value,
  onValueChange,
  label,
  presets = PRESET_COLORS,
  className,
  disabled = false,
}: ColorPickerProps) {
  const [hex, setHex] = useState(value);

  useEffect(() => {
    setHex(value);
  }, [value]);

  return (
    <Popover
      label={label}
      placement="bottom-start"
      className="w-[232px]"
      trigger={(props) => (
        <button
          {...props}
          type="button"
          disabled={disabled}
          aria-label={`${label}: ${value}`}
          className={cn(
            'flex h-[30px] w-full min-w-0 items-center gap-2 rounded-sm border border-line-control bg-field px-1.5 text-left outline-none transition-[border-color,box-shadow] duration-[140ms] hover:border-faint focus-visible:border-accent/50 focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2 focus-visible:ring-offset-canvas disabled:pointer-events-none disabled:opacity-40',
            className,
          )}
        >
          <span
            aria-hidden
            className="size-4 shrink-0 rounded-xs border border-line-strong"
            style={{ backgroundColor: value }}
          />
          <span className="truncate font-mono text-[11px] uppercase tabular-nums text-muted">
            {value.replace('#', '')}
          </span>
        </button>
      )}
    >
      <div className="space-y-3">
        <div className="flex items-center gap-2">
          <input
            type="color"
            aria-label={`${label} colour`}
            value={normalizeHex(value) ?? '#000000'}
            onChange={(event) => onValueChange(event.target.value)}
            className="size-9 shrink-0"
          />
          <div className="min-w-0 flex-1">
            <span className="mb-1 block text-[10px] font-semibold uppercase leading-3 tracking-[0.08em] text-faint">
              Hex
            </span>
            <Input
              value={hex}
              spellCheck={false}
              invalid={!normalizeHex(hex)}
              onChange={(event) => {
                const next = event.target.value;
                setHex(next);
                const normalized = normalizeHex(next);
                if (normalized) onValueChange(normalized);
              }}
              onBlur={() => {
                const normalized = normalizeHex(hex);
                if (normalized) setHex(normalized);
                else setHex(value);
              }}
              className="font-mono uppercase"
            />
          </div>
        </div>
        <div>
          <span className="mb-1.5 block text-[10px] font-semibold uppercase leading-3 tracking-[0.08em] text-faint">
            Presets
          </span>
          <div className="grid grid-cols-8 gap-1">
            {presets.map((preset) => {
              const selected = preset.toLowerCase() === value.toLowerCase();
              return (
                <button
                  key={preset}
                  type="button"
                  aria-label={preset}
                  aria-pressed={selected}
                  onClick={() => onValueChange(preset)}
                  className={cn(
                    'grid aspect-square place-items-center rounded-xs border outline-none transition-[border-color,box-shadow] duration-[90ms] focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-1 focus-visible:ring-offset-panel-raised',
                    selected
                      ? 'border-accent ring-2 ring-accent ring-offset-1 ring-offset-panel-raised'
                      : 'border-line-strong hover:border-ink/60',
                  )}
                  style={{ backgroundColor: preset }}
                >
                  {selected ? (
                    <Check
                      className="size-2.5"
                      strokeWidth={2.5}
                      style={{ color: contrastingInk(preset) }}
                    />
                  ) : null}
                </button>
              );
            })}
          </div>
        </div>
      </div>
    </Popover>
  );
}
