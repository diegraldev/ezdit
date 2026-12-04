import type { ZoomEase, ZoomSegment, ZoomSpotlight } from '@/state/schema';

export const ZOOM_MIN = 1;
export const ZOOM_MAX = 5;
export const ZOOM_DEFAULT_DURATION = 2.5;

export const DEFAULT_SPOTLIGHT: ZoomSpotlight = {
  enabled: false,
  dim: 0.5,
  radius: 0.32,
  feather: 0.2,
};

export const ZOOM_EASES: Array<{ id: ZoomEase; label: string }> = [
  { id: 'spring', label: 'Spring' },
  { id: 'easeInOut', label: 'Smooth' },
  { id: 'linear', label: 'Linear' },
];

export function createZoomSegment(
  time: number,
  duration = ZOOM_DEFAULT_DURATION,
  scale = 1.5,
): ZoomSegment {
  const start = Math.max(0, Number(time.toFixed(2)));
  return {
    id: crypto.randomUUID(),
    start,
    end: Number((start + Math.max(0.4, duration)).toFixed(2)),
    scale: Math.min(Math.max(scale, ZOOM_MIN), ZOOM_MAX),
    focus: { mode: 'auto', x: 0.5, y: 0.5 },
    ease: 'spring',
    spotlight: { ...DEFAULT_SPOTLIGHT },
  };
}

export type ZoomSegmentPatch = Omit<Partial<ZoomSegment>, 'focus' | 'spotlight'> & {
  focus?: Partial<ZoomSegment['focus']>;
  spotlight?: Partial<ZoomSpotlight>;
};

export function updateZoomSegment(
  segments: ZoomSegment[] | undefined,
  id: string,
  patch: ZoomSegmentPatch,
): ZoomSegment[] {
  return (segments ?? []).map((segment) =>
    segment.id === id
      ? {
          ...segment,
          ...patch,
          focus: patch.focus ? { ...segment.focus, ...patch.focus } : segment.focus,
          spotlight: patch.spotlight
            ? { ...(segment.spotlight ?? DEFAULT_SPOTLIGHT), ...patch.spotlight }
            : segment.spotlight,
        }
      : segment,
  );
}

export function nearestZoomSegment(
  segments: ZoomSegment[] | undefined,
  time: number,
): ZoomSegment | undefined {
  let best: ZoomSegment | undefined;
  let bestDistance = Number.POSITIVE_INFINITY;
  for (const segment of segments ?? []) {
    const distance =
      time < segment.start ? segment.start - time : time > segment.end ? time - segment.end : 0;
    if (distance < bestDistance) {
      best = segment;
      bestDistance = distance;
    }
  }
  return best;
}
