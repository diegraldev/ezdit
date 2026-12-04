/**
 * Cursor-vision worker. Receives downscaled RGBA frames, keeps the previous
 * grayscale frame for differencing, and posts normalized detections back.
 */

import type { FrameLike } from './cursorVision';
import { CursorDetector } from './cursorVision';

interface Incoming {
  t: number;
  frame: FrameLike;
  maxWidth?: number;
}

interface WorkerScope {
  onmessage: ((event: MessageEvent<Incoming>) => void) | null;
  postMessage: (message: unknown) => void;
  location: { origin: string };
}

const scope = globalThis as unknown as WorkerScope;
let detector = new CursorDetector();
let maxWidth = 960;

scope.onmessage = (event) => {
  // Only the same-origin page that created this worker may feed it frames.
  if (event.origin && event.origin !== scope.location.origin) return;
  const message = event.data;
  if (!message || typeof message.t !== 'number' || !message.frame) return;
  if (message.maxWidth && message.maxWidth !== maxWidth) {
    maxWidth = message.maxWidth;
    detector = new CursorDetector({ maxWidth });
  }
  const detection = detector.detect(message.frame);
  scope.postMessage({ t: message.t, detection });
};
