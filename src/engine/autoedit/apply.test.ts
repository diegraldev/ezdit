import { describe, expect, it } from 'vitest';
import { type Clip, createDemoProject, type Project } from '@/state/schema';
import type { MouseButton, TelemetryEvent, TelemetryTrack } from '../telemetry/types';
import { applyAutoZoomToProject, zoomSegmentsForClip } from './apply';
import { buildZoomSegments } from './autoZoom';
import type { ZoomSegment } from './types';

function track(events: TelemetryEvent[]): TelemetryTrack {
  return {
    version: 1,
    source: 'tab',
    width: 1920,
    height: 1080,
    events: [...events].sort((a, b) => a.t - b.t),
  };
}

function click(t: number, x = 0.5, y = 0.5, button: MouseButton = 'left'): TelemetryEvent[] {
  return [
    { kind: 'down', t, x, y, button },
    { kind: 'up', t: t + 0.08, x, y, button },
  ];
}

function clipById(project: Project, clipId: string): Clip {
  for (const track of project.tracks) {
    for (const clip of track.clips) {
      if (clip.id === clipId) return clip;
    }
  }
  throw new Error(`missing clip ${clipId}`);
}

function withClip(project: Project, clipId: string, patch: Partial<Clip>): Project {
  return {
    ...project,
    tracks: project.tracks.map((track) => ({
      ...track,
      clips: track.clips.map((clip) => (clip.id === clipId ? { ...clip, ...patch } : clip)),
    })),
  };
}

function onlySegment(segments: readonly ZoomSegment[]): ZoomSegment {
  const segment = segments[0];
  if (!segment || segments.length !== 1) {
    throw new Error(`expected exactly one segment, got ${segments.length}`);
  }
  return segment;
}

const userBlock: ZoomSegment = {
  id: 'user-zoom',
  start: 2,
  end: 5,
  scale: 1.4,
  focus: { mode: 'fixed', x: 0.2, y: 0.3 },
  ease: 'linear',
  clicks: 0,
};

