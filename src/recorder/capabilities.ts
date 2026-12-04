export interface RecorderEnvironment {
  secureContext: boolean;
  displayCapture: boolean;
  userMedia: boolean;
  mediaRecorder: boolean;
  documentPip: boolean;
  opfs: boolean;
}

export interface RecorderCapabilities {
  screen: boolean;
  webcam: boolean;
  mic: boolean;
  mediaRecorder: boolean;
  documentPip: boolean;
  opfs: boolean;
  canRecord: boolean;
  /** `pip` floats above other apps; `overlay` stays inside the page. */
  panel: 'pip' | 'overlay';
  /** Blocking problems, most important first. */
  errors: string[];
  /** Non-blocking problems and platform caveats. */
  notices: string[];
}

export function readRecorderEnvironment(): RecorderEnvironment {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') {
    return {
      secureContext: false,
      displayCapture: false,
      userMedia: false,
      mediaRecorder: false,
      documentPip: false,
      opfs: false,
    };
  }
  return {
    secureContext: window.isSecureContext,
    displayCapture: typeof navigator.mediaDevices?.getDisplayMedia === 'function',
    userMedia: typeof navigator.mediaDevices?.getUserMedia === 'function',
    mediaRecorder: typeof window.MediaRecorder === 'function',
    documentPip: 'documentPictureInPicture' in window,
    opfs: typeof navigator.storage?.getDirectory === 'function',
  };
}

export function detectRecorderCapabilities(
  env: RecorderEnvironment = readRecorderEnvironment(),
): RecorderCapabilities {
  const errors: string[] = [];
  const notices: string[] = [];

  if (!env.secureContext) {
    errors.push('Recording needs HTTPS or localhost.');
  }
  if (!env.displayCapture) {
    errors.push(
      'This browser cannot record the screen. Use Chrome, Edge or another Chromium browser.',
    );
  }
  if (!env.mediaRecorder) {
    errors.push('This browser cannot encode recordings (MediaRecorder is unavailable).');
  }
  if (!env.userMedia) {
    notices.push('Camera and microphone capture are unavailable in this browser.');
  }
  if (!env.documentPip) {
    notices.push(
      'The floating panel stays inside this tab here. Keep the panel over the app, or the monitor capture will include it.',
    );
  }
  if (!env.opfs) {
    notices.push(
      'Local media storage is unavailable. Long takes stay in memory and may not survive a reload.',
    );
  }

  const canRecord = env.secureContext && env.displayCapture && env.mediaRecorder;

  return {
    screen: env.displayCapture,
    webcam: env.userMedia,
    mic: env.userMedia,
    mediaRecorder: env.mediaRecorder,
    documentPip: env.documentPip,
    opfs: env.opfs,
    canRecord,
    panel: env.documentPip ? 'pip' : 'overlay',
    errors,
    notices,
  };
}

/** One-line explanation for a disabled record button, or `null` when recording is possible. */
export function recordingBlockedMessage(capabilities: RecorderCapabilities): string | null {
  return capabilities.errors[0] ?? null;
}
