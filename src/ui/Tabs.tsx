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
          ? 'h-7 gap-0.5 rounded-sm border border-line bg-sunken p-0.5'
          : 'h-[26px] gap-1 border-b border-line',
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
              'inline-flex min-w-0 items-center justify-center gap-1.5 whitespace-nowrap font-medium outline-none transition-[background-color,color,border-color] duration-[140ms] ease-[var(--ease-out)] focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-1 focus-visible:ring-offset-canvas disabled:opacity-40 [&_svg]:size-3.5 [&_svg]:shrink-0',
              variant === 'segmented'
                ? 'h-full flex-1 rounded-xs px-2 text-[11px]'
                : '-mb-px h-full border-b border-transparent px-2 text-[11px]',
              variant === 'segmented' && size === 'md' && 'text-xs',
              variant === 'underline' && size === 'md' && 'px-2.5 text-xs',
              selected
                ? variant === 'segmented'
                  ? 'bg-raised text-ink shadow-highlight'
                  : 'border-accent text-ink'
                : variant === 'segmented'
                  ? 'text-muted hover:bg-white/[0.035] hover:text-ink'
                  : 'text-muted hover:text-ink',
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
