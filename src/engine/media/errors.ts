export type MediaErrorCode =
  | 'unsupported'
  | 'unsupported-codec'
  | 'no-video'
  | 'no-audio'
  | 'not-found'
  | 'decode-failed'
  | 'cancelled';

/**
 * Every failure the media engine can produce carries a user-readable message so
 * the shell can surface it verbatim in the media bin.
 */
export class MediaError extends Error {
  readonly code: MediaErrorCode;

  constructor(code: MediaErrorCode, message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = 'MediaError';
    this.code = code;
  }
}

export function wrapMediaError(error: unknown, code: MediaErrorCode, message: string): MediaError {
  if (error instanceof MediaError) return error;
  return new MediaError(code, message, { cause: error });
}
