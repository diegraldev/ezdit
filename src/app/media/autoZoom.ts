/**
 * Bridge a finished recording's telemetry into the auto-zoom planner.
 *
 * The media library places the take first, then this pure step finds the screen clip by media id
 * and appends generated zoom blocks. Keeping it separate from React and storage makes the
 * "place + zooms in one undo entry" behavior testable.
 */

import { applyAutoZoomToProject } from '@/engine/autoedit/apply';
import type { TelemetryTrack } from '@/engine/telemetry/types';
import type { Project } from '@/state/schema';
import { findClipIdForMedia } from './placement';

export interface RecordingAutoZoomResult {
  project: Project;
  /** Number of zoom blocks generated for the screen clip. */
  added: number;
  /** `null` when the take has no screen clip on the timeline. */
  screenClipId: string | null;
}

/**
 * Add auto-zoom blocks for the screen clip whose `mediaId` matches the recorded screen asset.
 * Spotlight stays off so the take looks unchanged until the user opts in from the inspector.
 */
export function applyAutoZoomToRecording(
  project: Project,
  screenMediaId: string,
  telemetry: TelemetryTrack,
): RecordingAutoZoomResult {
  const screenClipId = findClipIdForMedia(project, screenMediaId);
  if (!screenClipId) return { project, added: 0, screenClipId: null };
  const applied = applyAutoZoomToProject(project, screenClipId, telemetry, { spotlight: false });
  return { ...applied, screenClipId };
}
