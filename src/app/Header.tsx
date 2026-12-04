import {
  Check,
  ChevronRight,
  CircleDashed,
  Download,
  HelpCircle,
  Loader2,
  PanelLeft,
  PanelRight,
  Redo2,
  TriangleAlert,
  Undo2,
} from 'lucide-react';
import type { ComponentType } from 'react';
import { RecordButton } from '@/recorder/RecordButton';
import type { SaveStatus } from '@/state/autosave';
import { useProjectStore } from '@/state/projectStore';
import { Button, cn, IconButton, Tooltip } from '@/ui';
import { type SaveStatusTone, saveStatusCopy } from './saveStatus';
import { detectPlatform, shortcutLabel } from './shortcuts';

export interface HeaderProps {
  onOpenExport: () => void;
  onOpenCheatsheet: () => void;
  onToggleMedia: () => void;
  onToggleInspector: () => void;
  mediaOpen: boolean;
  inspectorOpen: boolean;
}

const SAVE_ICON: Record<SaveStatus, ComponentType<{ className?: string }>> = {
  idle: CircleDashed,
  saving: Loader2,
  saved: Check,
  error: TriangleAlert,
};

const SAVE_TONE: Record<SaveStatusTone, string> = {
  faint: 'text-faint',
  muted: 'text-muted',
  success: 'text-success',
  danger: 'text-danger-ink',
};

/**
 * The shell's 48px rail: project breadcrumb, autosave state, history, record
 * and the one bone action (Export). Everything here sits on an opaque panel.
 */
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
  const saveStatus = useProjectStore((state) => state.saveStatus);
  const saveError = useProjectStore((state) => state.saveError);
  const platform = detectPlatform();

  const save = saveStatusCopy(saveStatus);
  const SaveIcon = SAVE_ICON[saveStatus];
  const saving = saveStatus === 'saving';

  return (
    <header className="relative z-50 flex h-12 shrink-0 items-center gap-2 border-b border-line bg-panel px-2.5 sm:px-3">
      <div className="flex min-w-0 items-center gap-2">
        <div className="grid size-7 shrink-0 place-items-center rounded-sm border border-line-strong bg-panel-raised">
          <img src="/icon.svg" alt="" className="size-5" draggable={false} />
        </div>
        <span className="hidden text-[13px] font-[560] tracking-tight text-ink sm:inline">
          ezdit
        </span>
        <ChevronRight className="hidden size-3 shrink-0 text-ghost sm:block" aria-hidden />
        <span
          className="max-w-[132px] truncate text-[12.5px] font-medium text-ink sm:max-w-[220px]"
          title={project.name}
        >
          {project.name}
        </span>
        <span className="hidden rounded-xs border border-line bg-surface px-1.5 py-0.5 font-mono text-[10px] tabular-nums text-faint lg:inline">
          {project.canvas.width}×{project.canvas.height} · {project.canvas.fps} fps
        </span>
      </div>

      <div
        aria-live="polite"
        title={
          saveStatus === 'error' ? (saveError ?? 'The project could not be saved.') : undefined
        }
        className={cn(
          'flex shrink-0 items-center gap-1.5 px-1 text-[10.5px] font-medium',
          SAVE_TONE[save.tone],
        )}
      >
        <SaveIcon className={cn('size-3', saving && 'animate-spin')} aria-hidden />
        <span>{save.label}</span>
      </div>

      <div className="ml-auto flex min-w-0 items-center gap-0.5">
        <IconButton
          label="Show media panel"
          tooltip="Media panel"
          size="sm"
          onClick={onToggleMedia}
          aria-pressed={mediaOpen}
          className={cn('min-[1024px]:hidden', mediaOpen && 'bg-raised text-ink')}
        >
          <PanelLeft />
        </IconButton>
        <IconButton
          label="Show inspector"
          tooltip="Inspector"
          size="sm"
          onClick={onToggleInspector}
          aria-pressed={inspectorOpen}
          className={cn('min-[1360px]:hidden', inspectorOpen && 'bg-raised text-ink')}
        >
          <PanelRight />
        </IconButton>

        <span className="mx-1 hidden h-4 w-px bg-line sm:block" />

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

        <span className="mx-1 hidden h-4 w-px bg-line sm:block" />

        <IconButton
          label="Keyboard shortcuts"
          tooltip="Keyboard shortcuts (?)"
          onClick={onOpenCheatsheet}
          className="hidden sm:inline-flex"
        >
          <HelpCircle />
        </IconButton>

        <span className="mx-1 h-4 w-px bg-line" />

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
    </header>
  );
}
