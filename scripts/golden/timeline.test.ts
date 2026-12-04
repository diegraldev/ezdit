import { describe, test } from 'vitest';
import {
  addCaption,
  addZoom,
  createCaption,
  createZoomSegment,
  mergeCaption,
  moveCaption,
  moveClips,
  moveTrack,
  moveZoom,
  readTrackExtras,
  readZooms,
  removeCaption,
  removeClips,
  removeTrack,
  removeZoom,
  rippleDelete,
  setTrackExtras,
  splitCaption,
  splitClipsAtTime,
  splittableClipsAtTime,
  updateCaptionText,
  updateZoom,
} from '@/editor/timeline/pendingOps';
import { timelineSelection } from '@/editor/timeline/selection';
import { formatDuration, formatRulerTime, formatTimecode } from '@/editor/timeline/timecode';
import {
  anchoredScrollLeft,
  buildTicks,
  clampFade,
  clampPixelsPerSecond,
  clipIntersectsRange,
  collectSnapTargets,
  defaultTimelinePanelHeight,
  densityMetrics,
  findCrossfades,
  hitTestSegment,
  hitTestSegmentAtX,
  isRowVisible,
  layoutTracks,
  majorTickInterval,
  nearestGridTime,
  peaksFromMinMax,
  snapEdge,
  snapMove,
  snapTime,
  syntheticPeaks,
  timeAtCursor,
  timelineDensity,
  timelineWidth,
  timeToX,
  viewportNeedsRefresh,
  visibleTimeRange,
  xToTime,
} from '@/editor/timeline/timelineMath';
import { createDemoProject } from '@/state/schema';
import { makeClip, makeProject, makeTrack } from './fixtures';
import { golden } from './harness';

const demo = createDemoProject();
const twoClips = makeProject([
  makeTrack('track-screen', 'video', [
    makeClip('clip-a', { kind: 'screen', start: 0, duration: 10, mediaId: 'asset-a' }),
    makeClip('clip-b', { kind: 'screen', start: 10, duration: 10, mediaId: 'asset-b' }),
  ]),
]);
const captionsProject = makeProject(
  [makeTrack('track-screen', 'video', [makeClip('clip-a', { kind: 'screen' })])],
  [
    { id: 'cap-a', start: 0, end: 2, text: 'one two', words: [] },
    { id: 'cap-b', start: 2, end: 4, text: 'three four', words: [] },
  ],
);

