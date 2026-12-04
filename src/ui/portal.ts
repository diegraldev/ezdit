/**
 * Floating UI (tooltip, popover, select menu) must mount inside the topmost native
 * `<dialog>` when one is open, otherwise the modal top layer paints over a
 * body-level portal.
 */
export function overlayRoot(from: Element | null): HTMLElement | null {
  if (typeof document === 'undefined') return null;
  return from?.closest<HTMLElement>('dialog[open]') ?? document.body;
}
