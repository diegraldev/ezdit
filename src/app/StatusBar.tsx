import { ShieldCheck } from 'lucide-react';
import { formatTimecode } from '@/editor/timeline/timecode';
import { useProjectStore } from '@/state/projectStore';
import { allClips, projectDuration } from '@/state/schema';
import { Kbd } from '@/ui';

interface StatusBarProps {
  onOpenCheatsheet: () => void;
}

/** 24px status rail: trust signals, document counts, timecode, shortcuts. */
export function StatusBar({ onOpenCheatsheet }: StatusBarProps) {
  const project = useProjectStore((state) => state.project);
  const clips = allClips(project);
  const videoTracks = project.tracks.filter((track) => track.kind === 'video').length;
  const audioTracks = project.tracks.length - videoTracks;
  const duration = clips.length === 0 ? 0 : projectDuration(project);

  return (
    <footer className="flex h-6 shrink-0 items-center gap-3 overflow-hidden border-t border-line bg-panel px-3 text-[10.5px] leading-none text-faint">
      <span className="flex shrink-0 items-center gap-1.5 whitespace-nowrap">
        <ShieldCheck className="size-3" aria-hidden />
        On-device · local-first
      </span>
      <span className="hidden shrink-0 items-center gap-1.5 whitespace-nowrap md:flex">
        <span aria-hidden>·</span>
        <span>
          {videoTracks} video / {audioTracks} audio
        </span>
        <span aria-hidden>·</span>
        <span>
          {clips.length} clip{clips.length === 1 ? '' : 's'}
        </span>
      </span>
      <div className="ml-auto flex shrink-0 items-center gap-3">
        <span className="hidden font-mono text-[10.5px] tabular-nums text-muted sm:inline">
          {formatTimecode(duration)}
        </span>
        <span className="hidden lg:inline">WebGL2</span>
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
