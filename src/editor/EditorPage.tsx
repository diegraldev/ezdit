import { Header } from '@/app/Header';
import { Inspector } from '@/editor/inspector/Inspector';
import { PreviewCanvas } from '@/editor/preview/PreviewCanvas';
import { Timeline } from '@/editor/timeline/Timeline';
import { useProjectStore } from '@/state/projectStore';

export function EditorPage() {
  const project = useProjectStore((state) => state.project);

  return (
    <div className="flex h-dvh flex-col overflow-hidden bg-[#05070a] text-zinc-200">
      <Header />
      <div className="flex min-h-0 flex-1">
        <div className="flex min-w-0 flex-1 flex-col">
          <div className="flex h-9 shrink-0 items-center gap-2 border-b border-white/5 bg-[#070b10] px-3">
            <span className="rounded-md bg-white/[0.06] px-2 py-1 text-[11px] font-medium text-zinc-200">
              Preview
            </span>
            <span className="text-[11px] text-zinc-600">1920 × 1080</span>
            <span className="ml-auto text-[10px] uppercase tracking-[0.14em] text-zinc-700">
              {project.name}
            </span>
          </div>
          <PreviewCanvas />
        </div>
        <Inspector />
      </div>
      <div className="h-[300px] shrink-0">
        <Timeline />
      </div>
    </div>
  );
}
