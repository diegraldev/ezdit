import type { Viewport } from '@/engine/render/types';

export type { Viewport };

/**
 * Fit a project frame inside a preview box, letterboxing as needed. Writes into
 * `out` so the rAF loop can reuse one object without allocating.
 */
export function writeFitProject(
  out: Viewport,
  projectWidth: number,
  projectHeight: number,
  boxWidth: number,
  boxHeight: number,
  padding = 32,
): Viewport {
  const safeProjectWidth = Math.max(projectWidth, 1);
  const safeProjectHeight = Math.max(projectHeight, 1);
  const availableWidth = Math.max(boxWidth - padding * 2, 1);
  const availableHeight = Math.max(boxHeight - padding * 2, 1);
  const scale = Math.min(availableWidth / safeProjectWidth, availableHeight / safeProjectHeight);
  out.scale = scale;
  out.offsetX = (boxWidth - projectWidth * scale) / 2;
  out.offsetY = (boxHeight - projectHeight * scale) / 2;
  return out;
}

/** Convenience allocation for one-off layout; the preview uses `writeFitProject`. */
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
