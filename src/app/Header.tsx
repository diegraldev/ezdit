import {
  Download,
  HelpCircle,
  PanelLeft,
  PanelRight,
  Redo2,
  ShieldCheck,
  Undo2,
} from 'lucide-react';
import { RecordButton } from '@/recorder/RecordButton';
import { useProjectStore } from '@/state/projectStore';
import { Button, IconButton, Tooltip } from '@/ui';
import { cn } from '@/ui/cn';
import { detectPlatform, shortcutLabel } from './shortcuts';

export interface HeaderProps {
  onOpenExport: () => void;
  onOpenCheatsheet: () => void;
  onToggleMedia: () => void;
  onToggleInspector: () => void;
  mediaOpen: boolean;
  inspectorOpen: boolean;
}

export function Header({
  onOpenExport,
  onOpenCheatsheet,
  onToggleMedia,
  onToggleInspector,
  mediaOpen,
  inspectorOpen,
}: HeaderProps) {
  const project = useProjectStore((state) => state.project);
  const canUndo = useProjectStore((state) => state.past.length > 0);
  const canRedo = useProjectStore((state) => state.future.length > 0);
  const undo = useProjectStore((state) => state.undo);
  const redo = useProjectStore((state) => state.redo);
  const platform = detectPlatform();

  return (
    <header className="relative z-50 flex h-12 shrink-0 items-center gap-2 border-b border-line bg-surface/80 px-2.5 backdrop-blur-xl sm:px-3">
      <div className="flex min-w-0 items-center gap-2">
        <div className="relative grid size-7 shrink-0 place-items-center overflow-hidden rounded-lg border border-line-strong bg-panel-raised">
          <img src="/icon.svg" alt="" className="size-5" draggable={false} />
          <span className="pointer-events-none absolute inset-x-0 bottom-0 h-px bg-gradient-to-r from-transparent via-accent/60 to-transparent" />
        </div>
        <span className="text-[13px] font-semibold tracking-tight text-ink">ezdit</span>
      </div>

      <div className="mx-1 hidden h-5 w-px bg-line sm:block" />

      <div className="flex min-w-0 items-center gap-2">
        <span className="max-w-[140px] truncate text-[12px] font-medium text-zinc-300 sm:max-w-[240px]">
          {project.name}
        </span>
        <span className="hidden rounded border border-line bg-white/[0.03] px-1.5 py-0.5 font-mono text-[9.5px] tabular-nums text-faint md:inline">
          {project.canvas.width}×{project.canvas.height} · {project.canvas.fps}fps
        </span>
      </div>

      <div className="ml-2 hidden items-center gap-1.5 text-[10px] text-faint xl:flex">
        <ShieldCheck className="size-3 text-accent/80" />
        On-device
      </div>

      <div className="ml-auto flex items-center gap-0.5">
        <IconButton
          label="Show media panel"
          tooltip="Media panel"
          size="sm"
          onClick={onToggleMedia}
          aria-pressed={mediaOpen}
          className={cn('lg:hidden', mediaOpen && 'bg-white/[0.08] text-ink')}
        >
          <PanelLeft />
        </IconButton>
        <IconButton
          label="Show inspector"
          tooltip="Inspector"
          size="sm"
          onClick={onToggleInspector}
          aria-pressed={inspectorOpen}
          className={cn('xl:hidden', inspectorOpen && 'bg-white/[0.08] text-ink')}
        >
          <PanelRight />
        </IconButton>

        <div className="mx-1 hidden h-4 w-px bg-line sm:block" />

        <IconButton
          label="Undo"
          tooltip={`Undo (${shortcutLabel(['Mod', 'Z'], platform)})`}
          onClick={undo}
          disabled={!canUndo}
        >
          <Undo2 />
        </IconButton>
        <IconButton
          label="Redo"
          tooltip={`Redo (${shortcutLabel(['Mod', 'Shift', 'Z'], platform)})`}
          onClick={redo}
          disabled={!canRedo}
        >
          <Redo2 />
        </IconButton>

        <div className="mx-1 h-4 w-px bg-line" />

        <IconButton
          label="Keyboard shortcuts"
          tooltip="Keyboard shortcuts (?)"
          onClick={onOpenCheatsheet}
          className="hidden sm:inline-flex"
        >
          <HelpCircle />
        </IconButton>

        <div className="ml-1 flex items-center gap-1.5">
          <RecordButton />
          <Tooltip label={`Export MP4 (${shortcutLabel(['Mod', 'E'], platform)})`} side="bottom">
            <Button
              variant="primary"
              size="sm"
              onClick={onOpenExport}
              leading={<Download className="size-3.5" />}
            >
              Export
            </Button>
          </Tooltip>
        </div>
      </div>

      <div className="pointer-events-none absolute inset-x-0 bottom-0 h-px hairline-accent opacity-70" />
    </header>
  );
}
