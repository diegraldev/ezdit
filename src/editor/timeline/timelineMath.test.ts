import { describe, expect, it } from 'vitest';
import { createTrack } from '@/state/factory';
import { createDemoProject } from '@/state/schema';
import {
  ADD_STRIP_HEIGHT,
  anchoredScrollLeft,
  BOTTOM_STRIP_HEIGHT,
  buildTicks,
  CAPTIONS_LANE_HEIGHT,
  clampFade,
  clampPixelsPerSecond,
  clipIntersectsRange,
  collectSnapTargets,
  DEFAULT_TIMELINE_HEIGHT,
  DIVIDER_HEIGHT,
  defaultTimelinePanelHeight,
  densityMetrics,
  EFFECTS_LANE_HEIGHT,
  findCrossfades,
  hitTestSegment,
  hitTestSegmentAtX,
  isRowVisible,
  LABEL_WIDTH,
  layoutTracks,
  majorTickInterval,
  nearestGridTime,
  peaksFromMinMax,
  RULER_HEIGHT,
  snapEdge,
  snapMove,
  snapTime,
  syntheticPeaks,
  TIMELINE_PANEL_MAX,
  TIMELINE_PANEL_MIN,
  TIMELINE_TOOLBAR_HEIGHT,
  TOP_STRIP_HEIGHT,
  TRACK_HEIGHT,
  timeAtCursor,
  timelineDensity,
  timelineVisibleSequenceHeight,
  timelineWidth,
  timeToX,
  viewportNeedsRefresh,
  visibleTimeRange,
  xToTime,
} from './timelineMath';

describe('time mapping', () => {
  it('converts seconds to pixels and back', () => {
    expect(timeToX(12.5, 70)).toBeCloseTo(875);
    expect(xToTime(875, 70)).toBeCloseTo(12.5);
    expect(timeToX(-3, 70)).toBe(0);
    expect(xToTime(-3, 70)).toBe(0);
  });

  it('clamps zoom to sensible bounds', () => {
    expect(clampPixelsPerSecond(1)).toBe(8);
    expect(clampPixelsPerSecond(10_000)).toBe(480);
    expect(clampPixelsPerSecond(Number.NaN)).toBe(70);
  });

  it('keeps the timeline wide enough for short projects', () => {
    expect(timelineWidth(1, 50)).toBe(640);
    expect(timelineWidth(60, 50)).toBe(3240);
  });
});

describe('ruler ticks', () => {
  it('picks a nice major interval for the zoom level', () => {
    expect(majorTickInterval(70)).toBe(2);
    expect(majorTickInterval(200)).toBe(0.5);
    expect(majorTickInterval(8)).toBe(10);
  });

  it('emits four minor ticks between majors and labels only majors', () => {
    const ticks = buildTicks(10, 70);
    const majors = ticks.filter((tick) => tick.major);
    expect(majors.length).toBeGreaterThanOrEqual(5);
    expect(majors[0]?.label).toBe('0:00');
    expect(majors[1]?.label).toBe('0:02');
    expect(ticks.filter((tick) => !tick.major).every((tick) => tick.label === undefined)).toBe(
      true,
    );
  });

  it('only builds ticks inside the visible window plus overscan', () => {
    const windowed = buildTicks(600, 480, { start: 120, end: 124 });
    expect(windowed.length).toBeGreaterThan(0);
    expect(windowed.length).toBeLessThan(120);
    expect(windowed[0]?.time).toBeLessThanOrEqual(120);
    expect(windowed.at(-1)?.time).toBeGreaterThanOrEqual(124);
    expect(buildTicks(10, 70).length).toBeLessThanOrEqual(50);
  });
});

