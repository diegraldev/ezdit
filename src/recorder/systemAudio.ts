import type { DeviceOption } from './devices';
import type { CaptureSurface } from './types';

/**
 * Platform audio capture is not uniform. Chromium returns display audio on Windows and
 * ChromeOS, tab audio everywhere, and nothing from screens/windows on Linux and macOS.
 * Firefox and Safari ignore `getDisplayMedia({ audio: true })` entirely. This module keeps
 * that knowledge in one pure place so the request, the warnings and the settings UI agree.
 */

export type AudioPlatform = 'windows' | 'macos' | 'linux' | 'chromeos' | 'android' | 'other';

export type BrowserFamily = 'chromium' | 'firefox' | 'safari' | 'other';

export interface SystemAudioEnvironment {
  platform: AudioPlatform;
  browser: BrowserFamily;
  displayCapture: boolean;
  /** `getUserMedia` is available, so a loopback input can be opened. */
  userMedia: boolean;
  /** Number of audio inputs whose label looks like a monitor/loopback device. */
  loopbackInputs: number;
}

export interface SystemAudioCapability {
  /** Audio can come from `getDisplayMedia` when an entire screen is shared. */
  screen: boolean;
  /** Audio can come from `getDisplayMedia` when a window is shared. */
  window: boolean;
  /** Audio can come from `getDisplayMedia` when a browser tab is shared. */
  tab: boolean;
  /** A monitor/loopback input is available for desktop sound. */
  loopback: boolean;
  /** Best path for a non-tab surface. */
  fallback: 'native' | 'loopback' | 'tab-only' | 'none';
  /** One sentence for the settings panel and pre-recording warnings. */
  message: string;
  /** Setup steps when the user has to create a loopback device, or `null` when none are needed. */
  setup: string | null;
}

export interface SystemAudioConstraints extends MediaTrackConstraints {
  /** Chromium tab capture: keep the shared audio audible to the presenter. */
  suppressLocalAudioPlayback?: boolean;
}

export interface DisplayAudioRequest {
  audio: SystemAudioConstraints | false;
  systemAudio: 'include' | 'exclude';
  windowAudio: 'system' | 'exclude';
  /** What the picker can realistically deliver for the preferred surface. */
  expects: 'native' | 'tab' | 'loopback' | 'none';
  /** A precise pre-recording warning, or `null` when the request is fully supported. */
  warning: string | null;
}

export interface SystemAudioFallbackInput {
  requested: boolean;
  displayHasAudio: boolean;
  selectedDeviceId?: string;
  loopbackDevices: readonly DeviceOption[];
  /** Explanation produced after the picker returned a surface without audio. */
  displayMessage: string | null;
}

export interface SystemAudioFallbackPlan {
  deviceId: string | null;
  label: string | null;
  source: 'display' | 'selected' | 'auto' | 'none';
  warning: string | null;
}

const LOOPBACK_PATTERNS: readonly RegExp[] = [
  /monitor of/i,
  /\.monitor\b/i,
  /\bmonitor source\b/i,
  /loopback/i,
  /ezdit[-_ ]?(system|loopback)/i,
  /stereo mix/i,
  /what u hear/i,
  /blackhole/i,
  /soundflower/i,
  /vb-?audio|vb-?cable|cable output/i,
  /virtual.*(source|sink|cable)/i,
];

/** Does this input label name a monitor/loopback device, rather than a real microphone? */
export function isLoopbackLabel(label: string): boolean {
  const value = label.trim();
  if (!value) return false;
  return LOOPBACK_PATTERNS.some((pattern) => pattern.test(value));
}

interface ExtendedNavigator {
  userAgentData?: { platform?: string };
  platform?: string;
  userAgent?: string;
}

function platformSource(): ExtendedNavigator {
  if (typeof navigator === 'undefined') return {};
  return navigator as Navigator & ExtendedNavigator;
}

export function detectAudioPlatform(nav: ExtendedNavigator = platformSource()): AudioPlatform {
  const uaData = nav.userAgentData?.platform ?? '';
  const platform = (uaData || nav.platform || '').toLowerCase();
  const ua = (nav.userAgent ?? '').toLowerCase();
  if (platform.includes('android') || ua.includes('android')) return 'android';
  if (platform.includes('win') || ua.includes('windows')) return 'windows';
  if (platform.includes('mac') || ua.includes('macintosh')) return 'macos';
  if (platform.includes('cros') || ua.includes('cros')) return 'chromeos';
  if (platform.includes('linux') || ua.includes('linux')) return 'linux';
  return 'other';
}

