import { describe, expect, it } from 'vitest';
import { baseName, formatBytes, formatDuration, isSupportedMediaFile, mediaKindFor } from './types';

describe('mediaKindFor', () => {
  it('reads MIME types first', () => {
    expect(mediaKindFor({ type: 'video/mp4', name: 'demo' })).toBe('video');
    expect(mediaKindFor({ type: 'image/webp', name: 'cover' })).toBe('image');
    expect(mediaKindFor({ type: 'audio/mpeg', name: 'voice' })).toBe('audio');
  });

  it('falls back to extensions when the browser omits the type', () => {
    expect(mediaKindFor({ type: '', name: 'Screen Recording.MOV' })).toBe('video');
    expect(mediaKindFor({ type: '', name: 'shot.png' })).toBe('image');
    expect(mediaKindFor({ type: '', name: 'take-02.m4a' })).toBe('audio');
  });

  it('rejects unrelated files', () => {
    expect(mediaKindFor({ type: 'application/pdf', name: 'notes.pdf' })).toBeNull();
    expect(isSupportedMediaFile({ type: '', name: 'README' })).toBe(false);
    expect(isSupportedMediaFile({ type: 'video/webm', name: 'x' })).toBe(true);
  });
});

describe('formatBytes', () => {
  it('formats readable sizes', () => {
    expect(formatBytes(0)).toBe('0 B');
    expect(formatBytes(512)).toBe('512 B');
    expect(formatBytes(1536)).toBe('1.5 KB');
    expect(formatBytes(12 * 1024 * 1024)).toBe('12 MB');
  });
});

describe('formatDuration', () => {
  it('formats minutes and hours', () => {
    expect(formatDuration(0)).toBe('0:00');
    expect(formatDuration(9.4)).toBe('0:09');
    expect(formatDuration(75)).toBe('1:15');
    expect(formatDuration(3725)).toBe('1:02:05');
    expect(formatDuration(Number.NaN)).toBeNull();
  });
});

describe('baseName', () => {
  it('drops only the final extension', () => {
    expect(baseName('demo.final.mp4')).toBe('demo.final');
    expect(baseName('no-extension')).toBe('no-extension');
  });
});
