import { describe, expect, it } from 'vitest';
import { extensionForMime, pickRecorderMimeType } from './mime';

describe('pickRecorderMimeType', () => {
  it('prefers vp9 for video sources', () => {
    const supported = new Set(['video/webm;codecs=vp9', 'video/webm']);
    expect(pickRecorderMimeType('screen', (mime) => supported.has(mime))).toEqual({
      mimeType: 'video/webm;codecs=vp9',
      extension: 'webm',
    });
  });

  it('falls back in order and then lets the browser decide', () => {
    expect(pickRecorderMimeType('webcam', (mime) => mime.startsWith('video/mp4'))).toEqual({
      mimeType: 'video/mp4;codecs=avc1.42E01E',
      extension: 'mp4',
    });
    expect(pickRecorderMimeType('screen', () => false)).toBeNull();
  });

  it('only offers audio containers for audio sources', () => {
    expect(pickRecorderMimeType('mic', (mime) => mime === 'audio/webm;codecs=opus')).toEqual({
      mimeType: 'audio/webm;codecs=opus',
      extension: 'webm',
    });
    expect(pickRecorderMimeType('systemAudio', (mime) => mime.startsWith('audio/'))).toEqual({
      mimeType: 'audio/webm;codecs=opus',
      extension: 'webm',
    });
  });
});

describe('extensionForMime', () => {
  it('derives a sensible file extension', () => {
    expect(extensionForMime('video/webm;codecs=vp9')).toBe('webm');
    expect(extensionForMime('video/mp4')).toBe('mp4');
    expect(extensionForMime('video/x-matroska;codecs=avc1')).toBe('mkv');
    expect(extensionForMime('audio/ogg;codecs=opus')).toBe('ogg');
  });
});