export function detectBrowserFamily(ua: string = platformSource().userAgent ?? ''): BrowserFamily {
  const value = ua.toLowerCase();
  if (!value) return 'other';
  if (value.includes('firefox') || value.includes('fxios')) return 'firefox';
  if (value.includes('edg/') || value.includes('chrome') || value.includes('chromium')) {
    return 'chromium';
  }
  if (value.includes('safari')) return 'safari';
  return 'other';
}

export function readSystemAudioEnvironment(
  loopbackInputs = 0,
  nav: ExtendedNavigator = platformSource(),
): SystemAudioEnvironment {
  const hasMedia =
    typeof navigator !== 'undefined' && typeof navigator.mediaDevices !== 'undefined';
  return {
    platform: detectAudioPlatform(nav),
    browser: detectBrowserFamily(nav.userAgent ?? ''),
    displayCapture: hasMedia && typeof navigator.mediaDevices.getDisplayMedia === 'function',
    userMedia: hasMedia && typeof navigator.mediaDevices.getUserMedia === 'function',
    loopbackInputs: Math.max(0, loopbackInputs),
  };
}

function linuxSetup(): string {
  return [
    'Linux loopback (PulseAudio or PipeWire):',
    'pactl load-module module-remap-source master="$(pactl get-default-sink).monitor" source_name=ezdit_system source_properties=device.description=ezdit-system',
    'Reload the recorder, then pick “ezdit-system” under System audio source. Grant microphone permission once if the device list is empty.',
  ].join('\n');
}

function macosSetup(): string {
  return [
    'macOS loopback:',
    'Install BlackHole (or Loopback), then create a Multi-Output Device in Audio MIDI Setup that includes your speakers and BlackHole.',
    'Pick BlackHole under System audio source.',
  ].join('\n');
}

/** What this browser/platform can actually deliver for system audio. */
export function describeSystemAudio(env: SystemAudioEnvironment): SystemAudioCapability {
  const chromium = env.browser === 'chromium';
  const nativeScreen = chromium && (env.platform === 'windows' || env.platform === 'chromeos');
  const tab = chromium && env.platform !== 'android';
  const loopback = env.userMedia && env.loopbackInputs > 0;
  // Chromium's `windowAudio` hint exists from Chrome 141, but the underlying OS loopback is only
  // available on Windows/ChromeOS. Do not promise window audio on Linux or macOS.
  const windowAudio = nativeScreen;

  if (nativeScreen) {
    return {
      screen: true,
      window: windowAudio,
      tab,
      loopback,
      fallback: 'native',
      message:
        'Full-screen and window captures can include system audio. Tick the audio option in the picker.',
      setup: null,
    };
  }

  if (loopback) {
    return {
      screen: false,
      window: false,
      tab,
      loopback: true,
      fallback: 'loopback',
      message:
        env.platform === 'linux'
          ? 'Chrome on Linux shares tab audio only. Pick a loopback input under System audio source to record desktop sound.'
          : 'This platform shares tab audio only. Pick a loopback input under System audio source to record desktop sound.',
      setup:
        env.platform === 'linux' ? linuxSetup() : env.platform === 'macos' ? macosSetup() : null,
    };
  }

  if (tab) {
    return {
      screen: false,
      window: false,
      tab: true,
      loopback: false,
      fallback: 'tab-only',
      message:
        env.platform === 'linux'
          ? 'Chrome on Linux records audio only from browser tabs, so full-screen and window takes are silent. Use a loopback input for desktop sound.'
          : 'This browser records audio only from browser tabs. Full-screen and window takes are silent unless you use a loopback input.',
      setup:
        env.platform === 'linux' ? linuxSetup() : env.platform === 'macos' ? macosSetup() : null,
    };
  }

  return {
    screen: false,
    window: false,
    tab: false,
    loopback,
    fallback: loopback ? 'loopback' : 'none',
    message: loopback
      ? 'This browser cannot capture screen audio directly. Pick a loopback input under System audio source.'
      : 'This browser cannot record system audio. Use a Chromium browser or a loopback input.',
    setup: env.platform === 'linux' ? linuxSetup() : env.platform === 'macos' ? macosSetup() : null,
  };
}

/**
 * The exact audio constraints sent to `getDisplayMedia`. System audio must not be treated as a
 * voice call: echo cancellation, noise suppression and automatic gain would pump the music and
 * muffle game/demo sound.
 */
export function systemAudioDisplayConstraints(): SystemAudioConstraints {
  return {
    suppressLocalAudioPlayback: false,
    echoCancellation: false,
    noiseSuppression: false,
    autoGainControl: false,
    channelCount: { ideal: 2 },
    sampleRate: { ideal: 48_000 },
  };
}

