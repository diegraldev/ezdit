interface DocumentPictureInPictureApi {
  requestWindow(options?: {
    width?: number;
    height?: number;
    disallowReturnToOpener?: boolean;
  }): Promise<Window>;
  window: Window | null;
}

function pipApi(): DocumentPictureInPictureApi | undefined {
  return (window as unknown as { documentPictureInPicture?: DocumentPictureInPictureApi })
    .documentPictureInPicture;
}

export function isControlPanelSupported(): boolean {
  return Boolean(pipApi());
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

/**
 * Float the control panel in a Document PiP window, which sits above other apps.
 * Chromium excludes this window from screen capture, so the panel stays out of
 * the recording. The caller must handle `null` (unsupported browser).
 */
export async function openControlPanel(
  content: HTMLElement,
  size: { width: number; height: number } = { width: 300, height: 96 },
): Promise<Window | null> {
  const api = pipApi();
  if (!api) return null;

  const pipWindow = await api.requestWindow({
    width: size.width,
    height: size.height,
    disallowReturnToOpener: true,
  });

  copyStyles(pipWindow.document);
  pipWindow.document.documentElement.className = document.documentElement.className;
  pipWindow.document.body.style.cssText =
    'margin:0;background:#05070a;color:#e4e4e7;overflow:hidden;';
  pipWindow.document.body.append(content);

  return pipWindow;
}

export function closeControlPanel(pipWindow: Window | null): void {
  pipWindow?.close();
}
