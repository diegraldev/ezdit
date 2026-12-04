import { MediaError } from './errors';
import type {
  FilmstripWorkerResult,
  FilmstripWorkerSpec,
  MediaWorkerRequest,
  MediaWorkerResponse,
  PeaksWorkerResult,
  PeaksWorkerSpec,
} from './worker/protocol';

interface Pending {
  resolve: (response: MediaWorkerResponse) => void;
  reject: (error: unknown) => void;
}

/**
 * Promise bridge to the decode worker. One worker handles filmstrips and peaks
 * sequentially; the UI stays responsive and the main thread never decodes media
 * for thumbnails.
 */
export class MediaWorkerClient {
  private worker: Worker | null = null;
  private nextId = 1;
  private readonly pending = new Map<number, Pending>();

  async filmstrip(file: File, spec: FilmstripWorkerSpec): Promise<FilmstripWorkerResult> {
    const response = await this.request({ type: 'filmstrip', file, spec });
    if (response.type !== 'filmstrip') {
      throw new MediaError('decode-failed', 'The media worker returned an unexpected result.');
    }
    return response;
  }

  async peaks(file: File, spec: PeaksWorkerSpec): Promise<PeaksWorkerResult> {
    const response = await this.request({ type: 'peaks', file, spec });
    if (response.type !== 'peaks') {
      throw new MediaError('decode-failed', 'The media worker returned an unexpected result.');
    }
    return response;
  }

  dispose(): void {
    this.worker?.terminate();
    this.worker = null;
    for (const pending of this.pending.values()) {
      pending.reject(new MediaError('cancelled', 'The media worker was shut down.'));
    }
    this.pending.clear();
  }

  private request(request: Omit<MediaWorkerRequest, 'id'>): Promise<MediaWorkerResponse> {
    const worker = this.ensureWorker();
    const id = this.nextId;
    this.nextId += 1;

    return new Promise<MediaWorkerResponse>((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      try {
        worker.postMessage({ ...request, id });
      } catch (error) {
        this.pending.delete(id);
        reject(
          new MediaError('decode-failed', 'The media worker could not accept the request.', {
            cause: error,
          }),
        );
      }
    });
  }

  /** Drop the worker after a crash so the next request starts a clean one. */
  private resetWorker(worker: Worker): void {
    worker.terminate();
    if (this.worker === worker) this.worker = null;
  }

  private ensureWorker(): Worker {
    if (this.worker) return this.worker;
    if (typeof Worker !== 'function') {
      throw new MediaError('unsupported', 'This browser cannot run media workers.');
    }

    const worker = new Worker(new URL('./worker/media.worker.ts', import.meta.url), {
      type: 'module',
      name: 'ezdit-media',
    });
    worker.addEventListener('message', (event: MessageEvent<MediaWorkerResponse>) => {
      const response = event.data;
      const pending = this.pending.get(response.id);
      if (!pending) return;
      this.pending.delete(response.id);
      if (response.type === 'error') {
        pending.reject(
          new MediaError(
            (response.code as MediaError['code'] | undefined) ?? 'decode-failed',
            response.message,
          ),
        );
      } else {
        pending.resolve(response);
      }
    });
    worker.addEventListener('error', (event) => {
      this.resetWorker(worker);
      const error = new MediaError('decode-failed', event.message || 'The media worker crashed.');
      for (const pending of this.pending.values()) pending.reject(error);
      this.pending.clear();
    });
    worker.addEventListener('messageerror', () => {
      this.resetWorker(worker);
      const error = new MediaError('decode-failed', 'The media worker sent unreadable data.');
      for (const pending of this.pending.values()) pending.reject(error);
      this.pending.clear();
    });

    this.worker = worker;
    return worker;
  }
}
