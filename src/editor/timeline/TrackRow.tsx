import {
  ChevronDown,
  ChevronUp,
  Eye,
  EyeOff,
  GitMerge,
  Lock,
  LockOpen,
  Mic,
  Monitor,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import { useProjectStore } from '@/state/projectStore';
import type { Track } from '@/state/schema';
import { cn } from '@/ui/cn';
import { ClipView } from './ClipView';
import type { TimelineMediaSource } from './media';
import { readTrackExtras } from './pendingOps';
import {
  clipIntersectsRange,
  findCrossfades,
  LABEL_WIDTH,
  majorTickInterval,
  type TimeRange,
} from './timelineMath';
import type { TimelineInteractions } from './types';

interface TrackRowProps {
  track: Track;
  top: number;
  height: number;
  pixelsPerSecond: number;
  selectedIds: string[];
  anySolo: boolean;
  bladeMode: boolean;
  media?: TimelineMediaSource;
  visibleRange: TimeRange;
  canMoveUp: boolean;
  canMoveDown: boolean;
  onMoveTrack: (delta: -1 | 1) => void;
  onRemoveTrack: () => void;
  interactions: TimelineInteractions;
  registerLane: (trackId: string, element: HTMLDivElement | null) => void;
}

interface TrackButtonProps {
  label: string;
  active?: boolean;
  tone?: 'neutral' | 'danger' | 'amber';
  disabled?: boolean;
  onClick: () => void;
  children: ReactNode;
}

function TrackButton({
  label,
  active,
  tone = 'neutral',
  disabled,
  onClick,
  children,
}: TrackButtonProps) {
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      aria-pressed={active}
      disabled={disabled}
      onClick={onClick}
      className={cn(
        'grid size-5 shrink-0 place-items-center rounded transition-colors disabled:pointer-events-none disabled:opacity-25',
        active && tone === 'danger' && 'bg-red-500/20 text-red-300',
        active && tone === 'amber' && 'bg-amber-400/20 text-amber-300',
        active && tone === 'neutral' && 'bg-white/10 text-zinc-100',
        !active && 'text-zinc-500 hover:bg-white/[0.06] hover:text-zinc-200',
      )}
    >
      {children}
    </button>
  );
}