describe('zoomSegmentsForClip', () => {
  it('keeps source time when the clip starts at 0 with no trim', () => {
    const source = track(click(2, 0.5, 0.5));
    const project = createDemoProject();
    const segment = onlySegment(zoomSegmentsForClip(clipById(project, 'clip-screen'), source));
    const planned = buildZoomSegments(source);
    const expected = onlySegment(planned);

    expect(segment.start).toBeCloseTo(expected.start, 5);
    expect(segment.end).toBeCloseTo(expected.end, 5);
    expect(segment.scale).toBe(expected.scale);
    expect(segment.focus).toEqual(expected.focus);
    expect(segment.spotlight).toEqual(expected.spotlight);
    expect(segment.ease).toBe(expected.ease);
    expect(segment.clicks).toBe(expected.clicks);
    expect(segment.focusWidth).toBe(expected.focusWidth);
    expect(segment.focusHeight).toBe(expected.focusHeight);
  });

  it('shifts segments by clip.start when the clip starts later on the timeline', () => {
    const source = track(click(2, 0.5, 0.5));
    const project = withClip(createDemoProject(), 'clip-screen', { start: 10 });
    const segment = onlySegment(zoomSegmentsForClip(clipById(project, 'clip-screen'), source));
    const expected = onlySegment(buildZoomSegments(source));

    expect(segment.start).toBeCloseTo(expected.start + 10, 5);
    expect(segment.end).toBeCloseTo(expected.end + 10, 5);
  });

  it('subtracts sourceIn so a trimmed clip keeps clicks aligned with its picture', () => {
    const source = track(click(8, 0.5, 0.5));
    const project = withClip(createDemoProject(), 'clip-screen', { start: 10, sourceIn: 4 });
    const segment = onlySegment(zoomSegmentsForClip(clipById(project, 'clip-screen'), source));
    const expected = onlySegment(buildZoomSegments(source));

    expect(segment.start).toBeCloseTo(expected.start + 6, 5);
    expect(segment.end).toBeCloseTo(expected.end + 6, 5);
  });

  it('drops segments that end before the clip window starts', () => {
    const source = track(click(0.2, 0.5, 0.5));
    const project = withClip(createDemoProject(), 'clip-screen', { start: 10, sourceIn: 4 });
    expect(zoomSegmentsForClip(clipById(project, 'clip-screen'), source)).toEqual([]);
  });

  it('drops segments that start at or after the clip window ends', () => {
    const source = track(click(20, 0.5, 0.5));
    const project = withClip(createDemoProject(), 'clip-screen', { duration: 10 });
    expect(zoomSegmentsForClip(clipById(project, 'clip-screen'), source)).toEqual([]);
  });

  it('clamps a segment crossing the clip start', () => {
    const source = track(click(4.5, 0.5, 0.5));
    const project = withClip(createDemoProject(), 'clip-screen', { start: 10, sourceIn: 4 });
    const segment = onlySegment(zoomSegmentsForClip(clipById(project, 'clip-screen'), source));

    expect(segment.start).toBe(10);
    expect(segment.end).toBeCloseTo(11.5, 5);
    expect(segment.rampIn).toBeCloseTo(0.5, 5);
    expect(segment.start + (segment.rampIn ?? 0)).toBeCloseTo(10.5, 5);
  });

  it('clamps a segment crossing the clip end', () => {
    const source = track(click(9.5, 0.5, 0.5));
    const project = withClip(createDemoProject(), 'clip-screen', { duration: 10 });
    const segment = onlySegment(zoomSegmentsForClip(clipById(project, 'clip-screen'), source));

    expect(segment.start).toBeCloseTo(8.5, 5);
    expect(segment.end).toBe(10);
    expect(segment.rampOut).toBeCloseTo(0.5, 5);
    expect(segment.end - (segment.rampOut ?? 0)).toBeCloseTo(9.5, 5);
  });

  it('keeps the click-aligned envelope after clip.start/sourceIn remapping', () => {
    const source = track([...click(6, 0.4, 0.45), ...click(7.2, 0.45, 0.5)]);
    const project = withClip(createDemoProject(), 'clip-screen', { start: 10, sourceIn: 4 });
    const segment = onlySegment(zoomSegmentsForClip(clipById(project, 'clip-screen'), source));

    // offset = 6, so the clicks sit at 12 s and 13.2 s on the timeline.
    expect(segment.start + (segment.rampIn ?? 0)).toBeCloseTo(12, 5);
    expect(segment.end).toBeCloseTo(14.2, 5);
    expect(segment.clicks).toBe(2);
  });

  it('returns no segments when the telemetry has no clicks', () => {
    const source = track([{ kind: 'move', t: 1, x: 0.4, y: 0.6 }]);
    expect(zoomSegmentsForClip(clipById(createDemoProject(), 'clip-screen'), source)).toEqual([]);
  });

  it('returns no segments for an invisible clip', () => {
    const source = track(click(2, 0.5, 0.5));
    const project = withClip(createDemoProject(), 'clip-screen', { duration: 0 });
    expect(zoomSegmentsForClip(clipById(project, 'clip-screen'), source)).toEqual([]);
  });

  it('gives two clips from the same recording different timeline offsets', () => {
    const source = track(click(2, 0.3, 0.4));
    const project = withClip(createDemoProject(), 'clip-webcam', { start: 40, sourceIn: 0 });
    const screen = onlySegment(zoomSegmentsForClip(clipById(project, 'clip-screen'), source));
    const webcam = onlySegment(zoomSegmentsForClip(clipById(project, 'clip-webcam'), source));

    expect(webcam.start - screen.start).toBeCloseTo(40, 5);
    expect(webcam.focus).toEqual(screen.focus);
    expect(webcam.clicks).toBe(screen.clicks);
    expect(webcam.id).not.toBe(screen.id);
  });

  it('sorts output by start', () => {
    const source = track([...click(2, 0.5, 0.5), ...click(14, 0.5, 0.5)]);
    const segments = zoomSegmentsForClip(clipById(createDemoProject(), 'clip-screen'), source, {
      wideGap: 0,
    });
    expect(segments.length).toBe(2);
    let previous = Number.NEGATIVE_INFINITY;
    for (const segment of segments) {
      expect(segment.start).toBeGreaterThan(previous);
      previous = segment.start;
    }
  });
});

