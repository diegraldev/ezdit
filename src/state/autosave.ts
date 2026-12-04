import type { Project } from './schema';

export type SaveStatus = 'idle' | 'saving' | 'saved' | 'error';

export interface AutosaveOptions {
  /** Persist one snapshot. Rejections are reported through `onStatus`. */
  save: (project: Project) => Promise<void>;
  /** Debounce window in milliseconds. Defaults to 600 ms. */
  delayMs?: number;
  onStatus?: (status: SaveStatus, errorMessage?: string) => void;
  /** Turn an unknown rejection into a message that is safe to show. */
  describeError?: (error: unknown) => string;
}

export interface Autosave {
  /** Queue the latest snapshot. Repeated calls inside the delay collapse into one write. */
  schedule(project: Project): void;
  /** Cancel the timer and write the pending snapshot now. Resolves when the queue is empty. */
  flush(): Promise<void>;
  /** Drop the pending snapshot without writing. In-flight writes are not cancelled. */
  cancel(): void;
  dispose(): void;
  readonly pending: boolean;
}

/**
 * Debounced project persistence. Saves are serialised so a slow IndexedDB write never races a
 * newer one, and only the newest snapshot is kept while a write is in flight.
 */
export function createAutosave(options: AutosaveOptions): Autosave {
  const delayMs = Math.max(0, options.delayMs ?? 600);
  const describeError =
    options.describeError ?? ((error) => (error instanceof Error ? error.message : 'Save failed.'));

  let timer: ReturnType<typeof setTimeout> | null = null;
  let queued: Project | null = null;
  let chain: Promise<void> = Promise.resolve();
  let disposed = false;

  const write = async (project: Project): Promise<void> => {
    if (disposed) return;
    options.onStatus?.('saving');
    try {
      await options.save(project);
      if (!disposed) options.onStatus?.('saved');
    } catch (error) {
      if (!disposed) options.onStatus?.('error', describeError(error));
    }
  };

  const clearTimer = () => {
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
  };

  const flush = (): Promise<void> => {
    clearTimer();
    if (queued !== null) {
      const project = queued;
      queued = null;
      chain = chain.then(() => write(project));
    }
    return chain;
  };

  return {
    schedule(project) {
      if (disposed) return;
      queued = project;
      clearTimer();
      timer = setTimeout(() => {
        timer = null;
        void flush();
      }, delayMs);
    },
    flush,
    cancel() {
      clearTimer();
      queued = null;
    },
    dispose() {
      disposed = true;
      clearTimer();
      queued = null;
    },
    get pending() {
      return queued !== null || timer !== null;
    },
  };
}