describe('layout', () => {
  it('stacks effects, video, divider, audio and captions in order', () => {
    const project = createDemoProject();
    const layout = layoutTracks(project.tracks);
    expect(layout.rows.map((row) => row.kind)).toEqual(['video', 'video', 'audio', 'audio']);
    expect(layout.effectsTop).toBe(0);
    expect(layout.effectsCollapsed).toBe(false);
    expect(layout.videoStripTop).toBe(EFFECTS_LANE_HEIGHT);
    expect(layout.rows[0]?.top).toBe(EFFECTS_LANE_HEIGHT + TOP_STRIP_HEIGHT);
    expect(layout.rows[1]?.top).toBe(EFFECTS_LANE_HEIGHT + TOP_STRIP_HEIGHT + TRACK_HEIGHT.video);
    expect(layout.dividerTop).toBe(EFFECTS_LANE_HEIGHT + TOP_STRIP_HEIGHT + TRACK_HEIGHT.video * 2);
    expect(layout.audioTop).toBe(layout.dividerTop + DIVIDER_HEIGHT);
    expect(layout.rows[2]?.top).toBe(layout.audioTop);
    expect(layout.rows[3]?.top).toBe(layout.audioTop + TRACK_HEIGHT.audio);
    expect(layout.bottomTop).toBe(layout.audioTop + TRACK_HEIGHT.audio * 2);
    expect(layout.captionsTop).toBe(layout.bottomTop + BOTTOM_STRIP_HEIGHT);
    expect(layout.totalHeight).toBe(layout.captionsTop + CAPTIONS_LANE_HEIGHT);
  });

  it('collapses empty effects and captions lanes to a 24px add strip', () => {
    const project = createDemoProject();
    const layout = layoutTracks(project.tracks, 'normal', {
      effects: false,
      captions: false,
    });
    expect(layout.effectsCollapsed).toBe(true);
    expect(layout.captionsCollapsed).toBe(true);
    expect(layout.effectsHeight).toBe(ADD_STRIP_HEIGHT);
    expect(layout.captionsHeight).toBe(ADD_STRIP_HEIGHT);
    expect(layout.rows[0]?.top).toBe(ADD_STRIP_HEIGHT + TOP_STRIP_HEIGHT);
    expect(layout.totalHeight).toBe(
      ADD_STRIP_HEIGHT +
        TOP_STRIP_HEIGHT +
        TRACK_HEIGHT.video * 2 +
        DIVIDER_HEIGHT +
        TRACK_HEIGHT.audio * 2 +
        BOTTOM_STRIP_HEIGHT +
        ADD_STRIP_HEIGHT,
    );
  });

  it('fits the default four tracks in a 304px panel at both densities', () => {
    expect(DEFAULT_TIMELINE_HEIGHT).toBe(304);
    expect(timelineVisibleSequenceHeight(DEFAULT_TIMELINE_HEIGHT)).toBe(
      DEFAULT_TIMELINE_HEIGHT - TIMELINE_TOOLBAR_HEIGHT - RULER_HEIGHT,
    );
    for (const density of ['normal', 'compact'] as const) {
      const layout = layoutTracks(createDemoProject().tracks, density, {
        effects: false,
        captions: false,
      });
      const lastRow = layout.rows.at(-1);
      expect(lastRow?.kind).toBe('audio');
      if (!lastRow) throw new Error('missing audio row');
      expect(lastRow.top + lastRow.height).toBeLessThanOrEqual(
        timelineVisibleSequenceHeight(DEFAULT_TIMELINE_HEIGHT),
      );
    }
  });

  it('only reports rows inside the vertical window plus overscan', () => {
    expect(isRowVisible(100, 50, 0, 200, 0)).toBe(true);
    expect(isRowVisible(400, 50, 0, 200, 0)).toBe(false);
    expect(isRowVisible(260, 50, 0, 200, 100)).toBe(true);
  });
});

describe('default panel height', () => {
  it('shows the full sample sequence, including the caption strip, at 900px', () => {
    const project = createDemoProject();
    const visibility = { effects: false, captions: false } as const;
    const height = defaultTimelinePanelHeight(project.tracks, 'normal', visibility, 900);
    const layout = layoutTracks(project.tracks, 'normal', visibility);
    expect(height).toBe(342);
    expect(timelineVisibleSequenceHeight(height)).toBeGreaterThanOrEqual(layout.totalHeight);
  });

  it('uses the compact metrics on shorter screens', () => {
    const project = createDemoProject();
    const height = defaultTimelinePanelHeight(
      project.tracks,
      'compact',
      { effects: false, captions: false },
      800,
    );
    expect(height).toBe(318);
  });

  it('caps the panel so the stage keeps room, and never exceeds its bounds', () => {
    const project = createDemoProject();
    expect(defaultTimelinePanelHeight(project.tracks, 'normal', {}, 480)).toBe(240);
    const many = Array.from({ length: 12 }, (_, index) =>
      createTrack('video', index + 1, `video-${index}`),
    );
    expect(defaultTimelinePanelHeight(many, 'normal', {}, 1200)).toBe(TIMELINE_PANEL_MAX);
    expect(defaultTimelinePanelHeight(many, 'normal', {}, 400)).toBe(TIMELINE_PANEL_MIN);
  });
});

