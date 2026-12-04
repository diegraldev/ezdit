import { describeCaptureError, RecorderError } from './errors';
import {
  buildDisplayAudioRequest,
  type DisplayAudioRequest,
  describeSystemAudio,
  readSystemAudioEnvironment,
  type SystemAudioCapability,
  systemAudioResultMessage,
} from './systemAudio';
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
  /** What this platform/browser can do with system audio. */
  audioCapability: SystemAudioCapability;
  /** Explain a missing audio track before the user starts recording. */
  audioWarning: string | null;
}

interface ExtendedDisplayMediaOptions extends DisplayMediaStreamOptions {
  selfBrowserSurface?: 'include' | 'exclude';
  systemAudio?: 'include' | 'exclude';
  windowAudio?: 'system' | 'window' | 'exclude';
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
 *
 * On Linux and macOS, Chromium returns audio only for tabs. The request still asks for audio (a
 * tab may be picked), and the caller falls back to a loopback input or reports the precise reason.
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
  const env = readSystemAudioEnvironment();
  const audioRequest: DisplayAudioRequest = buildDisplayAudioRequest(env, {
    includeSystemAudio,
    ...(preferSurface ? { preferSurface } : {}),
  });
  const displayOptions: ExtendedDisplayMediaOptions = {
    video: {
      frameRate: { ideal: frameRate, max: frameRate },
      ...(preferSurface ? { displaySurface: preferSurface } : {}),
    },
    audio: audioRequest.audio,
    selfBrowserSurface: includeSelfTab ? 'include' : 'exclude',
    systemAudio: audioRequest.systemAudio,
    windowAudio: audioRequest.windowAudio,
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
  const surface = toSurface(settings.displaySurface);
  const systemAudioTrack = stream.getAudioTracks()[0] ?? null;
  if (systemAudioTrack) {
    // Music and game audio must not be run through speech processing.
    systemAudioTrack.contentHint = 'music';
  }

  return {
    stream,
    videoTrack,
    systemAudioTrack,
    hasSystemAudio: systemAudioTrack !== null,
    surface,
    width: Math.max(1, Math.round(settings.width ?? 1)),
    height: Math.max(1, Math.round(settings.height ?? 1)),
    audioCapability: describeSystemAudio(env),
    audioWarning:
      !includeSystemAudio || systemAudioTrack
        ? null
        : (systemAudioResultMessage(env, surface, true, false) ?? audioRequest.warning),
  };
}

export function stopStream(stream: MediaStream | null | undefined): void {
  for (const track of stream?.getTracks() ?? []) track.stop();
}