export function TrackRow({
  track,
  top,
  height,
  pixelsPerSecond,
  selectedIds,
  anySolo,
  bladeMode,
  media,
  visibleRange,
  canMoveUp,
  canMoveDown,
  onMoveTrack,
  onRemoveTrack,
  interactions,
  registerLane,
}: TrackRowProps) {
  const updateTrack = useProjectStore((state) => state.updateTrack);
  const extras = readTrackExtras(track);
  const dimmed = track.muted || extras.hidden || (anySolo && !extras.solo);
  const Icon = track.kind === 'video' ? Monitor : Mic;
  const grid = Math.max(18, majorTickInterval(pixelsPerSecond) * pixelsPerSecond);
  const crossfades = findCrossfades(track.clips);
  const visibleClips = track.clips.filter(
    (clip) =>
      selectedIds.includes(clip.id) || clipIntersectsRange(clip.start, clip.duration, visibleRange),
  );

  const [volume, setVolume] = useState(extras.volume);
  const volumeRef = useRef(volume);
  volumeRef.current = volume;
  useEffect(() => {
    setVolume(extras.volume);
  }, [extras.volume]);

  const commitVolume = () => {
    if (Math.abs(volumeRef.current - extras.volume) > 1e-4) {
      interactions.setTrackExtras(track.id, { volume: volumeRef.current });
    }
  };

  return (
    <div
      className="absolute left-0 right-0 flex border-b border-white/[0.04]"
      style={{ top, height }}
      data-track-row={track.id}
    >
      <div
        className={cn(
          'sticky left-0 z-20 flex shrink-0 flex-col justify-center gap-1 border-r border-white/5 bg-[#080c12] px-2.5',
          dimmed && 'opacity-60',
        )}
        style={{ width: LABEL_WIDTH, height }}
      >
        <div className="flex min-w-0 items-center gap-1.5">
          <Icon
            className={cn(
              'size-3.5 shrink-0',
              track.kind === 'video' ? 'text-emerald-300/80' : 'text-violet-300/80',
            )}
          />
          <span className="min-w-0 flex-1 truncate text-[11px] font-medium text-zinc-300">
            {track.name}
          </span>
          {extras.solo ? (
            <span className="rounded bg-amber-400/15 px-1 text-[9px] font-semibold text-amber-300">
              S
            </span>
          ) : null}
          <div className="ml-auto flex shrink-0 items-center gap-0.5">
            <TrackButton
              label="Move track up"
              disabled={!canMoveUp}
              onClick={() => onMoveTrack(-1)}
            >
              <ChevronUp className="size-3" />
            </TrackButton>
            <TrackButton
              label="Move track down"
              disabled={!canMoveDown}
              onClick={() => onMoveTrack(1)}
            >
              <ChevronDown className="size-3" />
            </TrackButton>
            <TrackButton label="Remove track" tone="danger" onClick={onRemoveTrack}>
              <X className="size-3" />
            </TrackButton>
          </div>
        </div>
        <div className="flex items-center gap-0.5">
          <TrackButton
            label={track.muted ? 'Unmute track' : 'Mute track'}
            active={track.muted}
            tone="danger"
            onClick={() => updateTrack(track.id, { muted: !track.muted })}
          >
            {track.muted ? <VolumeX className="size-3" /> : <Volume2 className="size-3" />}
          </TrackButton>
          <TrackButton
            label={extras.solo ? 'Unsolo track' : 'Solo track'}
            active={extras.solo}
            tone="amber"
            onClick={() => interactions.setTrackExtras(track.id, { solo: !extras.solo })}
          >
            <span className="text-[10px] font-semibold leading-none">S</span>
          </TrackButton>
          {track.kind === 'video' ? (
            <TrackButton
              label={extras.hidden ? 'Show track' : 'Hide track'}
              active={extras.hidden}
              onClick={() => interactions.setTrackExtras(track.id, { hidden: !extras.hidden })}
            >
              {extras.hidden ? <EyeOff className="size-3" /> : <Eye className="size-3" />}
            </TrackButton>
          ) : null}
          <TrackButton
            label={track.locked ? 'Unlock track' : 'Lock track'}
            active={track.locked}
            onClick={() => updateTrack(track.id, { locked: !track.locked })}
          >
            {track.locked ? <Lock className="size-3" /> : <LockOpen className="size-3" />}
          </TrackButton>
          <input
            type="range"
            min={0}
            max={2}
            step={0.05}
            value={volume}
            aria-label={`${track.name} volume`}
            title={`Volume ${Math.round(volume * 100)}%`}
            onChange={(event) => setVolume(Number(event.target.value))}
            onPointerUp={commitVolume}
            onKeyUp={commitVolume}
            onBlur={commitVolume}
            className="ml-0.5 h-1 min-w-0 flex-1 cursor-pointer accent-emerald-400"
          />
        </div>
      </div>

      <div
        ref={(element) => registerLane(track.id, element)}
        data-track-lane={track.id}
        className={cn(
          'relative min-w-0 flex-1 transition-colors',
          track.kind === 'video' ? 'bg-[#070b10]' : 'bg-[#080a10]',
          'data-[drop-target=true]:bg-emerald-400/[0.045] data-[drop-target=true]:ring-1 data-[drop-target=true]:ring-inset data-[drop-target=true]:ring-emerald-400/20',
          track.locked && 'cursor-not-allowed',
        )}
        style={{
          height,
          backgroundImage: `repeating-linear-gradient(to right, rgba(255,255,255,0.025) 0 1px, transparent 1px ${grid}px)`,
        }}
        onPointerDown={(event) => {
          if (event.target === event.currentTarget) {
            interactions.clearSelection();
            interactions.seekFromPointer(event.clientX, event.currentTarget);
          }
        }}
      >
        <div className={cn('pointer-events-none absolute inset-0', dimmed && 'opacity-45')}>
          {crossfades.map((mark) => (
            <div
              key={`${mark.leftClipId}:${mark.rightClipId}`}
              className="pointer-events-none absolute bottom-0 top-0 z-30 w-5 -translate-x-1/2"
              style={{ left: mark.time * pixelsPerSecond }}
            >
              <div className="h-full w-full bg-gradient-to-r from-transparent via-white/15 to-transparent" />
              <button
                type="button"
                onClick={() =>
                  interactions.toggleCrossfade(track.id, mark.leftClipId, mark.rightClipId)
                }
                title={
                  mark.crossfade > 0
                    ? `Remove ${mark.crossfade.toFixed(2)}s crossfade`
                    : 'Add a 0.4s crossfade'
                }
                aria-label={
                  mark.crossfade > 0
                    ? `Remove ${mark.crossfade.toFixed(2)} second crossfade`
                    : 'Add crossfade'
                }
                className={cn(
                  'pointer-events-auto absolute left-1/2 top-1 grid size-4 -translate-x-1/2 place-items-center rounded-full border shadow-[0_2px_8px_rgba(0,0,0,0.5)] transition-colors',
                  mark.crossfade > 0
                    ? 'border-emerald-300/60 bg-emerald-400/25 text-emerald-200'
                    : 'border-emerald-300/30 bg-[#0b1220] text-emerald-300 hover:bg-emerald-400/20',
                )}
              >
                <GitMerge className="size-2.5" />
              </button>
            </div>
          ))}

          {visibleClips.map((clip) => (
            <ClipView
              key={clip.id}
              clip={clip}
              track={track}
              pixelsPerSecond={pixelsPerSecond}
              selected={selectedIds.includes(clip.id)}
              selectedIds={selectedIds}
              bladeMode={bladeMode}
              media={media}
              interactions={interactions}
            />
          ))}
        </div>
      </div>
    </div>
  );
}
