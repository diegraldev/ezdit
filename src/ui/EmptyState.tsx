import type { ReactNode } from 'react';
import { cn } from './cn';

export interface EmptyStateProps {
  icon?: ReactNode;
  title: ReactNode;
  description?: ReactNode;
  action?: ReactNode;
  secondaryAction?: ReactNode;
  className?: string;
}

/**
 * One sentence, one action. No illustration, glow or dotted border unless the
 * whole area is a drop target.
 */
export function EmptyState({
  icon,
  title,
  description,
  action,
  secondaryAction,
  className,
}: EmptyStateProps) {
  return (
    <div
      className={cn(
        'flex flex-col items-center justify-center gap-3 px-6 py-7 text-center',
        className,
      )}
    >
      {icon ? (
        <div className="grid size-9 place-items-center rounded-sm border border-line-strong bg-panel-raised text-muted [&_svg]:size-4">
          {icon}
        </div>
      ) : null}
      <div className="space-y-1">
        <p className="text-[13px] font-[560] leading-5 text-ink">{title}</p>
        {description ? (
          <p className="mx-auto max-w-[42ch] text-[11.5px] leading-5 text-muted">{description}</p>
        ) : null}
      </div>
      {action || secondaryAction ? (
        <div className="mt-1 flex flex-wrap items-center justify-center gap-2">
          {action}
          {secondaryAction}
        </div>
      ) : null}
    </div>
  );
}
