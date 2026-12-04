import { formatTimecode } from '@/editor/timeline/timecode';
import { useProjectStore } from '@/state/projectStore';
import { allClips, projectDuration } from '@/state/schema';
import { Kbd } from '@/ui';

interface StatusBarProps {
  onOpenCheatsheet: () => void;
}

/** 24px status rail: local state, clip count, duration and shortcuts. */
export function StatusBar({ onOpenCheatsheet }: StatusBarProps) {
  const project = useProjectStore((state) => state.project);
  const clips = allClips(project);
  const clipLabel = `${clips.length} clip${clips.length === 1 ? '' : 's'}`;
  const duration = clips.length === 0 ? 0 : projectDuration(project);

  return (
    <footer className="flex h-6 shrink-0 items-center gap-3 overflow-hidden border-t border-line bg-panel px-3 text-[10.5px] leading-none text-faint">
      <span className="shrink-0 whitespace-nowrap">Local · {clipLabel}</span>
      <div className="ml-auto flex shrink-0 items-center gap-3">
        <span className="hidden font-mono text-[10.5px] tabular-nums text-muted sm:inline">
          {formatTimecode(duration)}
        </span>
        <button
          type="button"
          onClick={onOpenCheatsheet}
          className="flex items-center gap-1 rounded-xs px-1 py-0.5 text-faint transition-colors duration-[140ms] hover:bg-raised hover:text-ink"
        >
          <Kbd>?</Kbd>
          <span className="hidden sm:inline">Shortcuts</span>
        </button>
      </div>
    </footer>
  );
}
