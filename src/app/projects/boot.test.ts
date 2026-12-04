import { describe, expect, it } from 'vitest';
import { orderProjectsForBoot } from './boot';

const PROJECTS = [{ id: 'newest' }, { id: 'middle' }, { id: 'oldest' }];

describe('orderProjectsForBoot', () => {
  it('keeps the library order when there is no last project', () => {
    expect(orderProjectsForBoot(PROJECTS, null).map((project) => project.id)).toEqual([
      'newest',
      'middle',
      'oldest',
    ]);
  });

  it('tries the last-opened project first', () => {
    expect(orderProjectsForBoot(PROJECTS, 'middle').map((project) => project.id)).toEqual([
      'middle',
      'newest',
      'oldest',
    ]);
  });

  it('falls back to the library order when the hint is stale', () => {
    expect(orderProjectsForBoot(PROJECTS, 'deleted').map((project) => project.id)).toEqual([
      'newest',
      'middle',
      'oldest',
    ]);
  });

  it('does not mutate the input order', () => {
    const input = [...PROJECTS];
    orderProjectsForBoot(input, 'middle');
    expect(input.map((project) => project.id)).toEqual(['newest', 'middle', 'oldest']);
  });
});
