import { describe, expect, it } from 'vitest';
import { createDemoProject } from '@/state/schema';
import { createBlurBlock } from './blur';
import { addBlurBlock, removeBlurBlock, setBlurBlocks, updateBlurBlock } from './blurOps';

function firstBlur(project: ReturnType<typeof createDemoProject>) {
  return project.blurs?.[0];
}

describe('setBlurBlocks', () => {
  it('adds the optional array without touching the version', () => {
    const project = createDemoProject();
    const block = createBlurBlock({ id: 'b1', start: 1 });
    const next = setBlurBlocks(project, [block]);
    expect(next.version).toBe(1);
    expect(next.blurs).toHaveLength(1);
    expect(firstBlur(next)?.id).toBe('b1');
    expect(next.tracks).toBe(project.tracks);
    expect(next.updatedAt).not.toBe(project.updatedAt);
  });

  it('sorts blocks by start', () => {
    const project = createDemoProject();
    const next = setBlurBlocks(project, [
      createBlurBlock({ id: 'late', start: 8 }),
      createBlurBlock({ id: 'early', start: 2 }),
    ]);
    expect(next.blurs?.map((block) => block.id)).toEqual(['early', 'late']);
  });

  it('returns the same project for an equivalent list', () => {
    const project = createDemoProject();
    const block = createBlurBlock({ id: 'b1', start: 1 });
    const once = setBlurBlocks(project, [block]);
    const twice = setBlurBlocks(
      once,
      (once.blurs ?? []).map((candidate) => ({ ...candidate })),
    );
    expect(twice).toBe(once);
  });

  it('normalizes malformed values', () => {
    const project = createDemoProject();
    const next = setBlurBlocks(project, [
      { ...createBlurBlock({ id: 'b1' }), start: Number.NaN, width: 0, x: 9 },
    ]);
    const block = firstBlur(next);
    expect(block?.start).toBe(0);
    expect(block?.width).toBeGreaterThan(0);
    expect(block?.x).toBe(1);
  });
});

describe('addBlurBlock', () => {
  it('appends and sorts', () => {
    let project = createDemoProject();
    project = addBlurBlock(project, createBlurBlock({ id: 'b2', start: 5 }));
    project = addBlurBlock(project, createBlurBlock({ id: 'b1', start: 1 }));
    expect(project.blurs?.map((block) => block.id)).toEqual(['b1', 'b2']);
  });

  it('replaces a block with the same id instead of duplicating it', () => {
    const project = addBlurBlock(createDemoProject(), createBlurBlock({ id: 'b1', start: 1 }));
    const next = addBlurBlock(project, createBlurBlock({ id: 'b1', start: 2, x: 0.1 }));
    expect(next.blurs).toHaveLength(1);
    const block = firstBlur(next);
    expect(block?.start).toBe(2);
    expect(block?.x).toBe(0.1);
  });
});

describe('updateBlurBlock', () => {
  it('patches a block and clamps the result', () => {
    const project = addBlurBlock(createDemoProject(), createBlurBlock({ id: 'b1' }));
    const next = updateBlurBlock(project, 'b1', { strength: 4, x: -1, width: 0.5 });
    const block = firstBlur(next);
    expect(block?.strength).toBe(1);
    expect(block?.x).toBe(0);
    expect(block?.width).toBe(0.5);
  });

  it('cannot change the id through a patch', () => {
    const project = addBlurBlock(createDemoProject(), createBlurBlock({ id: 'b1' }));
    const next = updateBlurBlock(project, 'b1', { id: 'other' });
    expect(next.blurs?.[0]?.id).toBe('b1');
  });

  it('ignores unknown ids and empty lists', () => {
    const project = createDemoProject();
    expect(updateBlurBlock(project, 'missing', { x: 0.1 })).toBe(project);
    const withBlock = addBlurBlock(project, createBlurBlock({ id: 'b1' }));
    expect(updateBlurBlock(withBlock, 'missing', { x: 0.1 })).toBe(withBlock);
  });

  it('returns the same project for a no-op patch', () => {
    const project = addBlurBlock(createDemoProject(), createBlurBlock({ id: 'b1' }));
    const block = firstBlur(project);
    if (!block) throw new Error('fixture missing blur');
    expect(updateBlurBlock(project, 'b1', { x: block.x })).toBe(project);
  });
});

describe('removeBlurBlock', () => {
  it('removes by id', () => {
    const project = addBlurBlock(createDemoProject(), createBlurBlock({ id: 'b1' }));
    const next = removeBlurBlock(project, 'b1');
    expect(next.blurs).toEqual([]);
    expect(next).not.toBe(project);
  });

  it('ignores unknown ids', () => {
    const project = createDemoProject();
    expect(removeBlurBlock(project, 'missing')).toBe(project);
  });
});