describe('zoomSegmentsForClip options', () => {
  it('passes clusterGap through to the planner', () => {
    const source = track([...click(2, 0.5, 0.5), ...click(6, 0.5, 0.5)]);
    const clip = clipById(createDemoProject(), 'clip-screen');

    expect(zoomSegmentsForClip(clip, source, { clusterGap: 3, wideGap: 0 })).toHaveLength(2);
    expect(zoomSegmentsForClip(clip, source, { clusterGap: 5, wideGap: 0 })).toHaveLength(1);
  });

  it('honours min/max scale', () => {
    const clip = clipById(createDemoProject(), 'clip-screen');
    const single = track(click(2, 0.5, 0.5));
    const deep = onlySegment(
      zoomSegmentsForClip(clip, single, { minScale: 1.2, midScale: 1.3, maxScale: 1.4 }),
    );
    expect(deep.scale).toBeCloseTo(1.4, 5);

    const wide = track([...click(2, 0.15, 0.5), ...click(2.6, 0.85, 0.5)]);
    const shallow = onlySegment(
      zoomSegmentsForClip(clip, wide, { minScale: 1.2, midScale: 1.3, maxScale: 1.4 }),
    );
    expect(shallow.scale).toBeCloseTo(1.2, 5);
  });

  it('honours margin when picking a depth', () => {
    const clip = clipById(createDemoProject(), 'clip-screen');
    const source = track([...click(2, 0.25, 0.5), ...click(2.6, 0.75, 0.5)]);
    const tight = onlySegment(
      zoomSegmentsForClip(clip, source, { minScale: 1.2, midScale: 1.3, maxScale: 1.4 }),
    );
    const loose = onlySegment(
      zoomSegmentsForClip(clip, source, {
        minScale: 1.2,
        midScale: 1.3,
        maxScale: 1.4,
        margin: 0.4,
      }),
    );
    expect(tight.scale).toBeCloseTo(1.4, 5);
    expect(loose.scale).toBeCloseTo(1.2, 5);
  });

  it('applies ease and a default spotlight', () => {
    const clip = clipById(createDemoProject(), 'clip-screen');
    const segment = onlySegment(
      zoomSegmentsForClip(clip, track(click(2, 0.5, 0.5)), {
        ease: 'linear',
        spotlight: { dim: 0.7 },
      }),
    );

    expect(segment.ease).toBe('linear');
    expect(segment.spotlight).toEqual({ enabled: true, dim: 0.7, radius: 0.55, feather: 0.35 });
  });

  it('enables or disables the spotlight explicitly', () => {
    const clip = clipById(createDemoProject(), 'clip-screen');
    const source = track(click(2, 0.5, 0.5));

    expect(onlySegment(zoomSegmentsForClip(clip, source, { spotlight: true })).spotlight).toEqual({
      enabled: true,
      dim: 0.55,
      radius: 0.55,
      feather: 0.35,
    });
    expect(onlySegment(zoomSegmentsForClip(clip, source, { spotlight: false })).spotlight).toEqual({
      enabled: false,
      dim: 0.55,
      radius: 0.55,
      feather: 0.35,
    });
  });
});

