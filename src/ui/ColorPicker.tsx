import { Check } from 'lucide-react';
import { useEffect, useState } from 'react';
import { cn } from './cn';
import { normalizeHex } from './color';
import { Popover } from './Popover';

export const PRESET_COLORS = [
  '#05070a',
  '#0e131b',
  '#1f2937',
  '#374151',
  '#64748b',
  '#e2e8f0',
  '#ffffff',
  '#34d399',
  '#10b981',
  '#2dd4bf',
  '#38bdf8',
  '#6366f1',
  '#a855f7',
  '#ec4899',
  '#f97316',
  '#fbbf24',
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
      className="w-[218px]"
      trigger={(props) => (
        <button
          {...props}
          type="button"
          disabled={disabled}
          aria-label={`${label}: ${value}`}
          className={cn(
            'flex h-7 w-full min-w-0 items-center gap-2 rounded-md border border-line bg-black/25 px-1.5 text-left transition-colors hover:border-line-strong hover:bg-black/35 disabled:pointer-events-none disabled:opacity-40',
            className,
          )}
        >
          <span
            className="size-4 shrink-0 rounded-[5px] border border-white/15 shadow-[0_0_0_1px_rgba(0,0,0,0.4)_inset]"
            style={{ backgroundColor: value }}
          />
          <span className="truncate font-mono text-[10.5px] uppercase tabular-nums text-muted">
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
            className="size-9 shrink-0 rounded-lg"
          />
          <div className="min-w-0 flex-1">
            <span className="mb-1 block text-[9.5px] font-medium uppercase tracking-wider text-faint">
              Hex
            </span>
            <input
              value={hex}
              spellCheck={false}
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
              className={cn(
                'h-7 w-full rounded-md border bg-black/25 px-2 font-mono text-[11px] uppercase text-ink outline-none transition-colors focus:ring-2 focus:ring-accent/15',
                normalizeHex(hex) ? 'border-line focus:border-accent/50' : 'border-danger/60',
              )}
            />
          </div>
        </div>
        <div>
          <span className="mb-1.5 block text-[9.5px] font-medium uppercase tracking-wider text-faint">
            Presets
          </span>
          <div className="grid grid-cols-8 gap-1">
            {presets.map((preset) => (
              <button
                key={preset}
                type="button"
                aria-label={preset}
                onClick={() => onValueChange(preset)}
                className={cn(
                  'grid aspect-square place-items-center rounded-md border transition-transform hover:scale-110',
                  preset.toLowerCase() === value.toLowerCase()
                    ? 'border-white/60'
                    : 'border-white/10',
                )}
                style={{ backgroundColor: preset }}
              >
                {preset.toLowerCase() === value.toLowerCase() ? (
                  <Check className="size-2.5 text-white drop-shadow-[0_1px_1px_rgba(0,0,0,0.9)]" />
                ) : null}
              </button>
            ))}
          </div>
        </div>
      </div>
    </Popover>
  );
}
