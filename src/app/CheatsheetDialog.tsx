import { Command } from 'lucide-react';
import { useMemo } from 'react';
import { Button, Dialog, Kbd } from '@/ui';
import { detectPlatform, formatShortcut, SHORTCUT_GROUPS } from './shortcuts';

interface CheatsheetDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

export function CheatsheetDialog({ open, onOpenChange }: CheatsheetDialogProps) {
  const platform = useMemo(detectPlatform, []);

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title="Keyboard shortcuts"
      description="Everything the editor can do without reaching for the mouse."
      icon={<Command className="size-4" />}
      size="lg"
      footer={
        <>
          <span className="text-[10.5px] text-faint">
            Shortcuts pause while you type in a field or a dialog is open.
          </span>
          <Button
            size="sm"
            variant="secondary"
            className="ml-auto"
            onClick={() => onOpenChange(false)}
          >
            Got it
          </Button>
        </>
      }
    >
      <div className="grid grid-cols-2 gap-x-10 gap-y-5">
        {SHORTCUT_GROUPS.map((group) => (
          <section key={group.title}>
            <h3 className="mb-1.5 px-1 text-[10px] font-semibold uppercase tracking-[0.08em] text-faint">
              {group.title}
            </h3>
            <ul>
              {group.items.map((item) => (
                <li
                  key={item.label}
                  className="flex h-8 items-center justify-between gap-3 rounded-xs px-1 text-[11.5px] text-muted transition-colors duration-[140ms] hover:bg-raised hover:text-ink"
                >
                  <span className="min-w-0 truncate">{item.label}</span>
                  <span className="flex shrink-0 items-center gap-1">
                    {formatShortcut(item.keys, platform).map((key) => (
                      <Kbd key={`${item.label}-${key}`}>{key}</Kbd>
                    ))}
                  </span>
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
      <div className="mt-5 rounded-sm border border-line bg-surface px-3 py-2.5">
        <p className="text-[10.5px] leading-4 text-faint">
          <span className="font-medium text-muted">Pro tip.</span> Drag any numeric value in the
          inspector to scrub it. Hold Shift for coarse steps and Alt for fine ones.
        </p>
      </div>
    </Dialog>
  );
}
