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
  /** The user closed the Document PiP window. */
  onClose?: () => void;
}

export interface FloatingPanel {
  readonly mode: Extract<PanelMode, 'pip' | 'overlay'>;
  readonly window: Window | null;
  readonly collapsed: boolean;
  setCollapsed(value: boolean): void;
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

class Panel implements FloatingPanel {
  readonly mode: 'pip' | 'overlay';
  readonly window: Window | null;
  readonly element: HTMLElement;
  readonly options: FloatingPanelOptions;
  collapsed = false;
  private closing = false;

  constructor(
    mode: 'pip' | 'overlay',
    element: HTMLElement,
    pipWindow: Window | null,
    options: FloatingPanelOptions,
  ) {
    this.mode = mode;
    this.element = element;
    this.window = pipWindow;
    this.options = options;
    element.dataset.mode = mode;
    if (mode === 'overlay') {
      document.body.append(element);
    } else if (pipWindow) {
      pipWindow.addEventListener('pagehide', () => {
        if (!this.closing) options.onClose?.();
      });
    }
  }

  setCollapsed(value: boolean): void {
    if (this.collapsed === value) return;
    this.collapsed = value;
    this.element.dataset.collapsed = String(value);
    if (this.mode === 'pip' && this.window) {
      try {
        this.window.resizeTo(
          value ? this.options.collapsedWidth : this.options.width,
          value ? this.options.collapsedHeight : this.options.height,
        );
      } catch {
        // Some platforms refuse programmatic PiP resizing; the panel still works.
      }
    }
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
    if (this.mode === 'pip') this.window?.close();
    this.element.remove();
  }
}

/**
 * Float the control panel in a Document PiP window, which sits above other apps. Chromium keeps
 * that window out of screen capture on Windows, so the panel stays out of the take. When Document
 * PiP is missing or refused, the same panel renders as a fixed in-app overlay and `mode` says so.
 */
export async function mountFloatingPanel(
  element: HTMLElement,
  options: FloatingPanelOptions,
): Promise<FloatingPanel> {
  const api = pipApi();
  if (api) {
    try {
      const pipWindow = await api.requestWindow({
        width: options.width,
        height: options.height,
        disallowReturnToOpener: true,
      });
      copyStyles(pipWindow.document);
      pipWindow.document.documentElement.style.colorScheme = 'dark';
      pipWindow.document.title = 'ezdit recorder';
      pipWindow.document.body.style.cssText =
        'margin:0;background:#05070a;color:#e4e4e7;overflow:hidden;';
      pipWindow.document.body.append(element);
      return new Panel('pip', element, pipWindow, options);
    } catch {
      // Fall through to the overlay.
    }
  }
  return new Panel('overlay', element, null, options);
}
