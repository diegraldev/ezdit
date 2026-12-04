import type { Clip } from '@/state/schema';

/** Convert a timeline time to a time inside the clip's source media. */
export function timelineToSource(clip: Clip, timelineTime: number): number {
  return clip.sourceIn + (timelineTime - clip.start);
}

/** Convert a source-media time to a timeline time. */
export function sourceToTimeline(clip: Clip, sourceTime: number): number {
  return clip.start + (sourceTime - clip.sourceIn);
}

export function isClipActive(clip: Clip, time: number): boolean {
  return time >= clip.start && time < clip.start + clip.duration;
}

export function clipEnd(clip: Clip): number {
  return clip.start + clip.duration;
}
