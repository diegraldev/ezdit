import { Check, ChevronDown } from 'lucide-react';
import {
  type KeyboardEvent,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import { createPortal } from 'react-dom';
import { cn } from './cn';
import { overlayRoot } from './portal';

const ITEM_HEIGHT = 28;
const MENU_GAP = 4;
const MAX_MENU_HEIGHT = 280;
const VIEWPORT_MARGIN = 8;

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

interface MenuPosition {
  top: number;
  left: number;
  width: number;
  maxHeight: number;
}

function firstEnabled(options: SelectOption[]): number {
  return options.findIndex((option) => !option.disabled);
}

function lastEnabled(options: SelectOption[]): number {
  for (let index = options.length - 1; index >= 0; index -= 1) {
    if (!options[index]?.disabled) return index;
  }
  return -1;
}

function stepEnabled(options: SelectOption[], from: number, direction: 1 | -1): number {
  for (let step = 1; step <= options.length; step += 1) {
    const index = (from + direction * step + options.length * 2) % options.length;
    if (!options[index]?.disabled) return index;
  }
  return from;
}

/**
 * Select-only combobox with a custom listbox: 30px trigger, 28px rows, full
 * keyboard support and a 280px scrolling ceiling. The menu portals into the
 * nearest native dialog so it still paints above a modal scrim.
 */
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
  const generatedId = useId();
  const triggerId = id ?? generatedId;
  const listboxId = `${triggerId}-listbox`;
  const [open, setOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);
  const [position, setPosition] = useState<MenuPosition | null>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  const selected = options.find((option) => option.value === value);

  const close = useCallback((restoreFocus = false) => {
    setOpen(false);
    setPosition(null);
    if (restoreFocus) triggerRef.current?.focus();
  }, []);

  const openMenu = useCallback(() => {
    if (disabled || options.length === 0) return;
    const selectedIndex = options.findIndex((option) => option.value === value);
    setActiveIndex(
      selectedIndex >= 0 && !options[selectedIndex]?.disabled
        ? selectedIndex
        : firstEnabled(options),
    );
    setOpen(true);
  }, [disabled, options, value]);

  const reposition = useCallback(() => {
    const trigger = triggerRef.current;
    const menu = menuRef.current;
    if (!trigger || !menu) return;
    const rect = trigger.getBoundingClientRect();
    const height = Math.min(menu.offsetHeight, MAX_MENU_HEIGHT);
    const spaceBelow = window.innerHeight - rect.bottom - VIEWPORT_MARGIN;
    const spaceAbove = rect.top - VIEWPORT_MARGIN;
    const above = spaceBelow < height + MENU_GAP && spaceAbove > spaceBelow;
    const width = Math.max(rect.width, 160);
    setPosition({
      top: above ? rect.top - MENU_GAP - height : rect.bottom + MENU_GAP,
      left: Math.min(
        Math.max(VIEWPORT_MARGIN, rect.left),
        window.innerWidth - width - VIEWPORT_MARGIN,
      ),
      width,
      maxHeight: Math.max(
        120,
        Math.min(MAX_MENU_HEIGHT, above ? spaceAbove - MENU_GAP : spaceBelow - MENU_GAP),
      ),
    });
  }, []);

  useLayoutEffect(() => {
    if (!open) return;
    reposition();
  }, [open, reposition]);

  useEffect(() => {
    if (!open) return;
    const onViewport = () => reposition();
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node | null;
      if (!target) return;
      if (!menuRef.current?.contains(target) && !triggerRef.current?.contains(target)) {
        close();
      }
    };
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        close(true);
      }
    };
    document.addEventListener('pointerdown', onPointerDown, true);
    document.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('resize', onViewport);
    window.addEventListener('scroll', onViewport, true);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown, true);
      document.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener('resize', onViewport);
      window.removeEventListener('scroll', onViewport, true);
    };
  }, [close, open, reposition]);

  useEffect(() => {
    if (!open) return;
    const option = document.getElementById(`${triggerId}-option-${activeIndex}`);
    option?.scrollIntoView({ block: 'nearest' });
  }, [activeIndex, open, triggerId]);

  const choose = (index: number) => {
    const option = options[index];
    if (!option || option.disabled) return;
    onValueChange(option.value);
    close(true);
  };

  const onTriggerKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    if (disabled) return;
    if (!open) {
      if (
        event.key === 'ArrowDown' ||
        event.key === 'ArrowUp' ||
        event.key === 'Enter' ||
        event.key === ' ' ||
        event.key === 'Home' ||
        event.key === 'End'
      ) {
        event.preventDefault();
        openMenu();
      }
      return;
    }

    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      setActiveIndex((current) =>
        stepEnabled(options, current, event.key === 'ArrowDown' ? 1 : -1),
      );
      return;
    }
    if (event.key === 'Home' || event.key === 'End') {
      event.preventDefault();
      setActiveIndex(event.key === 'Home' ? firstEnabled(options) : lastEnabled(options));
      return;
    }
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      choose(activeIndex);
      return;
    }
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      close(true);
      return;
    }
    if (event.key === 'Tab') {
      close();
      return;
    }
    if (event.key.length === 1 && !event.metaKey && !event.ctrlKey && !event.altKey) {
      const query = event.key.toLowerCase();
      for (let step = 1; step <= options.length; step += 1) {
        const index = (activeIndex + step) % options.length;
        const option = options[index];
        if (!option?.disabled && option?.label.toLowerCase().startsWith(query)) {
          event.preventDefault();
          setActiveIndex(index);
          return;
        }
      }
    }
  };

  const menu = open ? (
    <div
      ref={menuRef}
      id={listboxId}
      role="listbox"
      aria-label={ariaLabel ?? label ?? 'Options'}
      tabIndex={-1}
      className="fixed z-[75] animate-pop-in overflow-y-auto rounded-md border border-line-strong bg-panel-raised p-1 text-ink shadow-popover outline-none"
      style={{
        top: position?.top ?? 0,
        left: position?.left ?? 0,
        width: position?.width ?? 160,
        maxHeight: position?.maxHeight ?? MAX_MENU_HEIGHT,
        visibility: position ? undefined : 'hidden',
      }}
    >
      {options.map((option, index) => {
        const isSelected = option.value === value;
        const isActive = index === activeIndex;
        return (
          <button
            key={option.value}
            id={`${triggerId}-option-${index}`}
            type="button"
            role="option"
            aria-selected={isSelected}
            aria-disabled={option.disabled || undefined}
            disabled={option.disabled}
            tabIndex={-1}
            onPointerDown={(event) => event.preventDefault()}
            onPointerEnter={() => {
              if (!option.disabled) setActiveIndex(index);
            }}
            onClick={() => choose(index)}
            className={cn(
              'flex h-7 w-full items-center gap-2 rounded-xs px-2 text-left text-xs font-medium transition-colors duration-[90ms] disabled:cursor-not-allowed disabled:opacity-40',
              isActive && 'bg-raised',
              isSelected ? 'text-ink' : 'text-muted',
              !isActive && 'hover:bg-raised hover:text-ink',
            )}
            style={{ minHeight: ITEM_HEIGHT }}
          >
            <span className="min-w-0 flex-1 truncate">{option.label}</span>
            {isSelected ? <Check className="size-3 shrink-0 text-accent" aria-hidden /> : null}
          </button>
        );
      })}
    </div>
  ) : null;

  const root =
    typeof document === 'undefined'
      ? null
      : overlayRoot(triggerRef.current?.closest('dialog') ?? null);

  return (
    <div className={cn('relative min-w-0', className)}>
      <button
        ref={triggerRef}
        id={triggerId}
        type="button"
        role="combobox"
        aria-expanded={open}
        aria-haspopup="listbox"
        aria-controls={open ? listboxId : undefined}
        aria-activedescendant={open ? `${triggerId}-option-${activeIndex}` : undefined}
        aria-label={ariaLabel ?? label}
        disabled={disabled}
        onClick={() => (open ? close(true) : openMenu())}
        onKeyDown={onTriggerKeyDown}
        className={cn(
          'flex h-[30px] w-full min-w-0 cursor-pointer items-center gap-2 rounded-sm border border-line-control bg-field px-2 text-left text-xs font-medium text-ink shadow-control outline-none transition-[border-color,box-shadow] duration-[140ms] hover:border-faint focus-visible:border-accent/50 focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2 focus-visible:ring-offset-canvas disabled:cursor-not-allowed disabled:opacity-40',
          open && 'border-accent/50',
        )}
      >
        <span className={cn('min-w-0 flex-1 truncate', !selected && 'text-faint')}>
          {selected?.label ?? 'Select an option'}
        </span>
        <ChevronDown
          aria-hidden
          className={cn(
            'size-3 shrink-0 text-faint transition-transform duration-[140ms] ease-[var(--ease-out)]',
            open && 'rotate-180',
          )}
        />
      </button>
      {root && menu ? createPortal(menu, root) : null}
    </div>
  );
}
