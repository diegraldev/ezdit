import type { Viewport } from '@/engine/render/types';

export type { Viewport };

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface Size {
  width: number;
  height: number;
}

function finite(value: number, fallback: number): number {
  return Number.isFinite(value) ? value : fallback;
}

function isFiniteRect(rect: Rect): boolean {
  return (
    Number.isFinite(rect.x) &&
    Number.isFinite(rect.y) &&
    Number.isFinite(rect.width) &&
    Number.isFinite(rect.height)
  );
}

/**
 * Write the preview viewport for a project frame.
 *
 * The composition (the project canvas) is always fitted inside the padded stage. `content` may
 * carry the main clip's project-space bounds: when it overflows the canvas the fit target grows to
 * the union, so a clip dragged past the edge can still be recovered with Fit. The result is
 * centred on that target and keeps the composition at project resolution.
 *
 * Writes into `out` so the preview rAF loop can reuse one object without allocating.
 */
export function writeFitViewport(
  out: Viewport,
  canvasWidth: number,
  canvasHeight: number,
  boxWidth: number,
  boxHeight: number,
  padding = 32,
  content: Rect | null = null,
): Viewport {
  const safeCanvasWidth = Math.max(finite(canvasWidth, 1), 1);
  const safeCanvasHeight = Math.max(finite(canvasHeight, 1), 1);
  const safeBoxWidth = Math.max(finite(boxWidth, 1), 1);
  const safeBoxHeight = Math.max(finite(boxHeight, 1), 1);
  const safePadding = Math.max(0, finite(padding, 0));
  const availableWidth = Math.max(safeBoxWidth - safePadding * 2, 1);
  const availableHeight = Math.max(safeBoxHeight - safePadding * 2, 1);

  // Inline union of the canvas and the optional main-clip bounds: no allocation per frame.
  let minX = 0;
  let minY = 0;
  let maxX = safeCanvasWidth;
  let maxY = safeCanvasHeight;
  if (content && isFiniteRect(content)) {
    minX = Math.min(minX, content.x);
    minY = Math.min(minY, content.y);
    maxX = Math.max(maxX, content.x + content.width);
    maxY = Math.max(maxY, content.y + content.height);
  }
  const targetWidth = Math.max(maxX - minX, 1);
  const targetHeight = Math.max(maxY - minY, 1);
  const scale = Math.max(
    Math.min(availableWidth / targetWidth, availableHeight / targetHeight),
    1e-6,
  );

  out.scale = scale;
  out.offsetX = (safeBoxWidth - targetWidth * scale) / 2 - minX * scale;
  out.offsetY = (safeBoxHeight - targetHeight * scale) / 2 - minY * scale;
  return out;
}

/** Convenience allocation for one-off layout and tests. */
export function fitViewport(options: {
  canvas: Size;
  box: Size;
  padding?: number;
  content?: Rect | null;
}): Viewport {
  return writeFitViewport(
    { offsetX: 0, offsetY: 0, scale: 1 },
    options.canvas.width,
    options.canvas.height,
    options.box.width,
    options.box.height,
    options.padding ?? 32,
    options.content ?? null,
  );
}

/**
 * Fit a project frame inside a preview box, letterboxing as needed. Kept as the stable entry
 * point for callers that do not need the main-clip union.
 */
export function writeFitProject(
  out: Viewport,
  projectWidth: number,
  projectHeight: number,
  boxWidth: number,
  boxHeight: number,
  padding = 32,
): Viewport {
  return writeFitViewport(out, projectWidth, projectHeight, boxWidth, boxHeight, padding, null);
}

/** Convenience allocation for one-off layout; the preview uses `writeFitViewport`. */
export function fitProject(
  projectWidth: number,
  projectHeight: number,
  boxWidth: number,
  boxHeight: number,
  padding = 32,
): Viewport {
  return writeFitProject(
    { offsetX: 0, offsetY: 0, scale: 1 },
    projectWidth,
    projectHeight,
    boxWidth,
    boxHeight,
    padding,
  );
}

/** Largest axis-aligned box by area; the main clip in the preview. */
export function largestRect(rects: readonly Rect[]): Rect | null {
  let best: Rect | null = null;
  let bestArea = 0;
  for (const rect of rects) {
    if (!isFiniteRect(rect)) continue;
    const area = Math.max(0, rect.width) * Math.max(0, rect.height);
    if (area > bestArea) {
      bestArea = area;
      best = rect;
    }
  }
  return best;
}

/** Map a world-space point to preview pixels. */
export function worldToViewport(
  viewport: Viewport,
  x: number,
  y: number,
): { x: number; y: number } {
  return { x: viewport.offsetX + x * viewport.scale, y: viewport.offsetY + y * viewport.scale };
}

/** Map a preview-space point back to project pixels. */
export function viewportToWorld(
  viewport: Viewport,
  x: number,
  y: number,
): { x: number; y: number } {
  const scale = viewport.scale > 0 ? viewport.scale : 1;
  return { x: (x - viewport.offsetX) / scale, y: (y - viewport.offsetY) / scale };
}
