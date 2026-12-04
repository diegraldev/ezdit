import { type FocusEvent, type RefObject, useCallback, useEffect, useRef, useState } from 'react';
import { useMediaQuery } from '@/app/useMediaQuery';
import {
  isPreviewable,
  PREVIEW_HOVER_DELAY_MS,
  PREVIEW_VOLUME,
  type PreviewWindow,
  previewLoopTarget,
  previewWindow,
} from './preview';
import type { MediaAsset } from './types';

/**
 * Hover/focus preview playback for one media card.
 *
 * The hook owns at most one media element per card and the module keeps a single active preview,
 * so entering another card stops the previous one immediately. Object URLs belong to the media
 * library; the preview only attaches them to an element and detaches (`src` + `load()`) on stop.
 */

export type AssetPreviewPhase = 'idle' | 'loading' | 'playing' | 'blocked' | 'paused';

const REDUCED_MOTION_QUERY = '(prefers-reduced-motion: reduce)';
const METADATA_TIMEOUT_MS = 2500;

interface ActivePreview {
  stop: () => void;
}

let activePreview: ActivePreview | null = null;
/** Session-wide mute choice; a blocked autoplay fallback does not overwrite it. */
let mutedPreference = false;

function waitForMetadata(element: HTMLMediaElement): Promise<void> {
  if (element.readyState >= HTMLMediaElement.HAVE_METADATA) return Promise.resolve();
  return new Promise((resolve) => {
    let timer = 0;
    const done = () => {
      window.clearTimeout(timer);
      element.removeEventListener('loadedmetadata', done);
      element.removeEventListener('error', done);
      resolve();
    };
    timer = window.setTimeout(done, METADATA_TIMEOUT_MS);
    element.addEventListener('loadedmetadata', done);
    element.addEventListener('error', done);
  });
}

function measuredDuration(element: HTMLMediaElement): number | undefined {
  return Number.isFinite(element.duration) && element.duration > 0 ? element.duration : undefined;
}

export interface AssetPreview {
  phase: AssetPreviewPhase;
  muted: boolean;
  reducedMotion: boolean;
  /** Attach to the card's `<video>`; rendered only once a preview is requested. */
  videoRef: RefObject<HTMLVideoElement | null>;
  /** True while the card should keep a `<video>` in the tree. */
  showVideo: boolean;
  onPointerEnter: () => void;
  onPointerLeave: () => void;
  onFocus: (event: FocusEvent<HTMLElement>) => void;
  onBlur: (event: FocusEvent<HTMLElement>) => void;
  toggleMuted: () => void;
  /** Explicit play, for reduced motion or when the browser blocked audible autoplay. */
  playManually: () => void;
}

