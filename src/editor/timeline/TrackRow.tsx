import { Lock, LockOpen, Mic, Monitor, Volume2, VolumeX } from 'lucide-react';
import { useProjectStore } from '@/state/projectStore';
import type { Track } from '@/state/schema';
import { cn } from '@/ui/cn';
import { ClipView } from './ClipView';
import { TRACK_HEIGHT } from './timelineMath';

interface TrackRowProps {
  track: Track;
  pixelsPerSecond: number;
  selectedClipId: string | null;
  onSeek: (clientX: number, element: HTMLElement) => void;
}

export function TrackRow({ track, pixelsPerSecond, selectedClipId, onSeek }: TrackRowProps) {
  const updateTrack = useProjectStore((state) => state.updateTrack);
  const selectClip = useProjectStore((state) => state.selectClip);
  const height = TRACK_HEIGHT[track.kind];
  const Icon = track.kind === 'video' ? Monitor : Mic;

  return (
    <div className="flex border-b border-white/[0.04]">
      <div
        className="sticky left-0 z-20 flex shrink-0 items-center gap-2 border-r border-white/5 bg-[#080c12] px-3"
        style={{ width: 176, height }}
      >
        <Icon className="size-3.5 shrink-0 text-zinc-500" />
        <span className="min-w-0 flex-1 truncate text-[11px] font-medium text-zinc-300">
          {track.name}
        </span>
        <button
          type="button"
          className="text-zinc-600 transition-colors hover:text-zinc-300"
          onClick={() => updateTrack(track.id, { muted: !track.muted })}
          aria-label={track.muted ? 'Unmute track' : 'Mute track'}
        >
          {track.muted ? <VolumeX className="size-3.5" /> : <Volume2 className="size-3.5" />}
        </button>
        <button
          type="button"
          className="text-zinc-600 transition-colors hover:text-zinc-300"
          onClick={() => updateTrack(track.id, { locked: !track.locked })}
          aria-label={track.locked ? 'Unlock track' : 'Lock track'}
        >
          {track.locked ? <Lock className="size-3" /> : <LockOpen className="size-3" />}
        </button>
      </div>
      <div
        className={cn(
          'relative flex-1 bg-[#070b10]',
          track.kind === 'audio' && 'bg-[#080a10]',
          track.muted && 'opacity-50',
        )}
        style={{
          height,
          backgroundImage:
            'repeating-linear-gradient(to right, rgba(255,255,255,0.025) 0 1px, transparent 1px 90px)',
        }}
        onPointerDown={(event) => {
          if (event.target === event.currentTarget) {
            selectClip(null);
            onSeek(event.clientX, event.currentTarget);
          }
        }}
      >
        {track.clips.map((clip) => (
          <ClipView
            key={clip.id}
            clip={clip}
            trackId={track.id}
            pixelsPerSecond={pixelsPerSecond}
            selected={clip.id === selectedClipId}
            onSelect={() => selectClip(clip.id)}
          />
        ))}
      </div>
    </div>
  );
}
