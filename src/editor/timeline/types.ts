import type { TrackKind } from '@/state/schema';
import type { ClipMove, FadePatch, TrackExtras } from './pendingOps';

export interface DropTrack {
  trackId: string;
  kind: TrackKind;
  /** Vertical offset from the source lane to the target lane, in pixels. */
  deltaY: number;
}

/**
 * Everything a clip gesture needs from the timeline shell. Implemented once in
 * `Timeline.tsx` and passed down so clips stay free of project-wide concerns.
 */
export interface TimelineInteractions {
  selectClip: (clipId: string, additive: boolean) => void;
  selectOnly: (clipId: string) => void;
  clearSelection: () => void;
  moveClips: (moves: ClipMove[]) => void;
  trimClip: (clipId: string, edge: 'start' | 'end', time: number) => void;
  setFades: (clipId: string, patch: FadePatch) => void;
  splitClip: (clipId: string, time: number) => void;
  resolveDropTrack: (sourceTrackId: string, clientY: number) => DropTrack | null;
  setDropTarget: (trackId: string | null) => void;
  showGuides: (times: number[]) => void;
  seekFromPointer: (clientX: number, element: HTMLElement) => void;
  setTrackExtras: (trackId: string, patch: TrackExtras) => void;
  isSnappingEnabled: () => boolean;
}
