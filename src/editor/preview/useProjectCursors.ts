/**
 * Keep the preview's screen-clip cursors in sync with the project.
 *
 * Telemetry is re-read only when a screen clip's media changes. Appearance changes (style, size,
 * idle hide) rebuild the cheap overlay; clip timing changes only rebuild the sampler, so dragging
 * a clip never touches storage or the spring path.
 */

import { type RefObject, useCallback, useEffect, useRef } from 'react';
import { telemetryKey, telemetrySignature } from '@/app/cursor/loadCursors';
import { ClipCursor, ProjectCursorSampler } from '@/engine/autoedit/clipCursor';
import type { TelemetryTrack } from '@/engine/telemetry/types';
import type { Clip, Project } from '@/state/schema';
import {
  findTelemetryForClip,
  storageTelemetryLookup,
  type TelemetryLookup,
} from '@/storage/telemetry';

interface CachedCursor {
  key: string;
  cursor: ClipCursor;
}

function appearanceKey(clip: Clip): string {
  return [
    clip.mediaId ?? '',
    clip.effects.cursorStyle ?? '',
    clip.effects.cursorSize ?? '',
    clip.effects.cursorIdleHide ?? '',
  ].join('|');
}

function screenClips(project: Project): Clip[] {
  const clips: Clip[] = [];
  for (const track of project.tracks) {
    for (const clip of track.clips) {
      if (clip.kind === 'screen' && clip.mediaId) clips.push(clip);
    }
  }
  return clips;
}

export function useProjectCursors(
  project: Project,
  lookup: TelemetryLookup = storageTelemetryLookup,
): RefObject<ProjectCursorSampler | null> {
  const projectRef = useRef(project);
  projectRef.current = project;
  const tracksRef = useRef<Map<string, TelemetryTrack>>(new Map());
  const cacheRef = useRef<Map<string, CachedCursor>>(new Map());
  const samplerRef = useRef<ProjectCursorSampler | null>(null);
  const signature = telemetrySignature(project);

  const rebuild = useCallback((current: Project) => {
    const tracks = tracksRef.current;
    const cache = cacheRef.current;
    const cursors = new Map<string, ClipCursor>();
    const seen = new Set<string>();

    for (const clip of screenClips(current)) {
      const key = telemetryKey(clip.id, clip.mediaId);
      if (!key) continue;
      const track = tracks.get(key);
      if (!track) continue;
      const appearance = appearanceKey(clip);
      const cached = cache.get(clip.id);
      const cursor =
        cached && cached.key === appearance
          ? cached.cursor
          : new ClipCursor(track, {
              clipId: clip.id,
              style: clip.effects.cursorStyle,
              size: clip.effects.cursorSize,
              idleHide: clip.effects.cursorIdleHide,
            });
      cache.set(clip.id, { key: appearance, cursor });
      seen.add(clip.id);
      cursors.set(clip.id, cursor);
    }

    for (const clipId of cache.keys()) {
      if (!seen.has(clipId)) cache.delete(clipId);
    }

    samplerRef.current = new ProjectCursorSampler(current, cursors);
  }, []);

  // Re-read telemetry only when a screen clip's media id set changes.
  useEffect(() => {
    let cancelled = false;
    const current = projectRef.current;
    if (!signature) {
      tracksRef.current = new Map();
      rebuild(current);
      return;
    }
    const clips = screenClips(current);
    const tracks = new Map<string, TelemetryTrack>();

    void Promise.all(
      clips.map(async (clip) => {
        const key = telemetryKey(clip.id, clip.mediaId);
        if (!key) return;
        const track = await findTelemetryForClip(current, clip.id, lookup).catch(() => null);
        if (track) tracks.set(key, track);
      }),
    ).then(() => {
      if (cancelled) return;
      tracksRef.current = tracks;
      rebuild(projectRef.current);
    });

    return () => {
      cancelled = true;
    };
  }, [signature, lookup, rebuild]);

  // The sampler holds the document, so it must follow every edit (trim, move, mute, toggle).
  useEffect(() => {
    rebuild(project);
  }, [project, rebuild]);

  return samplerRef;
}
