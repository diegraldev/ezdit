import { type KeyboardEvent, type ReactNode, useRef } from 'react';
import { cn } from './cn';

export interface TabItem {
  value: string;
  label: ReactNode;
  icon?: ReactNode;
  badge?: ReactNode;
  disabled?: boolean;
}

export interface TabsProps {
  items: TabItem[];
  value: string;
  onValueChange: (value: string) => void;
  variant?: 'segmented' | 'underline';
  className?: string;
  'aria-label': string;
  size?: 'sm' | 'md';
}

/** Keyboard-navigable tab list (Arrow keys move and activate). */
export function Tabs({
  items,
  value,
  onValueChange,
  variant = 'segmented',
  className,
  'aria-label': ariaLabel,
  size = 'sm',
}: TabsProps) {
  const refs = useRef(new Map<string, HTMLButtonElement>());

  const focusAt = (index: number) => {
    const item = items[index];
    if (!item) return;
    onValueChange(item.value);
    refs.current.get(item.value)?.focus();
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const current = items.findIndex((item) => item.value === value);
    if (event.key === 'ArrowRight' || event.key === 'ArrowDown') {
      event.preventDefault();
      focusAt((current + 1) % items.length);
    } else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') {
      event.preventDefault();
      focusAt((current - 1 + items.length) % items.length);
    } else if (event.key === 'Home') {
      event.preventDefault();
      focusAt(0);
    } else if (event.key === 'End') {
      event.preventDefault();
      focusAt(items.length - 1);
    }
  };

  return (
    <div
      role="tablist"
      aria-label={ariaLabel}
      onKeyDown={onKeyDown}
      className={cn(
        'flex min-w-0 items-center',
        variant === 'segmented'
          ? 'gap-0.5 rounded-lg border border-line bg-black/25 p-0.5'
          : 'gap-1 border-b border-line',
        className,
      )}
    >
      {items.map((item) => {
        const selected = item.value === value;
        return (
          <button
            key={item.value}
            ref={(node) => {
              if (node) refs.current.set(item.value, node);
              else refs.current.delete(item.value);
            }}
            type="button"
            role="tab"
            aria-selected={selected}
            tabIndex={selected ? 0 : -1}
            disabled={item.disabled}
            onClick={() => onValueChange(item.value)}
            className={cn(
              'inline-flex min-w-0 items-center justify-center gap-1.5 whitespace-nowrap font-medium transition-[background-color,color,box-shadow] duration-150 disabled:opacity-40',
              variant === 'segmented'
                ? size === 'sm'
                  ? 'h-6 flex-1 rounded-md px-2 text-[10.5px]'
                  : 'h-7 flex-1 rounded-md px-2.5 text-[11px]'
                : size === 'sm'
                  ? '-mb-px border-b-2 px-2 pb-2 pt-1 text-[11px]'
                  : '-mb-px border-b-2 px-3 pb-2.5 pt-1 text-xs',
              selected
                ? variant === 'segmented'
                  ? 'bg-raised text-ink shadow-[0_1px_0_rgba(255,255,255,0.05)_inset]'
                  : 'border-accent text-ink'
                : variant === 'segmented'
                  ? 'text-muted hover:text-ink'
                  : 'border-transparent text-muted hover:text-ink',
            )}
          >
            {item.icon}
            <span className="truncate">{item.label}</span>
            {item.badge}
          </button>
        );
      })}
    </div>
  );
}
