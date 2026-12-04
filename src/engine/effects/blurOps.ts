import type { BlurBlock, Project } from '@/state/schema';
import { createBlurBlock } from './blur';

function touch(project: Project): Project {
  return { ...project, updatedAt: new Date().toISOString() };
}

function sortBlocks(blocks: readonly BlurBlock[]): BlurBlock[] {
  return [...blocks].sort((a, b) => a.start - b.start);
}

function sameBlock(a: BlurBlock, b: BlurBlock): boolean {
  return (
    a.id === b.id &&
    a.start === b.start &&
    a.duration === b.duration &&
    a.x === b.x &&
    a.y === b.y &&
    a.width === b.width &&
    a.height === b.height &&
    a.rotation === b.rotation &&
    a.strength === b.strength &&
    a.feather === b.feather &&
    a.radius === b.radius &&
    a.follow === b.follow &&
    a.fade === b.fade
  );
}

function sameBlocks(a: readonly BlurBlock[], b: readonly BlurBlock[]): boolean {
  if (a.length !== b.length) return false;
  for (let index = 0; index < a.length; index += 1) {
    const left = a[index];
    const right = b[index];
    if (!left || !right || !sameBlock(left, right)) return false;
  }
  return true;
}

/**
 * Replace the ordered blur list. Values are normalized (finite, clamped) and
 * sorted by start so the renderer can walk it without extra validation.
 */
export function setBlurBlocks(project: Project, blocks: readonly BlurBlock[]): Project {
  const next = sortBlocks(blocks.map((block) => createBlurBlock(block)));
  if (sameBlocks(project.blurs ?? [], next)) return project;
  return touch({ ...project, blurs: next });
}

/** Add a block, or replace one that already has the same id. */
export function addBlurBlock(project: Project, block: BlurBlock): Project {
  const existing = project.blurs ?? [];
  const next = existing.some((candidate) => candidate.id === block.id)
    ? existing.map((candidate) => (candidate.id === block.id ? block : candidate))
    : [...existing, block];
  return setBlurBlocks(project, next);
}

/** Patch one block; unknown ids and no-op patches leave the project untouched. */
export function updateBlurBlock(project: Project, id: string, patch: Partial<BlurBlock>): Project {
  const blocks = project.blurs;
  if (!blocks || blocks.length === 0) return project;
  let changed = false;
  const next = blocks.map((block) => {
    if (block.id !== id) return block;
    const candidate = createBlurBlock({ ...block, ...patch, id: block.id });
    if (sameBlock(block, candidate)) return block;
    changed = true;
    return candidate;
  });
  if (!changed) return project;
  return setBlurBlocks(project, next);
}

/** Remove one block; unknown ids leave the project untouched. */
export function removeBlurBlock(project: Project, id: string): Project {
  const blocks = project.blurs;
  if (!blocks?.some((block) => block.id === id)) return project;
  return touch({ ...project, blurs: blocks.filter((block) => block.id !== id) });
}
