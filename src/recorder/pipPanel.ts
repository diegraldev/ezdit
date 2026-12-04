import { hudPosition, isCompactHudSize, isTiledHudSize, type ScreenGeometry } from './pipRects';
import type { PanelMode } from './types';

export interface ScreenRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface FloatingPanelOptions {
  width: number;
  height: number;
  collapsedWidth: number;
  collapsedHeight: number;
  /** Smallest "dot" size while capturing a full monitor. Default 64x64. */
  dotWidth?: number;
  dotHeight?: number;
  /** The user closed the Document PiP window. */
  onClose?: () => void;
}

export type PanelFallbackReason = 'unsupported' | 'refused' | 'tiled' | null;

export interface FloatingPanel {
  readonly mode: Extract<PanelMode, 'pip' | 'overlay'>;
  readonly window: Window | null;
  readonly collapsed: boolean;
  readonly compact: boolean;
  /** Why the floating PiP window was replaced by the in-page overlay. */
  readonly fallbackReason: PanelFallbackReason;
  setCollapsed(value: boolean): void;
  /** Collapse to a dot-sized control for full-screen captures. */
  setCompact(value: boolean): void;
  /** Position/size of the panel in virtual-desktop CSS pixels. */
  screenRect(): ScreenRect | null;
  /** Position/size in client coordinates (overlay only). */
  viewportRect(): ScreenRect | null;
  close(): void;
}

interface DocumentPictureInPictureApi {
  requestWindow(options?: {
    width?: number;
    height?: number;
    disallowReturnToOpener?: boolean;
  }): Promise<Window>;
  window: Window | null;
}

function pipApi(): DocumentPictureInPictureApi | null {
  if (typeof window === 'undefined') return null;
  const api = (window as unknown as { documentPictureInPicture?: DocumentPictureInPictureApi })
    .documentPictureInPicture;
  return api ?? null;
}

export function isDocumentPipSupported(): boolean {
  return pipApi() !== null;
}

function copyStyles(target: Document): void {
  for (const sheet of Array.from(document.styleSheets)) {
    try {
      const css = Array.from(sheet.cssRules)
        .map((rule) => rule.cssText)
        .join('\n');
      const style = target.createElement('style');
      style.textContent = css;
      target.head.append(style);
    } catch {
      // Cross-origin stylesheet: copy the link instead.
      const owner = sheet.ownerNode as HTMLLinkElement | null;
      if (owner?.href) {
        const link = target.createElement('link');
        link.rel = 'stylesheet';
        link.href = owner.href;
        target.head.append(link);
      }
    }
  }
}

function rectOf(element: HTMLElement): ScreenRect {
  const rect = element.getBoundingClientRect();
  return { x: rect.left, y: rect.top, width: rect.width, height: rect.height };
}

function screenGeometry(): ScreenGeometry {
  const screen = window.screen as Screen & { availLeft?: number; availTop?: number };
  return {
    x: screen.availLeft ?? 0,
    y: screen.availTop ?? 0,
    width: screen.width || window.innerWidth || 1,
    height: screen.height || window.innerHeight || 1,
  };
}

function delay(milliseconds: number): Promise<void> {
  return new Promise((resolve) => {
    window.setTimeout(resolve, milliseconds);
  });
}

function sizeWindow(pipWindow: Window, width: number, height: number): void {
  try {
    pipWindow.resizeTo(width, height);
  } catch {
    // Wayland and some compositors refuse programmatic resizing; the caller detects and falls back.
  }
}

/**
 * Ask the compositor for the compact window a few times. niri/Hyprland may tile the window on the
 * first frame, so re-check after the compositor settles instead of trusting `resizeTo`.
 */
async function confineWindow(pipWindow: Window, options: FloatingPanelOptions): Promise<boolean> {
  const geometry = screenGeometry();
  const position = hudPosition({ width: options.width, height: options.height }, geometry);
  try {
    pipWindow.moveTo(position.x, position.y);
  } catch {
    // Wayland ignores move requests; an always-on-top HUD still works without a fixed position.
  }
  for (let attempt = 0; attempt < 4; attempt += 1) {
    sizeWindow(pipWindow, options.width, options.height);
    await delay(attempt === 0 ? 40 : 80);
    const size = { width: pipWindow.innerWidth, height: pipWindow.innerHeight };
    if (!isTiledHudSize(size) && isCompactHudSize(size)) return true;
  }
  return false;
}

class Panel implements FloatingPanel {
  readonly mode: 'pip' | 'overlay';
  readonly window: Window | null;
  readonly element: HTMLElement;
  readonly options: FloatingPanelOptions;
  readonly fallbackReason: PanelFallbackReason;
  collapsed = false;
  compact = false;
  private closing = false;
  private resizeTimer: number | null = null;

