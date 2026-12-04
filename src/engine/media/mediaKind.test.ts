import { describe, expect, it } from 'vitest';
import { extensionOf, guessMediaKind, normalizeRotation } from './mediaKind';

describe('media kind', () => {
  it('prefers the MIME type', () => {
    expect(guessMediaKind({ name: 'clip.bin', type: 'video/mp4' })).toBe('video');
    expect(guessMediaKind({ name: 'clip.bin', type: 'audio/mpeg' })).toBe('audio');
    expect(guessMediaKind({ name: 'clip.bin', type: 'image/png' })).toBe('image');
  });

  it('falls back to the extension', () => {
    expect(guessMediaKind({ name: 'Demo.MOV', type: '' })).toBe('video');
    expect(guessMediaKind({ name: 'voice.m4a', type: '' })).toBe('audio');
    expect(guessMediaKind({ name: 'still.webp', type: '' })).toBe('image');
    expect(guessMediaKind({ name: 'notes.txt', type: '' })).toBeNull();
  });

  it('extracts extensions', () => {
    expect(extensionOf('a.b.MP4')).toBe('mp4');
    expect(extensionOf('README')).toBe('');
  });

  it('snaps rotation metadata', () => {
    expect(normalizeRotation(0)).toBe(0);
    expect(normalizeRotation(90)).toBe(90);
    expect(normalizeRotation(180)).toBe(180);
    expect(normalizeRotation(270)).toBe(270);
    expect(normalizeRotation(360)).toBe(0);
    expect(normalizeRotation(-90)).toBe(270);
    expect(normalizeRotation(95)).toBe(90);
  });
});
