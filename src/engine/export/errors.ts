export type ExportErrorCode =
  | 'unsupported'
  | 'invalid-range'
  | 'decode-failed'
  | 'encode-failed'
  | 'storage-failed'
  | 'cancelled';

/**
 * Every export failure carries a code and a sentence that is safe to show in
 * the shell dialog. Unknown errors are wrapped so the UI never sees a stack.
 */
export class ExportError extends Error {
  readonly code: ExportErrorCode;

  constructor(code: ExportErrorCode, message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = 'ExportError';
    this.code = code;
  }
}

export function isAbortError(error: unknown): boolean {
  return (
    (error instanceof DOMException && error.name === 'AbortError') ||
    (error instanceof Error && error.name === 'AbortError')
  );
}

export function wrapExportError(
  error: unknown,
  code: ExportErrorCode,
  message: string,
): ExportError {
  if (error instanceof ExportError) return error;
  if (isAbortError(error))
    return new ExportError('cancelled', 'Export cancelled.', { cause: error });
  return new ExportError(code, message, { cause: error });
}
