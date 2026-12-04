type FitListener = () => void;

const fitListeners = new Set<FitListener>();

/**
 * Tiny command channel between the preview strip's Fit control and the canvas that owns the
 * actual viewport. Keeps React state out of the rAF loop: the canvas subscribes once and resets
 * its manual zoom/pan to a fresh fit.
 */
export function requestPreviewFit(): void {
  for (const listener of fitListeners) listener();
}

export function subscribePreviewFit(listener: FitListener): () => void {
  fitListeners.add(listener);
  return () => {
    fitListeners.delete(listener);
  };
}
