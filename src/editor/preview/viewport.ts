export interface Viewport {
  offsetX: number;
  offsetY: number;
  scale: number;
}

/** Fit a project frame inside a preview box, letterboxing as needed. */
export function fitProject(
  projectWidth: number,
  projectHeight: number,
  boxWidth: number,
  boxHeight: number,
  padding = 32,
): Viewport {
  const availableWidth = Math.max(boxWidth - padding * 2, 1);
  const availableHeight = Math.max(boxHeight - padding * 2, 1);
  const scale = Math.min(availableWidth / projectWidth, availableHeight / projectHeight);
  return {
    offsetX: (boxWidth - projectWidth * scale) / 2,
    offsetY: (boxHeight - projectHeight * scale) / 2,
    scale,
  };
}

/** Map a world-space point to preview pixels. */
export function worldToViewport(
  viewport: Viewport,
  x: number,
  y: number,
): { x: number; y: number } {
  return { x: viewport.offsetX + x * viewport.scale, y: viewport.offsetY + y * viewport.scale };
}
