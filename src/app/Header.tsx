import { Redo2, Undo2, Upload } from 'lucide-react';
import { RecordButton } from '@/recorder/RecordButton';
import { useProjectStore } from '@/state/projectStore';
import { Button } from '@/ui/Button';

export function Header() {
  const project = useProjectStore((state) => state.project);
  const canUndo = useProjectStore((state) => state.past.length > 0);
  const canRedo = useProjectStore((state) => state.future.length > 0);
  const undo = useProjectStore((state) => state.undo);
  const redo = useProjectStore((state) => state.redo);

  return (
    <header className="flex h-12 shrink-0 items-center gap-3 border-b border-white/5 bg-[#070b10] px-3">
      <div className="flex items-center gap-2">
        <img src="/icon.svg" alt="" className="size-6 rounded-md" />
        <span className="text-[13px] font-semibold tracking-tight text-zinc-100">ezdit</span>
      </div>

      <div className="h-5 w-px bg-white/10" />

      <div className="flex min-w-0 items-center gap-2">
        <span className="truncate text-xs font-medium text-zinc-300">{project.name}</span>
        <span className="rounded border border-white/5 bg-white/[0.03] px-1.5 py-0.5 text-[10px] text-zinc-500">
          {project.canvas.width}p
        </span>
      </div>

      <div className="ml-auto flex items-center gap-1">
        <Button size="sm" variant="ghost" onClick={undo} disabled={!canUndo} title="Undo (⌘Z)">
          <Undo2 className="size-3.5" />
        </Button>
        <Button size="sm" variant="ghost" onClick={redo} disabled={!canRedo} title="Redo (⇧⌘Z)">
          <Redo2 className="size-3.5" />
        </Button>
        <div className="mx-1 h-4 w-px bg-white/10" />
        <RecordButton />
        <Button
          size="sm"
          variant="subtle"
          disabled
          title="Export lands in milestone 3 (WebCodecs → MP4)"
        >
          <Upload className="size-3.5" />
          Export
        </Button>
      </div>
    </header>
  );
}