describe('editor/timeline/timelineMath golden', () => {
  test('math', () => {
    const ticks = buildTicks(10, 70);
    const windowed = buildTicks(600, 480, { start: 120, end: 124 });
    const layout = layoutTracks(demo.tracks);
    const collapsed = layoutTracks(demo.tracks, 'normal', { effects: false, captions: false });
    const targets = collectSnapTargets(demo, new Set(), 3.5);
    golden('timeline-timelineMath', [
      {
        name: 'timeMapping',
        input: { times: [12.5, -3], pixelsPerSecond: [70, 1, 10_000, Number.NaN] },
        output: {
          timeToX: [timeToX(12.5, 70), timeToX(-3, 70)],
          xToTime: [xToTime(875, 70), xToTime(-3, 70)],
          clampPixelsPerSecond: [1, 10_000, Number.NaN].map(clampPixelsPerSecond),
          timelineWidth: [timelineWidth(1, 50), timelineWidth(60, 50)],
        },
      },
      {
        name: 'ruler',
        input: { duration: 10, pps: 70, window: { duration: 600, pps: 480, range: [120, 124] } },
        output: {
          majorTickInterval: [70, 200, 8].map(majorTickInterval),
          ticks,
          windowed,
        },
      },
      {
        name: 'layout',
        input: {
          tracks: 'demo',
          densities: ['normal', 'compact'],
          visible: ['default', 'collapsed'],
        },
        output: {
          layout,
          compact: layoutTracks(demo.tracks, 'compact', { effects: false, captions: false }),
          collapsed,
          densities: { normal: densityMetrics('normal'), compact: densityMetrics('compact') },
        },
      },
      {
        name: 'panelHeight',
        input: { viewport: 900, visibility: 'collapsed' },
        output: {
          normal: defaultTimelinePanelHeight(
            demo.tracks,
            'normal',
            { effects: false, captions: false },
            900,
          ),
          compact: defaultTimelinePanelHeight(
            demo.tracks,
            'compact',
            { effects: false, captions: false },
            800,
          ),
          short: defaultTimelinePanelHeight(demo.tracks, 'normal', {}, 480),
        },
      },
      {
        name: 'visibility',
        input: {
          rows: [
            [100, 50, 0, 200, 0],
            [400, 50, 0, 200, 0],
            [260, 50, 0, 200, 100],
          ],
        },
        output: {
          rows: [
            isRowVisible(100, 50, 0, 200, 0),
            isRowVisible(400, 50, 0, 200, 0),
            isRowVisible(260, 50, 0, 200, 100),
          ],
          density: [900, 860, 859, 800].map(timelineDensity),
          visibleRange: visibleTimeRange(0, 1000, 70),
          intersects: [
            clipIntersectsRange(0, 5, { start: 4, end: 6 }),
            clipIntersectsRange(0, 5, { start: 6, end: 8 }),
          ],
        },
      },
      {
        name: 'snapping',
        input: { time: 4.02, targets, threshold: 0.1, gridStep: 0.5 },
        output: {
          nearestGridTime: [nearestGridTime(4.02, 0.5), nearestGridTime(4.02, 0)],
          snapTime: snapTime(4.02, targets, 0.1),
          snapTimeGrid: snapTime(4.24, [], 0.1, 0.5),
          snapEdge: snapEdge(3.51, targets, 0.1),
          snapMove: snapMove(4.95, 2, targets, 0.1),
          snapMoveGrid: snapMove(4.95, 2, [], 0.1, 0.5),
          targets,
        },
      },
      {
        name: 'segments',
        input: {
          segments: [
            { id: 'a', start: 0, end: 2 },
            { id: 'b', start: 2, end: 4 },
          ],
        },
        output: {
          hits: [
            hitTestSegment(
              [
                { id: 'a', start: 0, end: 2 },
                { id: 'b', start: 2, end: 4 },
              ],
              1,
            ),
            hitTestSegment(
              [
                { id: 'a', start: 0, end: 2 },
                { id: 'b', start: 2, end: 4 },
              ],
              2,
            ),
            hitTestSegment([], 1),
          ],
          atX: hitTestSegmentAtX([{ id: 'a', start: 0, end: 2 }], 70, 70),
          viewportRefresh: [
            viewportNeedsRefresh(
              { scrollLeft: 0, scrollTop: 0, width: 1000, height: 300 },
              { scrollLeft: 50, scrollTop: 10, width: 1000, height: 300 },
            ),
            viewportNeedsRefresh(
              { scrollLeft: 0, scrollTop: 0, width: 1000, height: 300 },
              { scrollLeft: 200, scrollTop: 0, width: 1000, height: 300 },
            ),
          ],
          crossfades: findCrossfades([
            { ...makeClip('x', { kind: 'screen', start: 0, duration: 2 }), videoFadeOut: 0.5 },
            {
              ...makeClip('y', { kind: 'screen', start: 1.5, duration: 2 }),
              videoFadeIn: 0.5,
              crossfade: 0.5,
            },
          ]),
        },
      },
      {
        name: 'scrollAndFades',
        input: { timeAtCursor: 6, scrollLeft: 200, cursorOffset: 300, pps: 70 },
        output: {
          timeAtCursor: timeAtCursor(200, 300, 70),
          anchoredScrollLeft: anchoredScrollLeft(6, 140, 300),
          clampFade: [clampFade(3, 2, 0.5), clampFade(-1, 2), clampFade(Number.NaN, 2)],
        },
      },
      {
        name: 'peaks',
        input: { seed: 'clip-screen', count: 24, minMax: [0.2, 0.8, -0.9, 0.1, 0, 0.5] },
        output: {
          synthetic: syntheticPeaks('clip-screen', 24),
          fromMinMax: peaksFromMinMax([0.2, 0.8, -0.9, 0.1, 0, 0.5]),
        },
      },
    ]);
  });
});

