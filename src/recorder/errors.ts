export type RecorderErrorCode =
  | 'unsupported'
  | 'permission-denied'
  | 'no-source'
  | 'device-busy'
  | 'capture-failed'
  | 'storage-failed'
  | 'cancelled'
  | 'unknown';

export class RecorderError extends Error {
  readonly code: RecorderErrorCode;

  constructor(code: RecorderErrorCode, message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = 'RecorderError';
    this.code = code;
  }
}

function errorName(cause: unknown): string {
  if (cause && typeof cause === 'object' && 'name' in cause) {
    const name = (cause as { name?: unknown }).name;
    return typeof name === 'string' ? name : '';
  }
  return '';
}

function errorMessage(cause: unknown): string {
  if (cause instanceof Error) return cause.message;
  if (cause && typeof cause === 'object' && 'message' in cause) {
    const message = (cause as { message?: unknown }).message;
    if (typeof message === 'string') return message;
  }
  return '';
}

/** Map a DOMException from getDisplayMedia/getUserMedia to something a person can act on. */
export function describeCaptureError(
  cause: unknown,
  fallback = 'Recording could not start.',
): { code: RecorderErrorCode; message: string } {
  switch (errorName(cause)) {
    case 'NotAllowedError':
      return {
        code: 'permission-denied',
        message: 'Screen capture was cancelled or blocked. Allow capture and try again.',
      };
    case 'SecurityError':
      return {
        code: 'permission-denied',
        message: 'This page is not allowed to capture the screen. Check the site permissions.',
      };
    case 'NotFoundError':
      return {
        code: 'no-source',
        message: 'No screen, window or tab was available to capture.',
      };
    case 'NotReadableError':
    case 'AbortError':
      return {
        code: 'device-busy',
        message: 'The capture source is busy in another app. Close it and try again.',
      };
    case 'OverconstrainedError':
      return {
        code: 'capture-failed',
        message: 'The selected device does not support the requested capture settings.',
      };
    case 'TypeError':
      return {
        code: 'capture-failed',
        message: 'This browser rejected the capture request. Try Chrome or Edge.',
      };
    default: {
      const detail = errorMessage(cause).trim();
      return {
        code: 'unknown',
        message: detail ? `${fallback} ${detail}` : fallback,
      };
    }
  }
}

export function deviceErrorMessage(kind: 'camera' | 'microphone', cause: unknown): string {
  const name = errorName(cause);
  if (name === 'NotAllowedError' || name === 'SecurityError') {
    return `The ${kind} is blocked. Allow access in the browser and try again.`;
  }
  if (name === 'NotFoundError' || name === 'OverconstrainedError') {
    return `No ${kind} was found. Pick another device or turn it off.`;
  }
  if (name === 'NotReadableError') {
    return `The ${kind} is in use by another app.`;
  }
  return `The ${kind} could not be started.`;
}

export function storageErrorMessage(cause: unknown): string {
  const detail = errorMessage(cause).trim();
  return detail
    ? `Local storage is full or unavailable (${detail}). The take is kept in memory.`
    : 'Local storage is full or unavailable. The take is kept in memory.';
}
