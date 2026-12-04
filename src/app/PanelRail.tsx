import { ChevronLeft, ChevronRight, ChevronUp, type LucideIcon } from 'lucide-react';
import { cn } from '@/ui/cn';

interface PanelRailProps {
  side: 'left' | 'right' | 'bottom';
  label: string;
  icon: LucideIcon;
  onExpand: () => void;
}

/**
 * Slim collapsed rail: a single full-height target that restores the panel.
 * The label rotates on vertical rails so the rail stays 40px wide.
 */
export function PanelRail({ side, label, icon: Icon, onExpand }: PanelRailProps) {
  const vertical = side !== 'bottom';
  const Chevron = side === 'left' ? ChevronRight : side === 'right' ? ChevronLeft : ChevronUp;
  const action = `Expand ${label.toLowerCase()} panel`;

  return (
    <button
      type="button"
      onClick={onExpand}
      aria-label={action}
      aria-expanded={false}
      title={action}
      className={cn(
        'group flex h-full w-full items-center bg-panel text-faint outline-none transition-colors hover:bg-white/[0.03] hover:text-ink focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-inset',
        vertical ? 'flex-col gap-2 py-2' : 'gap-2 px-3',
      )}
    >
      <Icon className="size-4 shrink-0" aria-hidden />
      <span
        className={cn(
          'select-none font-medium',
          vertical
            ? 'text-[10px] uppercase tracking-[0.14em] [writing-mode:vertical-rl] rotate-180'
            : 'text-[11px]',
        )}
      >
        {label}
      </span>
      <Chevron
        className={cn(
          'size-3 shrink-0 text-ghost transition-colors group-hover:text-muted',
          vertical ? 'mt-auto' : 'ml-auto',
        )}
        aria-hidden
      />
    </button>
  );
}
