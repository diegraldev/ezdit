import type { Project } from '@/state/schema';
import { Compositor } from './compositor';
import type { CanvasLike } from './gl';
import type { FrameSource, RenderOptions } from './types';

export interface RenderFrameOptions extends RenderOptions {
  /** Backing-store width in pixels. Defaults to the canvas backing width. */
  width?: number;
  /** Backing-store height in pixels. Defaults to the canvas backing height. */
  height?: number;
  /** Device pixel ratio for the backing store. Defaults to 1. */
  dpr?: number;
}

interface FrameRenderer {
  compositor: Compositor;
  width: number;
  height: number;
  dpr: number;
}

const renderers = new WeakMap<CanvasLike, FrameRenderer>();

/**
 * One-shot offline frame helper for export, thumbnails and posters.
 *
 * The first call creates and caches a `Compositor` for the canvas; later calls
 * reuse it, so a loop over frames pays no context/program setup. Width, height
 * and DPR are sticky: later calls without them keep the last target size.
 * Long exports can also own a `Compositor` directly and call `render` per frame.
 *
 * Deterministic: the same project, time and frames produce the same pixels.
 */
export function renderFrame(
  canvas: CanvasLike,
  project: Project,
  time: number,
  frameSource: FrameSource,
  options?: RenderFrameOptions,
): Compositor {
  let renderer = renderers.get(canvas);
  if (!renderer) {
    renderer = {
      compositor: new Compositor(canvas),
      width: Math.max(1, Math.round(canvas.width || 1)),
      height: Math.max(1, Math.round(canvas.height || 1)),
      dpr: 1,
    };
    renderers.set(canvas, renderer);
  }

  if (options?.width !== undefined) renderer.width = Math.max(1, Math.round(options.width));
  if (options?.height !== undefined) renderer.height = Math.max(1, Math.round(options.height));
  if (options?.dpr !== undefined) renderer.dpr = options.dpr > 0 ? options.dpr : 1;

  renderer.compositor.resize(renderer.width, renderer.height, renderer.dpr);
  renderer.compositor.render(project, time, frameSource, options);
  return renderer.compositor;
}

/** Release the cached compositor for a canvas (call when export finishes). */
export function disposeFrameRenderer(canvas: CanvasLike): void {
  const renderer = renderers.get(canvas);
  if (!renderer) return;
  renderer.compositor.dispose();
  renderers.delete(canvas);
}
