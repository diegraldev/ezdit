/**
 * Runs async tasks one at a time, in call order. Decoding a single track with
 * overlapping sinks would spawn competing decoders, so every video operation for
 * an asset goes through one queue.
 */
export class SerialQueue {
  private tail: Promise<unknown> = Promise.resolve();

  run<T>(task: () => Promise<T>): Promise<T> {
    const result = this.tail.then(task, task);
    this.tail = result.then(
      () => undefined,
      () => undefined,
    );
    return result;
  }
}
