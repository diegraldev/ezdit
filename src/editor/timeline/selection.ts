import { useSyncExternalStore } from 'react';

export type TimelineSelection =
  | { type: 'clip'; id: string }
  | { type: 'zoom'; id: string }
  | { type: 'caption'; id: string }
  | { type: 'keystroke'; id: string }
  | null;

type Listener = () => void;

/**
 * Selection channel for non-clip timeline items (zoom segments, captions).
 *
 * `projectStore.selectedClipId` stays the single source of truth for clips.
 * The inspector and preview can subscribe here to edit a selected zoom
 * segment (scale, focus, follow-cursor, spotlight) or retime a caption without
 * WS-5 having to modify `src/state`.
 *
 * A `ezdit:timeline-selection` CustomEvent is also dispatched on `window` for
 * loose integrations.
 */
class TimelineSelectionStore {
  private current: TimelineSelection = null;
  private listeners = new Set<Listener>();

  get = (): TimelineSelection => this.current;

  set = (next: TimelineSelection): void => {
    const same =
      this.current === next ||
      (this.current !== null &&
        next !== null &&
        this.current.type === next.type &&
        this.current.id === next.id);
    if (same) return;
    this.current = next;
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('ezdit:timeline-selection', { detail: next }));
    }
    for (const listener of this.listeners) listener();
  };

  subscribe = (listener: Listener): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };
}

export const timelineSelection = new TimelineSelectionStore();

export function useTimelineSelection(): TimelineSelection {
  return useSyncExternalStore(timelineSelection.subscribe, timelineSelection.get, () => null);
}
