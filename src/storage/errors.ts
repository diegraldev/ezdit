/**
 * User-facing storage failures. Browser exceptions (QuotaExceededError, NotAllowedError, ...)
 * are translated once here so every surface shows the same actionable sentence.
 */
export class StorageError extends Error {
  readonly userMessage: string;

  constructor(userMessage: string, options?: { cause?: unknown }) {
    super(userMessage, options);
    this.name = 'StorageError';
    this.userMessage = userMessage;
  }
}

function errorName(error: unknown): string {
  if (error instanceof DOMException) return error.name;
  if (error instanceof Error) return error.name;
  if (typeof error === 'object' && error !== null && 'name' in error) {
    const name = (error as { name?: unknown }).name;
    if (typeof name === 'string') return name;
  }
  return '';
}

/** Map an arbitrary rejection to one short, human message. */
export function storageErrorMessage(error: unknown): string {
  if (error instanceof StorageError) return error.userMessage;

  switch (errorName(error)) {
    case 'QuotaExceededError':
      return 'There is not enough space left in this browser. Delete a project or free up disk space, then try again.';
    case 'NotAllowedError':
    case 'SecurityError':
      return 'This browser blocked local storage for ezdit. Allow site storage, then try again.';
    case 'NotFoundError':
      return 'That media file is no longer in this browser’s storage. Re-import it or record again.';
    case 'AbortError':
      return 'Saving was cancelled before it finished. Try again.';
    case 'InvalidStateError':
      return 'The local database is busy. Reload the page and try again.';
    case 'InvalidModificationError':
      return 'That file is still being written. Wait a moment, then try again.';
    default:
      return error instanceof Error && error.message.length > 0
        ? error.message
        : 'Saving failed. Reload the page and try again.';
  }
}

export function toStorageError(
  error: unknown,
  fallback = 'Saving failed. Reload the page and try again.',
): StorageError {
  if (error instanceof StorageError) return error;
  const message = storageErrorMessage(error);
  return new StorageError(message || fallback, { cause: error });
}
