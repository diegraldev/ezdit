/**
 * Keys overlay lane: layout and pure block edits.
 *
 * `timelineMath.ts` owns the track stack and is not edited here; the lane slots
 * under the captions lane through `keyLaneLayout`, which only adds height when
 * the project actually has keystroke blocks.
 */

import type { TrackLayout } from '@/editor/timeline/timelineMath';
import type { KeystrokeChip, KeystrokeKind, Project } from '@/state/schema';

/** Row height for non-empty blocks, matching the captions lane. */
export const KEYSTROKE_LANE_HEIGHT = 30;
/** Minimum block width the lane draws, in seconds. */
export const MIN_KEYSTROKE_DURATION = 0.15;

export interface KeyLaneLayout {
  /** Lane top in sequence pixels; `captionsTop + captionsHeight`. */
  top: number;
  /** 0 when the project has no keystroke blocks. */
  height: number;
  /** Sequence height including the optional lane. */
  totalHeight: number;
}

/** Add the Keys lane under captions without changing the shared track layout. */
export function keyLaneLayout(
  layout: Pick<TrackLayout, 'captionsTop' | 'captionsHeight' | 'totalHeight'>,
  blocks: readonly KeystrokeChip[] | undefined,
): KeyLaneLayout {
  const height = blocks && blocks.length > 0 ? KEYSTROKE_LANE_HEIGHT : 0;
  return {
    top: layout.captionsTop + layout.captionsHeight,
    height,
    totalHeight: layout.totalHeight + height,
  };
}

/** Blocks that intersect a visible time range (lane virtualization). */
export function visibleKeystrokes(
  blocks: readonly KeystrokeChip[],
  range: { start: number; end: number },
): KeystrokeChip[] {
  return blocks.filter((block) => block.end >= range.start && block.start <= range.end);
}

/** Sort and clamp a keystroke list after a manual edit. */
export function sortedKeystrokes(blocks: readonly KeystrokeChip[]): KeystrokeChip[] {
  return [...blocks].sort((a, b) => a.start - b.start);
}

export function createKeystrokeBlock(
  id: string,
  start: number,
  text = 'Enter',
  kind: KeystrokeKind = 'key',
): KeystrokeChip {
  const safeStart = Math.max(0, Number.isFinite(start) ? start : 0);
  return {
    id,
    start: safeStart,
    end: safeStart + 1,
    text: text.trim() || 'Enter',
    kind,
    keys: [text.trim() || 'Enter'],
    modifiers: { ctrl: false, shift: false, alt: false, meta: false },
    keyCount: 1,
  };
}

function withKeystrokes(project: Project, blocks: KeystrokeChip[]): Project {
  return { ...project, keystrokes: sortedKeystrokes(blocks), updatedAt: new Date().toISOString() };
}

export function addKeystrokeBlock(project: Project, block: KeystrokeChip): Project {
  return withKeystrokes(project, [...(project.keystrokes ?? []), block]);
}

export function removeKeystrokeBlock(project: Project, id: string): Project {
  const blocks = project.keystrokes ?? [];
  const next = blocks.filter((block) => block.id !== id);
  return next.length === blocks.length ? project : withKeystrokes(project, next);
}

export function moveKeystrokeBlock(project: Project, id: string, start: number): Project {
  const blocks = project.keystrokes ?? [];
  let changed = false;
  const next = blocks.map((block) => {
    if (block.id !== id) return block;
    const nextStart = Math.max(0, Number.isFinite(start) ? start : block.start);
    if (Math.abs(nextStart - block.start) < 1e-6) return block;
    changed = true;
    return { ...block, start: nextStart, end: nextStart + (block.end - block.start) };
  });
  return changed ? withKeystrokes(project, next) : project;
}

export function trimKeystrokeBlock(
  project: Project,
  id: string,
  edge: 'start' | 'end',
  time: number,
): Project {
  const blocks = project.keystrokes ?? [];
  let changed = false;
  const next = blocks.map((block) => {
    if (block.id !== id) return block;
    if (edge === 'start') {
      const start = Math.max(
        0,
        Math.min(Number.isFinite(time) ? time : block.start, block.end - MIN_KEYSTROKE_DURATION),
      );
      if (Math.abs(start - block.start) < 1e-6) return block;
      changed = true;
      return { ...block, start };
    }
    const end = Math.max(
      block.start + MIN_KEYSTROKE_DURATION,
      Number.isFinite(time) ? time : block.end,
    );
    if (Math.abs(end - block.end) < 1e-6) return block;
    changed = true;
    return { ...block, end };
  });
  return changed ? withKeystrokes(project, next) : project;
}

/** Rewrite the display text; `keys` mirrors the single label so exports stay deterministic. */
export function updateKeystrokeBlockText(project: Project, id: string, text: string): Project {
  const clean = text.replace(/\s+/g, ' ').trim();
  const blocks = project.keystrokes ?? [];
  let changed = false;
  const next = blocks.map((block) => {
    if (block.id !== id || block.text === clean || clean.length === 0) return block;
    changed = true;
    return { ...block, text: clean, keys: [clean] };
  });
  return changed ? withKeystrokes(project, next) : project;
}

/** Remove every generated block for one clip (regeneration replaces, never duplicates). */
export function removeKeystrokesForClip(project: Project, clipId: string): Project {
  const blocks = project.keystrokes ?? [];
  const next = blocks.filter((block) => !block.id.startsWith(`key-${clipId}-`));
  return next.length === blocks.length ? project : withKeystrokes(project, next);
}
