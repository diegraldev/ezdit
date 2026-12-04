export interface DisplayCaptureOptions {
  includeSystemAudio?: boolean;
  /** Hint shown to the picker; Chrome treats this as a preference, not a filter. */
  preferSurface?: 'monitor' | 'window' | 'browser';
  frameRate?: number;
}

export interface DisplayCapture {
  stream: MediaStream;
  hasSystemAudio: boolean;
  surface: 'monitor' | 'window' | 'browser' | 'unknown';
}

interface ExtendedDisplayMediaOptions extends DisplayMediaStreamOptions {
  selfBrowserSurface?: 'include' | 'exclude';
  systemAudio?: 'include' | 'exclude';
  surfaceSwitching?: 'include' | 'exclude';
  monitorTypeSurfaces?: 'include' | 'exclude';
  preferCurrentTab?: boolean;
}

export function isDisplayCaptureSupported(): boolean {
  return typeof navigator !== 'undefined' && 'getDisplayMedia' in navigator.mediaDevices;
}

/**
 * Screen/window/tab capture with system audio when the OS and browser allow it.
 * The calling tab is excluded so the recorder UI never ends up in the take.
 */
export async function startDisplayCapture(
  options: DisplayCaptureOptions = {},
): Promise<DisplayCapture> {
  if (!isDisplayCaptureSupported()) {
    throw new Error('Screen capture is not available in this browser.');
  }

  const { includeSystemAudio = true, preferSurface, frameRate = 60 } = options;
  const displayOptions: ExtendedDisplayMediaOptions = {
    video: {
      frameRate: { ideal: frameRate },
      ...(preferSurface ? { displaySurface: preferSurface } : {}),
    },
    audio: includeSystemAudio
      ? ({ suppressLocalAudioPlayback: false } as MediaTrackConstraints)
      : false,
    selfBrowserSurface: 'exclude',
    systemAudio: includeSystemAudio ? 'include' : 'exclude',
    surfaceSwitching: 'exclude',
    monitorTypeSurfaces: 'include',
    preferCurrentTab: false,
  };

  const stream = await navigator.mediaDevices.getDisplayMedia(displayOptions);
  const videoTrack = stream.getVideoTracks()[0];
  const settings = videoTrack?.getSettings() as MediaTrackSettings & {
    displaySurface?: 'monitor' | 'window' | 'browser';
  };

  return {
    stream,
    hasSystemAudio: stream.getAudioTracks().length > 0,
    surface: settings?.displaySurface ?? 'unknown',
  };
}

export function stopStream(stream: MediaStream | null): void {
  for (const track of stream?.getTracks() ?? []) track.stop();
}

/** True when the browser can float a Document PiP panel over other windows. */
export function isDocumentPipSupported(): boolean {
  return typeof window !== 'undefined' && 'documentPictureInPicture' in window;
}

export function supportsSharedArrayBuffer(): boolean {
  return typeof crossOriginIsolated !== 'undefined' && crossOriginIsolated;
}
