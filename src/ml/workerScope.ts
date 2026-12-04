/**
 * The project compiles with the DOM lib (not WebWorker) so editor files can use
 * React and DOM types. Workers only need this small surface.
 */
export interface WorkerScope {
  postMessage(message: unknown, transfer?: Transferable[]): void;
  addEventListener(type: 'message', listener: (event: MessageEvent<unknown>) => void): void;
  close(): void;
}

export function workerScope(): WorkerScope {
  return self as unknown as WorkerScope;
}

export function errorMessage(error: unknown, fallback: string): string {
  if (error instanceof Error && error.message) return `${fallback} (${error.message})`;
  return fallback;
}
