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
import { cn, IconButton } from '@/ui';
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
  /** 20px move/remove buttons in the name row; 24px transport controls below. */
  compact?: boolean;
  onClick: () => void;
  children: ReactNode;
}

function TrackButton({
  label,
  active,
  tone = 'neutral',
  disabled,
  compact,
  onClick,
  children,
}: TrackButtonProps) {
  return (
    <IconButton
      label={label}
      tooltip={label}
      size="xs"
      variant="ghost"
      aria-pressed={active}
      disabled={disabled}
      onClick={onClick}
      className={cn(
        'rounded-xs [&_svg]:size-3',
        compact ? 'size-5' : 'size-6',
        active && tone === 'danger' && 'bg-danger-soft text-danger-ink',
        active && tone === 'amber' && 'bg-warning-soft text-warning',
        active && tone === 'neutral' && 'bg-raised text-ink',
      )}
    >
      {children}
    </IconButton>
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
      className="absolute left-0 right-0 flex border-b border-line"
      style={{ top, height }}
      data-track-row={track.id}
    >
      <div
        className="group/track-header relative sticky left-0 z-20 flex shrink-0 flex-col justify-center border-r border-line bg-surface px-2"
        style={{ width: LABEL_WIDTH, height }}
      >
        {dimmed ? (
          <span className="absolute inset-y-0 left-0 w-0.5 bg-ghost" aria-hidden="true" />
        ) : null}
        <div className="flex h-4 min-w-0 items-center gap-1.5">
          <Icon className="size-3.5 shrink-0 text-muted" />
          <span
            className="min-w-0 flex-1 truncate text-[11px] font-medium leading-none text-ink"
            title={track.name}
          >
            {track.name}
          </span>
          {extras.solo ? (
            <span className="rounded-xs bg-warning-soft px-1 font-mono text-[10px] font-semibold leading-4 text-warning">
              S
            </span>
          ) : null}
          <div className="pointer-events-none invisible absolute right-1 top-1/2 flex shrink-0 -translate-y-1/2 items-center gap-0.5 rounded-xs bg-surface/95 pl-2 opacity-0 transition-opacity duration-[140ms] ease-[var(--ease-out)] group-focus-within/track-header:pointer-events-auto group-focus-within/track-header:visible group-focus-within/track-header:opacity-100 group-hover/track-header:pointer-events-auto group-hover/track-header:visible group-hover/track-header:opacity-100">
            <TrackButton
              compact
              label="Move track up"
              disabled={!canMoveUp}
              onClick={() => onMoveTrack(-1)}
            >
              <ChevronUp />
            </TrackButton>
            <TrackButton
              compact
              label="Move track down"
              disabled={!canMoveDown}
              onClick={() => onMoveTrack(1)}
            >
              <ChevronDown />
            </TrackButton>
            <TrackButton
              compact
              label="Remove track"
              tone="danger"
              disabled={track.locked}
              onClick={onRemoveTrack}
            >
              <X />
            </TrackButton>
          </div>
        </div>
        <div className="flex min-h-0 flex-1 items-center gap-0.5">
          <TrackButton
            label={track.muted ? 'Unmute track' : 'Mute track'}
            active={track.muted}
            tone="danger"
            onClick={() => updateTrack(track.id, { muted: !track.muted })}
          >
            {track.muted ? <VolumeX /> : <Volume2 />}
          </TrackButton>
          <TrackButton
            label={extras.solo ? 'Unsolo track' : 'Solo track'}
            active={extras.solo}
            tone="amber"
            onClick={() => interactions.setTrackExtras(track.id, { solo: !extras.solo })}
          >
            <span className="font-mono text-[10px] font-semibold leading-none">S</span>
          </TrackButton>
          {track.kind === 'video' ? (
            <TrackButton
              label={extras.hidden ? 'Show track' : 'Hide track'}
              active={extras.hidden}
              onClick={() => interactions.setTrackExtras(track.id, { hidden: !extras.hidden })}
            >
              {extras.hidden ? <EyeOff /> : <Eye />}
            </TrackButton>
          ) : null}
          <TrackButton
            label={track.locked ? 'Unlock track' : 'Lock track'}
            active={track.locked}
            onClick={() => updateTrack(track.id, { locked: !track.locked })}
          >
            {track.locked ? <Lock /> : <LockOpen />}
          </TrackButton>
          {track.kind === 'audio' ? (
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
              className="ml-1 h-0.5 w-14 shrink-0 cursor-pointer accent-accent"
            />
          ) : null}
        </div>
      </div>

      <div
        ref={(element) => registerLane(track.id, element)}
        data-track-lane={track.id}
        className={cn(
          'relative min-w-0 flex-1 transition-colors',
          track.kind === 'video' ? 'bg-surface' : 'bg-canvas',
          'data-[drop-target=true]:bg-accent/[0.045] data-[drop-target=true]:ring-1 data-[drop-target=true]:ring-inset data-[drop-target=true]:ring-accent/20',
          track.locked && 'cursor-not-allowed',
        )}
        style={{
          height,
          backgroundImage: `repeating-linear-gradient(to right, var(--color-line) 0 1px, transparent 1px ${grid}px)`,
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
              className="pointer-events-none absolute inset-y-0 z-30 w-px -translate-x-1/2 bg-line-strong"
              style={{ left: mark.time * pixelsPerSecond }}
            >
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
                  'pointer-events-auto absolute left-1/2 top-1 grid size-4 -translate-x-1/2 place-items-center rounded-xs border bg-panel transition-colors',
                  mark.crossfade > 0
                    ? 'border-accent/40 text-accent'
                    : 'border-line-strong text-muted hover:border-accent/40 hover:text-accent',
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
