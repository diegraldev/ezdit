/**
 * Public surface of the timeline workstream.
 *
 * - `Timeline` renders the editor timeline.
 * - `timelineSelection` / `useTimelineSelection` expose the selected clip,
 *   zoom segment or caption to the inspector and preview.
 * - The media types are the contract WS-2 fills in for filmstrips/waveforms.
 */

export type {
  FilmstripData,
  FilmstripFrame,
  TimelineMediaSource,
  TimelineProps,
  WaveformData,
} from './media';
export {
  filmstripFrameUrl,
  fromEngineFilmstrip,
  fromEngineWaveform,
} from './media';
export type {
  ZoomFocus,
  ZoomPatch,
  ZoomSegment,
  ZoomSpotlight,
} from './pendingOps';
export {
  type TimelineSelection,
  timelineSelection,
  useTimelineSelection,
} from './selection';
export { Timeline } from './Timeline';
