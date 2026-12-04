/**
 * Resolve every screen clip that has a telemetry file into a `ClipCursor`.
 *
 * Preview and export both call this before their frame loops, so they draw the same overlay from
 * the same storage record. Missing telemetry is normal and silently skips the clip.
 */

import { ClipCursor } from '@/engine/autoedit/clipCursor';
import { findClip, type Project } from '@/state/schema';
import {
  findTelemetryForClip,
  storageTelemetryLookup,
  type TelemetryLookup,
} from '@/storage/telemetry';

export interface LoadClipCursorsOptions {
  lookup?: TelemetryLookup;
  signal?: AbortSignal;
}

/** Identity of a screen clip's telemetry source, used to know when to re-read storage. */
export function telemetryKey(clipId: string, mediaId: string | undefined): string | null {
  return mediaId ? `${clipId}\u0000${mediaId}` : null;
}

/** Screen clips with a media id, deduplicated by clip id. No allocations in render loops. */
export function screenClipsWithMedia(project: Project): Array<{
  id: string;
  mediaId: string;
}> {
  const clips: Array<{ id: string; mediaId: string }> = [];
  for (const track of project.tracks) {
    for (const clip of track.clips) {
      if (clip.kind !== 'screen' || !clip.mediaId) continue;
      clips.push({ id: clip.id, mediaId: clip.mediaId });
    }
  }
  return clips;
}

/** Stable signature of the telemetry inputs; changes only when a screen clip's media changes. */
export function telemetrySignature(project: Project): string {
  return screenClipsWithMedia(project)
    .map((clip) => telemetryKey(clip.id, clip.mediaId) ?? '')
    .sort()
    .join('|');
}

export async function loadClipCursors(
  project: Project,
  options: LoadClipCursorsOptions = {},
): Promise<Map<string, ClipCursor>> {
  const lookup = options.lookup ?? storageTelemetryLookup;
  const signal = options.signal;
  const cursors = new Map<string, ClipCursor>();
  const clips = screenClipsWithMedia(project);

  await Promise.all(
    clips.map(async (entry) => {
      if (signal?.aborted) return;
      const track = await findTelemetryForClip(project, entry.id, lookup).catch(() => null);
      if (!track || signal?.aborted) return;
      const clip = findClip(project, entry.id);
      if (clip?.kind !== 'screen') return;
      cursors.set(
        clip.id,
        new ClipCursor(track, {
          clipId: clip.id,
          style: clip.effects.cursorStyle,
          size: clip.effects.cursorSize,
          idleHide: clip.effects.cursorIdleHide,
        }),
      );
    }),
  );
  return cursors;
}