export function useAssetPreview(asset: MediaAsset): AssetPreview {
  const { kind, url, duration } = asset;
  const reducedMotion = useMediaQuery(REDUCED_MOTION_QUERY);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const elementRef = useRef<HTMLMediaElement | null>(null);
  const timerRef = useRef(0);
  const stopNowRef = useRef<(() => void) | null>(null);
  const [phase, setPhase] = useState<AssetPreviewPhase>('idle');
  const [request, setRequest] = useState(0);
  const [muted, setMuted] = useState(mutedPreference);
  const phaseRef = useRef(phase);
  phaseRef.current = phase;

  const clearTimer = useCallback(() => {
    if (timerRef.current !== 0) {
      window.clearTimeout(timerRef.current);
      timerRef.current = 0;
    }
  }, []);

  const stop = useCallback(() => {
    clearTimer();
    stopNowRef.current?.();
    stopNowRef.current = null;
    setPhase((current) => (current === 'idle' ? current : 'idle'));
  }, [clearTimer]);

  const begin = useCallback(
    (manual: boolean) => {
      if (!isPreviewable(kind)) return;
      // Reduced motion: video is real motion, so wait for an explicit click.
      if (!manual && reducedMotion && kind === 'video') {
        setPhase((current) => (current === 'idle' ? 'paused' : current));
        return;
      }
      if (activePreview && activePreview.stop !== stop) activePreview.stop();
      activePreview = { stop };
      setPhase('loading');
      // A token (not `phase`) starts playback: moving to `playing` must not tear the element down.
      setRequest((current) => current + 1);
    },
    [kind, reducedMotion, stop],
  );

  const schedule = useCallback(() => {
    if (!isPreviewable(kind)) return;
    if (phaseRef.current === 'loading' || phaseRef.current === 'playing') return;
    clearTimer();
    timerRef.current = window.setTimeout(() => {
      timerRef.current = 0;
      begin(false);
    }, PREVIEW_HOVER_DELAY_MS);
  }, [begin, clearTimer, kind]);

  const playManually = useCallback(() => {
    clearTimer();
    begin(true);
  }, [begin, clearTimer]);

  const toggleMuted = useCallback(() => {
    const next = !mutedPreference;
    mutedPreference = next;
    setMuted(next);
    const element = elementRef.current;
    if (element) element.muted = next;
  }, []);

  // Start playback once the element for this request is mounted.
  useEffect(() => {
    if (request === 0 || !isPreviewable(kind)) return;

    const element: HTMLMediaElement | null =
      kind === 'video' ? videoRef.current : document.createElement('audio');
    if (!element) return;

    elementRef.current = element;
    let cancelled = false;
    let frame = 0;
    let range: PreviewWindow = previewWindow(kind, duration) ?? {
      start: 0,
      duration: 3,
    };
    let tornDown = false;

    const tick = () => {
      if (cancelled) return;
      const target = previewLoopTarget(element.currentTime, range);
      if (target !== null) element.currentTime = target;
      if (!element.paused) frame = window.requestAnimationFrame(tick);
    };

    const teardown = () => {
      if (tornDown) return;
      tornDown = true;
      window.cancelAnimationFrame(frame);
      element.pause();
      element.removeEventListener('error', onError);
      element.removeAttribute('src');
      element.load();
      if (elementRef.current === element) elementRef.current = null;
      if (activePreview?.stop === stop) activePreview = null;
    };
    stopNowRef.current = teardown;

    const onError = () => {
      if (!cancelled) setPhase('blocked');
    };
    element.addEventListener('error', onError);
    element.src = url;
    element.preload = 'metadata';
    element.muted = mutedPreference;
    element.volume = PREVIEW_VOLUME;
    setMuted(mutedPreference);
    if (element instanceof HTMLVideoElement) {
      element.playsInline = true;
      element.loop = false;
    }

    const fail = () => {
      if (!cancelled) setPhase('blocked');
    };

    const play = async () => {
      try {
        await element.play();
        if (cancelled) return;
        setPhase('playing');
        frame = window.requestAnimationFrame(tick);
      } catch {
        if (cancelled) return;
        // Browsers may refuse audible autoplay on hover. Retry muted so the visual preview still
        // runs; the card's mute affordance then lets the viewer restore sound with a gesture.
        if (!element.muted) {
          element.muted = true;
          setMuted(true);
          try {
            await element.play();
            if (cancelled) return;
            setPhase('playing');
            frame = window.requestAnimationFrame(tick);
            return;
          } catch {
            fail();
            return;
          }
        }
        fail();
      }
    };

    void (async () => {
      await waitForMetadata(element);
      if (cancelled) return;
      const measured = previewWindow(kind, measuredDuration(element));
      if (measured) range = measured;
      if (range.start > 0) {
        try {
          element.currentTime = range.start;
        } catch {
          // Seeking before the element is ready is non-fatal; playback starts at zero.
        }
      }
      await play();
    })();

    return () => {
      cancelled = true;
      teardown();
    };
  }, [duration, kind, request, stop, url]);

  // Stop when the card loses the document or unmounts.
  useEffect(() => {
    const onVisibility = () => {
      if (document.hidden) stop();
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      stop();
    };
  }, [stop]);

  const onPointerEnter = useCallback(() => schedule(), [schedule]);
  const onPointerLeave = useCallback(() => stop(), [stop]);

  const onFocus = useCallback(
    (event: FocusEvent<HTMLElement>) => {
      const previous = event.relatedTarget;
      if (previous instanceof Node && event.currentTarget.contains(previous)) return;
      schedule();
    },
    [schedule],
  );

  const onBlur = useCallback(
    (event: FocusEvent<HTMLElement>) => {
      const next = event.relatedTarget;
      if (next instanceof Node && event.currentTarget.contains(next)) return;
      stop();
    },
    [stop],
  );

  return {
    phase,
    muted,
    reducedMotion,
    videoRef,
    showVideo: kind === 'video' && phase !== 'idle' && phase !== 'paused',
    onPointerEnter,
    onPointerLeave,
    onFocus,
    onBlur,
    toggleMuted,
    playManually,
  };
}