describe('density', () => {
  it('switches to compact below 860px of viewport height', () => {
    expect(timelineDensity(900)).toBe('normal');
    expect(timelineDensity(860)).toBe('normal');
    expect(timelineDensity(859)).toBe('compact');
    expect(timelineDensity(800)).toBe('compact');
    expect(timelineDensity(Number.NaN)).toBe('normal');
  });

  it('shrinks tracks and section strips in compact mode', () => {
    expect(densityMetrics('normal').trackHeight).toEqual({ video: 48, audio: 38 });
    expect(densityMetrics('compact').trackHeight).toEqual({ video: 42, audio: 34 });
    expect(densityMetrics('compact').topStrip).toBe(18);
    expect(densityMetrics('compact').bottomStrip).toBe(16);
  });

  it('uses the compact rows in layoutTracks', () => {
    const layout = layoutTracks(createDemoProject().tracks, 'compact');
    expect(layout.rows[0]?.height).toBe(42);
    expect(layout.rows[2]?.height).toBe(34);
    expect(layout.dividerTop).toBe(EFFECTS_LANE_HEIGHT + 18 + 42 * 2);
  });
});

describe('virtualization', () => {
  it('maps the horizontal viewport to a time range with overscan', () => {
    const range = visibleTimeRange(500, 800, 70, LABEL_WIDTH, 0);
    expect(range.start).toBeCloseTo((500 - LABEL_WIDTH) / 70);
    expect(range.end).toBeCloseTo((500 + 800 - LABEL_WIDTH) / 70);
  });

  it('renders everything before the first layout pass', () => {
    const range = visibleTimeRange(0, 0, 70, LABEL_WIDTH);
    expect(range.start).toBe(0);
    expect(range.end).toBe(Number.POSITIVE_INFINITY);
  });

  it('tests clip/range intersection', () => {
    const range = { start: 10, end: 20 };
    expect(clipIntersectsRange(5, 6, range)).toBe(true);
    expect(clipIntersectsRange(1, 3, range)).toBe(false);
    expect(clipIntersectsRange(20, 5, range)).toBe(true);
  });

  it('only asks React to refresh once scrolling exposes the overscan', () => {
    const base = { scrollLeft: 0, scrollTop: 0, width: 1000, height: 400 };
    expect(viewportNeedsRefresh(base, { ...base, scrollLeft: 20 })).toBe(false);
    expect(viewportNeedsRefresh(base, { ...base, scrollLeft: 200 })).toBe(true);
    expect(viewportNeedsRefresh(base, { ...base, scrollTop: 200 })).toBe(true);
    expect(viewportNeedsRefresh(base, { ...base, width: 900 })).toBe(true);
  });
});

describe('lane hit testing', () => {
  const segments = [
    { id: 'first', start: 0, end: 2 },
    { id: 'second', start: 2, end: 4 },
  ];

  it('finds captions and zooms under a time or an x offset', () => {
    expect(hitTestSegment(segments, 0.5)).toBe('first');
    expect(hitTestSegment(segments, 2)).toBe('second');
    expect(hitTestSegment(segments, 4)).toBeNull();
    expect(hitTestSegment(segments, -1)).toBeNull();
    expect(hitTestSegmentAtX(segments, 2.5 * 70, 70)).toBe('second');
  });

  it('prefers the last painted block when ranges overlap', () => {
    const overlapping = [...segments, { id: 'top', start: 1, end: 3 }];
    expect(hitTestSegment(overlapping, 1.5)).toBe('top');
  });
});