describe('applyAutoZoomToProject', () => {
  it('appends generated blocks and keeps existing user zooms', () => {
    const project = { ...createDemoProject(), zooms: [userBlock] };
    const result = applyAutoZoomToProject(project, 'clip-screen', track(click(12, 0.6, 0.4)));

    expect(result.added).toBe(1);
    expect(result.project.zooms).toHaveLength(2);
    expect(result.project.zooms?.[0]).toEqual(userBlock);
    expect(result.project.zooms?.[1]?.start).toBeGreaterThan(userBlock.end);
  });

  it('does not mutate the input project', () => {
    const project = { ...createDemoProject(), zooms: [userBlock] };
    const before = structuredClone(project);
    applyAutoZoomToProject(project, 'clip-screen', track(click(12, 0.6, 0.4)));
    expect(project).toEqual(before);
  });

  it('is idempotent for the same telemetry and options', () => {
    const source = track(click(12, 0.6, 0.4));
    const first = applyAutoZoomToProject(createDemoProject(), 'clip-screen', source);
    const second = applyAutoZoomToProject(first.project, 'clip-screen', source);

    expect(first.added).toBe(1);
    expect(second.added).toBe(0);
    expect(second.project).toBe(first.project);
  });

  it('adds nothing and returns the same project when there are no clicks', () => {
    const project = createDemoProject();
    const result = applyAutoZoomToProject(
      project,
      'clip-screen',
      track([{ kind: 'move', t: 1, x: 0.4, y: 0.6 }]),
    );
    expect(result.added).toBe(0);
    expect(result.project).toBe(project);
  });

  it('adds zooms for two clips with separate timeline offsets', () => {
    const project = withClip(createDemoProject(), 'clip-webcam', { start: 40 });
    const source = track(click(2, 0.3, 0.4));
    const screen = applyAutoZoomToProject(project, 'clip-screen', source);
    const both = applyAutoZoomToProject(screen.project, 'clip-webcam', source);

    expect(both.added).toBe(1);
    expect(both.project.zooms).toHaveLength(2);
    const first = both.project.zooms?.[0];
    const second = both.project.zooms?.[1];
    if (!first || !second) throw new Error('missing zooms');
    expect(second.start - first.start).toBeCloseTo(40, 5);
    expect(first.id).not.toBe(second.id);
  });

  it('replaces only this clip auto blocks when asked', () => {
    const project = { ...createDemoProject(), zooms: [userBlock] };
    const source = track(click(12, 0.6, 0.4));
    const first = applyAutoZoomToProject(project, 'clip-screen', source, { replaceExisting: true });
    const second = applyAutoZoomToProject(first.project, 'clip-screen', source, {
      minScale: 1.5,
      midScale: 1.7,
      maxScale: 2,
      replaceExisting: true,
    });

    expect(first.added).toBe(1);
    expect(second.added).toBe(1);
    expect(second.project.zooms).toHaveLength(2);
    expect(second.project.zooms?.[0]).toEqual(userBlock);
    expect(second.project.zooms?.[1]?.scale).toBeCloseTo(2, 5);
  });

  it('does not remove another clip auto blocks when replacing', () => {
    const project = withClip(createDemoProject(), 'clip-webcam', { start: 40 });
    const source = track(click(2, 0.3, 0.4));
    const screen = applyAutoZoomToProject(project, 'clip-screen', source);
    const webcam = applyAutoZoomToProject(screen.project, 'clip-webcam', source);
    const replaced = applyAutoZoomToProject(webcam.project, 'clip-screen', source, {
      replaceExisting: true,
    });

    expect(replaced.project.zooms).toHaveLength(2);
    expect(replaced.project.zooms?.some((zoom) => zoom.start > 30)).toBe(true);
  });

  it('throws a readable error for an unknown clip', () => {
    expect(() =>
      applyAutoZoomToProject(createDemoProject(), 'nope', track(click(2, 0.5, 0.5))),
    ).toThrow(/unknown clip "nope"/);
  });
});