  constructor(
    mode: 'pip' | 'overlay',
    element: HTMLElement,
    pipWindow: Window | null,
    options: FloatingPanelOptions,
    fallbackReason: PanelFallbackReason = null,
  ) {
    this.mode = mode;
    this.element = element;
    this.window = pipWindow;
    this.options = options;
    this.fallbackReason = fallbackReason;
    element.dataset.mode = mode;
    element.dataset.compact = 'false';
    if (mode === 'overlay') {
      document.body.append(element);
    } else if (pipWindow) {
      pipWindow.addEventListener('pagehide', () => {
        if (!this.closing) options.onClose?.();
      });
      // A compositor can tile the window after it opens. Correct it once it settles, but never
      // fight a compositor that keeps forcing a large size.
      pipWindow.addEventListener('resize', this.onResize);
    }
  }

  private readonly onResize = (): void => {
    if (this.closing || this.mode !== 'pip') return;
    if (this.resizeTimer !== null) window.clearTimeout(this.resizeTimer);
    this.resizeTimer = window.setTimeout(() => {
      this.resizeTimer = null;
      const size = { width: this.window?.innerWidth ?? 0, height: this.window?.innerHeight ?? 0 };
      if (isTiledHudSize(size)) this.applySize();
    }, 120);
  };

  setCollapsed(value: boolean): void {
    if (this.collapsed === value) return;
    this.collapsed = value;
    this.element.dataset.collapsed = String(value);
    this.applySize();
  }

  setCompact(value: boolean): void {
    if (this.compact === value) return;
    this.compact = value;
    this.element.dataset.compact = String(value);
    this.applySize();
  }

  /**
   * Document PiP windows have a platform minimum size, so a true 12 px dot is not always possible.
   * Ask for the dot size anyway; Chromium clamps it and the HUD rect reports what really happened.
   */
  private applySize(): void {
    if (this.mode !== 'pip' || !this.window) return;
    const width = this.compact
      ? (this.options.dotWidth ?? 64)
      : this.collapsed
        ? this.options.collapsedWidth
        : this.options.width;
    const height = this.compact
      ? (this.options.dotHeight ?? 64)
      : this.collapsed
        ? this.options.collapsedHeight
        : this.options.height;
    sizeWindow(this.window, width, height);
  }

  screenRect(): ScreenRect | null {
    if (this.mode === 'pip' && this.window) {
      return {
        x: this.window.screenX,
        y: this.window.screenY,
        width: this.window.innerWidth || this.window.outerWidth,
        height: this.window.innerHeight || this.window.outerHeight,
      };
    }
    if (typeof window === 'undefined') return null;
    const rect = rectOf(this.element);
    return {
      x: window.screenX + rect.x,
      y: window.screenY + rect.y,
      width: rect.width,
      height: rect.height,
    };
  }

  viewportRect(): ScreenRect | null {
    if (this.mode !== 'overlay') return null;
    return rectOf(this.element);
  }

  close(): void {
    if (this.closing) return;
    this.closing = true;
    if (this.resizeTimer !== null) {
      window.clearTimeout(this.resizeTimer);
      this.resizeTimer = null;
    }
    if (this.mode === 'pip') {
      this.window?.removeEventListener('resize', this.onResize);
      this.window?.close();
    }
    this.element.remove();
  }
}

function stylePipDocument(pipWindow: Window): void {
  copyStyles(pipWindow.document);
  const root = pipWindow.document.documentElement;
  root.style.colorScheme = 'dark';
  root.style.cssText =
    'margin:0;width:100%;height:100%;overflow:hidden;background:#10100f;color-scheme:dark;';
  pipWindow.document.title = 'ezdit recorder';
  // A Document PiP window has its own stylesheet, so Graphite & Bone values are repeated here.
  // Keep them in sync with src/app/styles.css.
  pipWindow.document.body.style.cssText =
    'margin:0;width:100%;height:100%;background:#10100f;color:#f2efe9;overflow:hidden;';
}

/**
 * Float the control panel in a compact Document PiP window. The window is requested at the exact
 * HUD size, moved to the bottom-right when the platform allows it, and measured afterwards: a
 * compositor that tiles it (niri, Hyprland and some Chrome builds) gets the in-page overlay instead,
 * so the HUD never becomes a large tiled window.
 */
export async function mountFloatingPanel(
  element: HTMLElement,
  options: FloatingPanelOptions,
): Promise<FloatingPanel> {
  const api = pipApi();
  if (!api) return new Panel('overlay', element, null, options, 'unsupported');

  let pipWindow: Window | null = null;
  try {
    pipWindow = await api.requestWindow({
      width: options.width,
      height: options.height,
      disallowReturnToOpener: true,
    });
    stylePipDocument(pipWindow);
    pipWindow.document.body.append(element);
    const compact = await confineWindow(pipWindow, options);
    if (compact) return new Panel('pip', element, pipWindow, options);
    const tiled = pipWindow;
    pipWindow = null;
    element.remove();
    tiled.close();
    return new Panel('overlay', element, null, options, 'tiled');
  } catch {
    if (pipWindow) {
      element.remove();
      try {
        pipWindow.close();
      } catch {
        // The window was already closed by the user.
      }
    }
    return new Panel('overlay', element, null, options, 'refused');
  }
}
