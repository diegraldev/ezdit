import { describe, expect, it } from 'vitest';
import { createDemoProject, findClip } from '@/state/schema';
import { clipEnd, isClipActive, sourceToTimeline, timelineToSource } from './time';

const clip = findClip(createDemoProject(), 'clip-screen');
if (!clip) throw new Error('demo clip missing');

describe('clip time mapping', () => {
  it('maps timeline time into source time', () => {
    expect(timelineToSource(clip, 3)).toBe(3);
    expect(timelineToSource({ ...clip, start: 5, sourceIn: 2 }, 8)).toBe(5);
  });

  it('round-trips', () => {
    const source = timelineToSource(clip, 12.5);
    expect(sourceToTimeline(clip, source)).toBeCloseTo(12.5, 6);
  });

  it('treats the end as exclusive', () => {
    expect(isClipActive(clip, 0)).toBe(true);
    expect(isClipActive(clip, clip.duration)).toBe(false);
    expect(clipEnd(clip)).toBe(clip.start + clip.duration);
  });
});
