import { useCallback, useSyncExternalStore } from 'react';

/** Width at which the media panel stops being a drawer. */
export const MEDIA_PANEL_BREAKPOINT = 1024;

/** Width at which the inspector becomes a fixed column instead of a drawer. */
export const INSPECTOR_PANEL_BREAKPOINT = 1360;

/** Width below which the shell is compact; Phase 4a drives timeline chrome with it. */
export const COMPACT_TIMELINE_QUERY = `(max-width: ${INSPECTOR_PANEL_BREAKPOINT - 1}px)`;

function getServerSnapshot(): boolean {
  return false;
}

function getServerHeight(): number {
  return 900;
}

/** Subscribe to a CSS media query without re-rendering the editor at frame rate. */
export function useMediaQuery(query: string): boolean {
  const subscribe = useCallback(
    (listener: () => void) => {
      if (typeof window === 'undefined') return () => {};
      const media = window.matchMedia(query);
      media.addEventListener('change', listener);
      return () => media.removeEventListener('change', listener);
    },
    [query],
  );

  const getSnapshot = useCallback(() => {
    if (typeof window === 'undefined') return false;
    return window.matchMedia(query).matches;
  }, [query]);

  return useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
}

/** True below 1360px, where the shell trades timeline chrome for the stage. */
export function useCompactTimeline(): boolean {
  return useMediaQuery(COMPACT_TIMELINE_QUERY);
}

/** Live viewport height. Consumers derive compact density below 860px. */
export function useViewportHeight(): number {
  const subscribe = useCallback((listener: () => void) => {
    if (typeof window === 'undefined') return () => {};
    window.addEventListener('resize', listener);
    return () => window.removeEventListener('resize', listener);
  }, []);

  const getSnapshot = useCallback(() => {
    if (typeof window === 'undefined') return 900;
    return window.innerHeight;
  }, []);

  return useSyncExternalStore(subscribe, getSnapshot, getServerHeight);
}
