import { describe, expect, it } from 'vitest';
import { formatProjectUpdated } from './format';

const NOW = Date.parse('2026-12-03T18:00:00.000Z');

describe('formatProjectUpdated', () => {
  it('labels edits from the last minute', () => {
    expect(formatProjectUpdated('2026-12-03T17:59:40.000Z', NOW)).toBe('Just now');
  });

  it('counts minutes and hours', () => {
    expect(formatProjectUpdated('2026-12-03T17:56:00.000Z', NOW)).toBe('4m ago');
    expect(formatProjectUpdated('2026-12-03T15:00:00.000Z', NOW)).toBe('3h ago');
  });

  it('counts days inside the last week', () => {
    expect(formatProjectUpdated('2026-11-29T18:00:00.000Z', NOW)).toBe('4d ago');
  });

  it('uses a calendar date for older projects', () => {
    expect(formatProjectUpdated('2026-06-15T12:00:00.000Z', NOW)).toBe('Jun 15');
    expect(formatProjectUpdated('2025-06-15T12:00:00.000Z', NOW)).toBe('Jun 15, 2025');
  });

  it('handles damaged timestamps', () => {
    expect(formatProjectUpdated('not-a-date', NOW)).toBe('Unknown');
  });
});