describe('snapping', () => {
  const targets = [
    { time: 4, kind: 'clip-start' as const },
    { time: 10, kind: 'playhead' as const },
  ];

  it('snaps to the nearest target inside the threshold', () => {
    expect(snapTime(9.96, targets, 0.08).time).toBe(10);
    expect(snapTime(9.8, targets, 0.08).time).toBe(9.8);
  });

  it('snaps a moving clip by either edge', () => {
    const byStart = snapMove(4.01, 3, targets, 0.08);
    expect(byStart.start).toBe(4);
    expect(byStart.guide).toBe(4);

    const byEnd = snapMove(6.95, 3, targets, 0.08);
    expect(byEnd.start).toBeCloseTo(7);
    expect(byEnd.guide).toBe(10);
  });

  it('never snaps a clip to a negative start', () => {
    expect(snapMove(-0.02, 3, [{ time: 0, kind: 'timeline-start' }], 0.1).start).toBe(0);
  });

  it('snaps to the background grid without a clip target', () => {
    expect(nearestGridTime(4.94, 1)).toBe(5);
    expect(nearestGridTime(4.2, 0)).toBeNull();
    expect(snapTime(4.94, [], 0.1, 1)).toEqual({ time: 5, target: { time: 5, kind: 'grid' } });
    expect(snapEdge(4.94, [], 0.1, 1).target?.kind).toBe('grid');

    const snapped = snapMove(4.96, 2.2, [], 0.1, 1);
    expect(snapped.start).toBe(5);
    expect(snapped.guide).toBe(5);

    const byEnd = snapMove(6.7, 2.2, [], 0.1, 1);
    expect(byEnd.start).toBeCloseTo(6.8);
    expect(byEnd.guide).toBe(9);
  });

  it('collects clip edges and the playhead but skips dragged clips', () => {
    const project = createDemoProject();
    const collected = collectSnapTargets(project, new Set(['clip-screen']), 8);
    expect(collected.some((target) => target.kind === 'playhead' && target.time === 8)).toBe(true);
    expect(
      collected.some((target) => target.kind === 'clip-start' && target.clipId === 'clip-screen'),
    ).toBe(false);
    expect(
      collected.some((target) => target.kind === 'clip-start' && target.clipId === 'clip-webcam'),
    ).toBe(true);
  });
});

describe('crossfades', () => {
  it('finds adjacent clips on a track', () => {
    const project = createDemoProject();
    const screen = project.tracks.find((track) => track.id === 'track-screen')?.clips.at(0);
    if (!screen) throw new Error('missing demo clip');
    const next = { ...screen, id: 'next', start: screen.duration };
    const marks = findCrossfades([screen, next]);
    expect(marks).toHaveLength(1);
    expect(marks[0]?.time).toBeCloseTo(screen.duration);

    const apart = { ...next, start: screen.duration + 1 };
    expect(findCrossfades([screen, apart])).toHaveLength(0);
    expect(findCrossfades([screen, { ...next, start: screen.duration + 0.02 }])).toHaveLength(1);

    const overlapping = {
      ...next,
      start: screen.duration - 0.4,
      crossfade: 0.4,
    };
    const overlapMarks = findCrossfades([screen, overlapping]);
    expect(overlapMarks[0]?.crossfade).toBe(0.4);
    expect(overlapMarks[0]?.time).toBeCloseTo(screen.duration - 0.2);
  });
});

describe('zoom anchoring', () => {
  it('keeps the time under the cursor fixed', () => {
    const scrollLeft = 640;
    const cursor = 300;
    const before = timeAtCursor(scrollLeft, cursor, 70);
    const next = 140;
    const newScroll = anchoredScrollLeft(before, next, cursor, LABEL_WIDTH);
    expect(timeAtCursor(newScroll, cursor, next, LABEL_WIDTH)).toBeCloseTo(before);
  });
});

describe('fades', () => {
  it('clamps fades to the remaining duration', () => {
    expect(clampFade(5, 10)).toBe(5);
    expect(clampFade(-2, 10)).toBe(0);
    expect(clampFade(8, 10, 4)).toBe(6);
    expect(clampFade(Number.NaN, 10)).toBe(0);
  });
});

describe('synthetic peaks', () => {
  it('is deterministic and normalised', () => {
    const a = syntheticPeaks('clip-mic', 32);
    const b = syntheticPeaks('clip-mic', 32);
    expect(a).toEqual(b);
    expect(a).toHaveLength(32);
    expect(a.every((value) => value >= 0 && value <= 1)).toBe(true);
    expect(syntheticPeaks('clip-mic', 32)).not.toEqual(syntheticPeaks('clip-other', 32));
  });

  it('converts WS-2 min/max pairs into positive amplitudes', () => {
    const peaks = peaksFromMinMax(new Float32Array([-0.2, 0.4, -0.9, 0.1, 0, 0]));
    expect(peaks).toHaveLength(3);
    expect(peaks[0]).toBeCloseTo(0.4);
    expect(peaks[1]).toBeCloseTo(0.9);
    expect(peaks[2]).toBe(0);
    expect(peaksFromMinMax([])).toEqual([]);
  });
});
