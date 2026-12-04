import { formatTimecode } from '@/editor/timeline/timecode';
import { useProjectStore } from '@/state/projectStore';
import { allClips, projectDuration } from '@/state/schema';
import { Kbd } from '@/ui';

interface StatusBarProps {
  onOpenCheatsheet: () => void;
}

export function StatusBar({ onOpenCheatsheet }: StatusBarProps) {
  const project = useProjectStore((state) => state.project);
  const clips = allClips(project);
  const videoTracks = project.tracks.filter((track) => track.kind === 'video').length;
  const audioTracks = project.tracks.length - videoTracks;

  return (
    <footer className="flex h-6 shrink-0 items-center gap-3 border-t border-line bg-surface/80 px-3 text-[9.5px] text-ghost">
      <span className="flex items-center gap-1.5">
        <span className="size-1.5 rounded-full bg-accent/80" />
        Local-first · nothing uploaded
      </span>
      <span className="hidden items-center gap-2 sm:flex">
        <span>
          {videoTracks} video / {audioTracks} audio track
          {videoTracks + audioTracks === 1 ? '' : 's'}
        </span>
        <span className="text-ghost/50">·</span>
        <span>{clips.length} clips</span>
        <span className="text-ghost/50">·</span>
        <span className="font-mono tabular-nums">{formatTimecode(projectDuration(project))}</span>
      </span>
      <div className="ml-auto flex items-center gap-2">
        <span className="hidden md:inline">WebGL2 preview</span>
        <button
          type="button"
          onClick={onOpenCheatsheet}
          className="flex items-center gap-1 rounded px-1 py-0.5 text-ghost transition-colors hover:text-muted"
        >
          <Kbd className="h-4 min-w-4 text-[9px]">?</Kbd>
          Shortcuts
        </button>
      </div>
    </footer>
  );
}