describe('editor/timeline/pendingOps golden', () => {
  test('pending operations', () => {
    const withExtras = setTrackExtras(demo, 'track-screen', {
      solo: true,
      hidden: true,
      volume: 0.4,
    });
    const zoom = createZoomSegment('zoom-1', 2, 2.5);
    const withZoom = addZoom(demo, zoom);
    const movedZoom = moveZoom(withZoom, 'zoom-1', 3);
    const trimmedZoom = updateZoom(withZoom, 'zoom-1', {
      scale: 2.4,
      focus: { mode: 'fixed', x: 0.25, y: 0.75 },
    });
    const caption = createCaption('cap-1', 1, 2.5, 'Hello world');
    const withCaption = addCaption(demo, caption);
    golden('timeline-pendingOps', [
      {
        name: 'trackExtras',
        input: { trackId: 'track-screen', patch: { solo: true, hidden: true, volume: 0.4 } },
        output: {
          project: withExtras,
          read: readTrackExtras(
            withExtras.tracks.find((track) => track.id === 'track-screen') ??
              makeTrack('x', 'video', []),
          ),
        },
      },
      {
        name: 'moveClips',
        input: { moves: [{ clipId: 'clip-screen', trackId: 'track-webcam', start: 4 }] },
        output: moveClips(demo, [{ clipId: 'clip-screen', trackId: 'track-webcam', start: 4 }]),
      },
      {
        name: 'removeClips',
        input: { clipIds: ['clip-webcam'] },
        output: removeClips(demo, ['clip-webcam']),
      },
      {
        name: 'removeTrack',
        input: { trackId: 'track-webcam' },
        output: removeTrack(demo, 'track-webcam'),
      },
      {
        name: 'moveTrack',
        input: { trackId: 'track-system', delta: -1 },
        output: moveTrack(demo, 'track-system', -1),
      },
      {
        name: 'splitClipsAtTime',
        input: { time: 10, clipIds: ['clip-screen'] },
        output: {
          splittable: splittableClipsAtTime(demo, ['clip-screen'], 10),
          project: splitClipsAtTime(demo, ['clip-screen'], 10),
        },
      },
      {
        name: 'rippleDelete',
        input: { clipIds: ['clip-a'] },
        output: rippleDelete(twoClips, ['clip-a']),
      },
      {
        name: 'zooms',
        input: { zoom },
        output: {
          created: zoom,
          added: withZoom,
          moved: movedZoom,
          trimmed: trimmedZoom,
          read: readZooms(withZoom),
          removed: removeZoom(withZoom, 'zoom-1'),
        },
      },
      {
        name: 'captions',
        input: { caption },
        output: {
          created: caption,
          added: withCaption,
          edited: updateCaptionText(withCaption, 'cap-1', 'Hello brave world'),
          moved: moveCaption(withCaption, 'cap-1', 2),
          split: splitCaption(
            addCaption(twoClips, { ...caption, id: 'cap-s', start: 0, end: 4 }),
            'cap-s',
            2,
          ),
          removed: removeCaption(withCaption, 'cap-1'),
        },
      },
      {
        name: 'mergeCaption',
        input: { clipId: 'cap-a' },
        output: mergeCaption(captionsProject, 'cap-a'),
      },
    ]);
  });
});

describe('editor/timeline/selection golden', () => {
  test('selection store', () => {
    const events: unknown[] = [];
    let notifications = 0;
    const unsubscribe = timelineSelection.subscribe(() => {
      notifications += 1;
    });
    events.push({ action: 'subscribe' });
    timelineSelection.set({ type: 'zoom', id: 'zoom-1' });
    events.push({ action: 'set zoom', value: timelineSelection.get(), notifications });
    timelineSelection.set({ type: 'zoom', id: 'zoom-1' });
    events.push({ action: 'set same', value: timelineSelection.get(), notifications });
    timelineSelection.set({ type: 'caption', id: 'caption-1' });
    events.push({ action: 'set caption', value: timelineSelection.get(), notifications });
    unsubscribe();
    timelineSelection.set(null);
    events.push({
      action: 'set null after unsubscribe',
      value: timelineSelection.get(),
      notifications,
    });
    timelineSelection.set(null);
    golden('timeline-selection', [
      {
        name: 'selection store',
        input: ['zoom-1', 'zoom-1', 'caption-1', null, null],
        output: events,
      },
    ]);
  });
});

describe('editor/timeline/timecode golden', () => {
  test('formatting', () => {
    golden('timeline-timecode', [
      {
        name: 'formatTimecode',
        input: [
          [0, 60],
          [14.4, 60],
          [75, 30],
          [3761, 60],
          [1.999, 60],
          [-3, 60],
          [Number.NaN, 60],
          [1, 0],
          [1, Number.NaN],
        ],
        output: [
          formatTimecode(0, 60),
          formatTimecode(14.4, 60),
          formatTimecode(75, 30),
          formatTimecode(3761, 60),
          formatTimecode(1.999, 60),
          formatTimecode(-3, 60),
          formatTimecode(Number.NaN, 60),
          formatTimecode(1, 0),
          formatTimecode(1, Number.NaN),
        ],
      },
      {
        name: 'formatRulerTime',
        input: [[0], [75], [75.42, 1]],
        output: [formatRulerTime(0), formatRulerTime(75), formatRulerTime(75.42, 1)],
      },
      {
        name: 'formatDuration',
        input: [9.44, 75, 3600],
        output: [formatDuration(9.44), formatDuration(75), formatDuration(3600)],
      },
    ]);
  });
});