export function buildDisplayAudioRequest(
  env: SystemAudioEnvironment,
  options: { includeSystemAudio?: boolean; preferSurface?: 'monitor' | 'window' | 'browser' } = {},
): DisplayAudioRequest {
  if (!options.includeSystemAudio) {
    return {
      audio: false,
      systemAudio: 'exclude',
      windowAudio: 'exclude',
      expects: 'none',
      warning: null,
    };
  }

  const capability = describeSystemAudio(env);
  if (!capability.tab) {
    return {
      audio: false,
      systemAudio: 'exclude',
      windowAudio: 'exclude',
      expects: 'none',
      warning: capability.message,
    };
  }

  const preferred = options.preferSurface;
  const expects: DisplayAudioRequest['expects'] =
    preferred === 'browser'
      ? 'tab'
      : capability.screen
        ? 'native'
        : capability.loopback
          ? 'loopback'
          : 'tab';
  const warning =
    preferred && preferred !== 'browser' && !capability.screen ? capability.message : null;

  return {
    audio: systemAudioDisplayConstraints(),
    systemAudio: 'include',
    // Chrome 141+ honours this for window sharing. Unknown values are ignored by older builds.
    windowAudio: capability.window ? 'system' : 'exclude',
    expects,
    warning,
  };
}

/** Explain why a requested audio track did not arrive, based on the surface the user picked. */
export function systemAudioResultMessage(
  env: SystemAudioEnvironment,
  surface: CaptureSurface,
  requested: boolean,
  hasAudio: boolean,
): string | null {
  if (!requested || hasAudio) return null;
  const capability = describeSystemAudio(env);

  if (surface === 'browser') {
    return 'No sound came from this tab. Tick “Share tab audio” in the picker and start again.';
  }
  if (surface === 'window') {
    if (!capability.window) {
      return env.platform === 'linux'
        ? 'Chrome on Linux cannot capture window audio. Record a browser tab with audio, or pick a loopback input under System audio source.'
        : 'This browser cannot capture window audio. Record a browser tab with audio, or pick a loopback input.';
    }
    return 'No sound came from the window. Tick “Share audio” in the picker and start again.';
  }
  if (surface === 'monitor') {
    if (capability.screen) {
      return 'No system audio track was returned. Tick “Share system audio” in the picker and start again.';
    }
    return capability.message;
  }
  return capability.message;
}

/** Choose between display audio, the user's loopback pick and an automatic loopback. Pure. */
export function planSystemAudioFallback(input: SystemAudioFallbackInput): SystemAudioFallbackPlan {
  if (!input.requested) {
    return { deviceId: null, label: null, source: 'none', warning: null };
  }
  if (input.displayHasAudio) {
    return { deviceId: null, label: null, source: 'display', warning: null };
  }

  if (input.selectedDeviceId) {
    const selected = input.loopbackDevices.find((device) => device.id === input.selectedDeviceId);
    return {
      deviceId: input.selectedDeviceId,
      label: selected?.label ?? 'selected loopback input',
      source: 'selected',
      warning: selected
        ? `System audio is recorded from “${selected.label}”.`
        : 'Recording system audio from the selected loopback input. If it fails, pick another source.',
    };
  }

  const first = input.loopbackDevices[0];
  if (first) {
    return {
      deviceId: first.id,
      label: first.label,
      source: 'auto',
      warning: `No audio came from the shared surface. System audio is recorded from the loopback input “${first.label}” instead.`,
    };
  }

  return {
    deviceId: null,
    label: null,
    source: 'none',
    warning: input.displayMessage,
  };
}

export function systemAudioInputConstraints(deviceId: string): SystemAudioConstraints {
  return {
    deviceId: { exact: deviceId },
    echoCancellation: false,
    noiseSuppression: false,
    autoGainControl: false,
    channelCount: { ideal: 2 },
    sampleRate: { ideal: 48_000 },
  };
}

/**
 * Open a loopback/monitor input as a standalone audio track. Returns `null` instead of throwing so
 * the session can keep video and report a precise warning.
 */
export async function openSystemAudioInput(deviceId: string): Promise<MediaStream | null> {
  if (
    typeof navigator === 'undefined' ||
    typeof navigator.mediaDevices?.getUserMedia !== 'function'
  ) {
    return null;
  }
  try {
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: systemAudioInputConstraints(deviceId),
      video: false,
    });
    const track = stream.getAudioTracks()[0];
    if (!track) {
      for (const extra of stream.getTracks()) extra.stop();
      return null;
    }
    track.contentHint = 'music';
    return stream;
  } catch {
    return null;
  }
}
