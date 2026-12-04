import { describeCaptureError, RecorderError } from './errors';
import type { CaptureSurface } from './types';

export interface DisplayCaptureOptions {
  includeSystemAudio?: boolean;
  /** Hint shown to the picker; Chrome treats this as a preference, not a filter. */
  preferSurface?: 'monitor' | 'window' | 'browser';
  frameRate?: number;
  /**
   * Offer the recorder's own tab in the picker. Off by default so the editor UI never leaks into
   * the take accidentally; turn it on to demo ezdit itself and collect in-tab telemetry.
   */
  includeSelfTab?: boolean;
}

export interface DisplayCapture {
  stream: MediaStream;
  videoTrack: MediaStreamTrack;
  systemAudioTrack: MediaStreamTrack | null;
  hasSystemAudio: boolean;
  surface: CaptureSurface;
  /** Captured surface size in physical pixels. */
  width: number;
  height: number;
}

interface ExtendedDisplayMediaOptions extends DisplayMediaStreamOptions {
  selfBrowserSurface?: 'include' | 'exclude';
  systemAudio?: 'include' | 'exclude';
  surfaceSwitching?: 'include' | 'exclude';
  monitorTypeSurfaces?: 'include' | 'exclude';
  preferCurrentTab?: boolean;
}

interface ExtendedTrackSettings extends MediaTrackSettings {
  displaySurface?: 'monitor' | 'window' | 'browser';
  screenPixelRatio?: number;
}

export function isDisplayCaptureSupported(): boolean {
  return (
    typeof navigator !== 'undefined' &&
    typeof navigator.mediaDevices?.getDisplayMedia === 'function'
  );
}

function toSurface(value: string | undefined): CaptureSurface {
  return value === 'monitor' || value === 'window' || value === 'browser' ? value : 'unknown';
}

/**
 * Screen/window/tab capture with system audio when the OS and browser allow it. The calling tab is
 * excluded so the recorder UI never ends up in the take. Video and system audio stay on separate
 * tracks; the caller splits them into separate files.
 */
export async function startDisplayCapture(
  options: DisplayCaptureOptions = {},
): Promise<DisplayCapture> {
  if (!isDisplayCaptureSupported()) {
    throw new RecorderError(
      'unsupported',
      'Screen capture is not available in this browser. Use Chrome, Edge or another Chromium browser.',
    );
  }

  const {
    includeSystemAudio = true,
    preferSurface,
    frameRate = 60,
    includeSelfTab = false,
  } = options;
  const displayOptions: ExtendedDisplayMediaOptions = {
    video: {
      frameRate: { ideal: frameRate, max: frameRate },
      ...(preferSurface ? { displaySurface: preferSurface } : {}),
    },
    audio: includeSystemAudio
      ? ({ suppressLocalAudioPlayback: false } as MediaTrackConstraints)
      : false,
    selfBrowserSurface: includeSelfTab ? 'include' : 'exclude',
    systemAudio: includeSystemAudio ? 'include' : 'exclude',
    surfaceSwitching: 'exclude',
    monitorTypeSurfaces: 'include',
    preferCurrentTab: false,
  };

  let stream: MediaStream;
  try {
    stream = await navigator.mediaDevices.getDisplayMedia(displayOptions);
  } catch (cause) {
    const description = describeCaptureError(cause, 'Screen capture could not start.');
    throw new RecorderError(description.code, description.message, { cause });
  }

  const videoTrack = stream.getVideoTracks()[0];
  if (!videoTrack) {
    for (const track of stream.getTracks()) track.stop();
    throw new RecorderError('no-source', 'The screen capture did not provide a video track.');
  }
  videoTrack.contentHint = 'detail';

  const settings = videoTrack.getSettings() as ExtendedTrackSettings;
  const systemAudioTrack = stream.getAudioTracks()[0] ?? null;

  return {
    stream,
    videoTrack,
    systemAudioTrack,
    hasSystemAudio: systemAudioTrack !== null,
    surface: toSurface(settings.displaySurface),
    width: Math.max(1, Math.round(settings.width ?? 1)),
    height: Math.max(1, Math.round(settings.height ?? 1)),
  };
}

export function stopStream(stream: MediaStream | null | undefined): void {
  for (const track of stream?.getTracks() ?? []) track.stop();
}
