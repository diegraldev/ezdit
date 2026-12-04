/** Mic-only voiceover helpers. Pure so the error copy is covered by Vitest. */

export const AUDIO_MIME_CANDIDATES = [
  'audio/webm;codecs=opus',
  'audio/webm',
  'audio/mp4',
  'audio/ogg;codecs=opus',
] as const;

/** First container the browser can record, or undefined to let MediaRecorder pick. */
export function pickAudioMimeType(
  isSupported: (mime: string) => boolean = (mime) =>
    typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported(mime),
): string | undefined {
  return AUDIO_MIME_CANDIDATES.find((mime) => isSupported(mime));
}

/** Turn a getUserMedia/MediaRecorder failure into copy a person can act on. */
export function describeMicError(error: unknown): string {
  if (error instanceof DOMException) {
    switch (error.name) {
      case 'NotAllowedError':
      case 'SecurityError':
        return 'Microphone access was blocked. Allow it in the browser site settings and try again.';
      case 'NotFoundError':
        return 'No microphone was found. Connect one and retry.';
      case 'NotReadableError':
        return 'The microphone is busy in another app. Close it and try again.';
      case 'OverconstrainedError':
        return 'This microphone does not support the requested settings.';
      case 'AbortError':
        return 'Recording was interrupted before it started.';
      default:
        return error.message || 'The microphone could not be started.';
    }
  }
  if (error instanceof Error && error.message) return error.message;
  return 'The microphone could not be started.';
}

/** `12.4` → `0:12`; kept here so the recorder UI and assets agree. */
export function formatRecordingTime(seconds: number): string {
  const safe = Number.isFinite(seconds) ? Math.max(0, seconds) : 0;
  const minutes = Math.floor(safe / 60);
  const secs = Math.floor(safe % 60);
  return `${minutes}:${String(secs).padStart(2, '0')}`;
}
