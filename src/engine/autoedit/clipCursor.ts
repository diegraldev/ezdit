/**
 * Map one clip's telemetry onto the project timeline.
 *
 * `CursorOverlay` samples in source-seconds inside a recording. The preview and the exporter both
 * need the same conversion (timeline time → source time) and the same "which screen clip owns the
 * cursor right now" decision, so they share this module instead of duplicating the arithmetic.
 * Sampling reuses a single output object: no allocation happens in a render loop.
 */

import { isClipActive, timelineToSource } from '@/engine/media/time';
import { clipAlphaAt } from '@/engine/render/layout';
import type { RenderCursor } from '@/engine/render/types';
import type { Clip, Project } from '@/state/schema';
import type { TelemetryTrack } from '../telemetry/types';
import { CursorOverlay, createCursorOverlaySample } from './cursorOverlay';
import type { CursorOverlaySample } from './types';

/** Theme default for `effects.cursorSize` (1 = the theme's own sprite size). */
export const DEFAULT_CURSOR_SIZE = 1;
/** Theme default for `effects.cursorIdleHide`, in seconds. */
export const DEFAULT_CURSOR_IDLE_HIDE = 1.5;

export interface ClipCursorAppearance {
  clipId: string;
  style?: Clip['effects']['cursorStyle'];
  size?: number;
  idleHide?: number;
}

/**
 * One clip/telemetry pair. Build it once per style/size/idle combination, then sample it for the
 * lifetime of the clip.
 */
export class ClipCursor {
  readonly clipId: string;
  readonly overlay: CursorOverlay;

  constructor(track: TelemetryTrack, appearance: ClipCursorAppearance) {
    this.clipId = appearance.clipId;
    this.overlay = new CursorOverlay(track, {
      clipId: appearance.clipId,
      style: appearance.style,
      size: appearance.size ?? DEFAULT_CURSOR_SIZE,
      idleHide: appearance.idleHide ?? DEFAULT_CURSOR_IDLE_HIDE,
    });
  }

  /** Source-media seconds for a timeline instant, respecting `clip.start` and `sourceIn`. */
  sourceTimeAt(clip: Clip, timelineTime: number): number {
    return timelineToSource(clip, timelineTime);
  }

  /** Sample in source seconds. Pass `out` in loops; `opacity` scales the idle/reveal alpha. */
  sampleSource(sourceTime: number, out?: CursorOverlaySample, opacity = 1): CursorOverlaySample {
    const sample = this.overlay.sample(sourceTime, out);
    const scale = Math.min(Math.max(opacity, 0), 1);
    if (scale < 1) sample.opacity *= scale;
    return sample;
  }

  /** Sample directly at a timeline instant. */
  sampleTimeline(
    clip: Clip,
    timelineTime: number,
    out?: CursorOverlaySample,
    opacity = 1,
  ): CursorOverlaySample {
    return this.sampleSource(this.sourceTimeAt(clip, timelineTime), out, opacity);
  }
}

/**
 * Resolve the cursor for one frame. Screen clips on upper tracks win; clips outside the playhead,
 * muted tracks, non-screen clips, clips with `effects.cursor` off and clips without telemetry never
 * draw. The returned object is reused between calls.
 */
export class ProjectCursorSampler {
  private readonly project: Project;
  private readonly cursors: ReadonlyMap<string, ClipCursor>;
  private readonly out: CursorOverlaySample = createCursorOverlaySample();

  constructor(project: Project, cursors: ReadonlyMap<string, ClipCursor>) {
    this.project = project;
    this.cursors = cursors;
  }

  sample(time: number): RenderCursor | null {
    const tracks = this.project.tracks;
    // Track order is top-most first, matching the compositor's scene order.
    for (let trackIndex = 0; trackIndex < tracks.length; trackIndex += 1) {
      const track = tracks[trackIndex];
      if (track?.kind !== 'video' || track.muted) continue;
      const clips = track.clips;
      for (let clipIndex = 0; clipIndex < clips.length; clipIndex += 1) {
        const clip = clips[clipIndex];
        if (clip?.kind !== 'screen' || !clip.effects.cursor) continue;
        const cursor = this.cursors.get(clip.id);
        if (!cursor) continue;
        const alpha = clipAlphaAt(track, clip, time);
        if (alpha <= 0) continue;
        return cursor.sampleTimeline(clip, time, this.out, alpha);
      }
    }
    return null;
  }

  /** True when the clip contributes at this instant (crossfades included). */
  isActive(clip: Clip, time: number): boolean {
    return isClipActive(clip, time);
  }
}

/** Convenience constructor for the preview and the exporter. */
export function createProjectCursorSampler(
  project: Project,
  cursors: ReadonlyMap<string, ClipCursor>,
): ProjectCursorSampler {
  return new ProjectCursorSampler(project, cursors);
}
