import { describe, expect, it } from 'vitest';
import type { DeviceOption } from './devices';
import {
  buildDisplayAudioRequest,
  describeSystemAudio,
  detectAudioPlatform,
  detectBrowserFamily,
  isLoopbackLabel,
  planSystemAudioFallback,
  type SystemAudioEnvironment,
  systemAudioDisplayConstraints,
  systemAudioInputConstraints,
  systemAudioResultMessage,
} from './systemAudio';

const loopback: DeviceOption = { id: 'mon-1', label: 'Monitor of Built-in Audio' };

function env(overrides: Partial<SystemAudioEnvironment> = {}): SystemAudioEnvironment {
  return {
    platform: 'linux',
    browser: 'chromium',
    displayCapture: true,
    userMedia: true,
    loopbackInputs: 0,
    ...overrides,
  };
}

describe('loopback detection', () => {
  it('recognises monitor and virtual cable labels', () => {
    expect(isLoopbackLabel('Monitor of Built-in Audio Analog Stereo')).toBe(true);
    expect(isLoopbackLabel('alsa_output.pci-0000_00_1b.0.analog-stereo.monitor')).toBe(true);
    expect(isLoopbackLabel('BlackHole 2ch')).toBe(true);
    expect(isLoopbackLabel('ezdit-system')).toBe(true);
    expect(isLoopbackLabel('CABLE Output (VB-Audio Virtual Cable)')).toBe(true);
    expect(isLoopbackLabel('MacBook Pro Microphone')).toBe(false);
    expect(isLoopbackLabel('')).toBe(false);
  });

  it('detects platform and browser families', () => {
    expect(detectAudioPlatform({ platform: 'Linux x86_64' })).toBe('linux');
    expect(detectAudioPlatform({ platform: 'Win32' })).toBe('windows');
    expect(detectAudioPlatform({ platform: 'MacIntel' })).toBe('macos');
    expect(detectAudioPlatform({ userAgent: 'Mozilla/5.0 (Android 14)' })).toBe('android');
    expect(detectBrowserFamily('Mozilla/5.0 Chrome/140 Safari/537.36')).toBe('chromium');
    expect(detectBrowserFamily('Mozilla/5.0 Version/18 Safari/605.1')).toBe('safari');
    expect(detectBrowserFamily('Mozilla/5.0 Firefox/128.0')).toBe('firefox');
  });
});

describe('describeSystemAudio', () => {
  it('reports native screen audio on Windows Chromium', () => {
    const capability = describeSystemAudio(env({ platform: 'windows' }));
    expect(capability.screen).toBe(true);
    expect(capability.window).toBe(true);
    expect(capability.fallback).toBe('native');
    expect(capability.message).toMatch(/Full-screen and window/);
  });

  it('reports tab-only audio on Linux without a loopback', () => {
    const capability = describeSystemAudio(env());
    expect(capability.screen).toBe(false);
    expect(capability.window).toBe(false);
    expect(capability.tab).toBe(true);
    expect(capability.fallback).toBe('tab-only');
    expect(capability.message).toMatch(/Linux/);
    expect(capability.setup).toMatch(/pactl/);
  });

  it('prefers a loopback source when one is present', () => {
    const capability = describeSystemAudio(env({ loopbackInputs: 1 }));
    expect(capability.loopback).toBe(true);
    expect(capability.fallback).toBe('loopback');
    expect(capability.message).toMatch(/loopback input/);
  });

  it('never promises display audio from Firefox or Safari', () => {
    expect(describeSystemAudio(env({ platform: 'windows', browser: 'firefox' })).fallback).toBe(
      'none',
    );
    expect(describeSystemAudio(env({ platform: 'macos', browser: 'safari' })).fallback).toBe(
      'none',
    );
  });
});

describe('buildDisplayAudioRequest', () => {
  it('requests audio with speech processing disabled', () => {
    const request = buildDisplayAudioRequest(env({ platform: 'windows' }), {
      includeSystemAudio: true,
      preferSurface: 'monitor',
    });
    expect(request.audio).not.toBe(false);
    expect(request.systemAudio).toBe('include');
    expect(request.windowAudio).toBe('system');
    expect(request.expects).toBe('native');
    expect(request.warning).toBeNull();
    expect(systemAudioDisplayConstraints()).toMatchObject({
      echoCancellation: false,
      noiseSuppression: false,
      autoGainControl: false,
      suppressLocalAudioPlayback: false,
      channelCount: { ideal: 2 },
      sampleRate: { ideal: 48_000 },
    });
  });

  it('asks for audio on Linux but warns that full-screen picks are silent', () => {
    const request = buildDisplayAudioRequest(env({ loopbackInputs: 1 }), {
      includeSystemAudio: true,
      preferSurface: 'monitor',
    });
    expect(request.audio).not.toBe(false);
    expect(request.systemAudio).toBe('include');
    expect(request.windowAudio).toBe('exclude');
    expect(request.expects).toBe('loopback');
    expect(request.warning).toMatch(/loopback input/);
  });

  it('does not request audio in browsers without display audio support', () => {
    const request = buildDisplayAudioRequest(env({ browser: 'firefox' }), {
      includeSystemAudio: true,
    });
    expect(request.audio).toBe(false);
    expect(request.systemAudio).toBe('exclude');
    expect(request.warning).toMatch(/cannot record system audio/);
  });

  it('honours an explicit opt-out', () => {
    const request = buildDisplayAudioRequest(env({ platform: 'windows' }), {
      includeSystemAudio: false,
    });
    expect(request.audio).toBe(false);
    expect(request.systemAudio).toBe('exclude');
    expect(request.expects).toBe('none');
  });
});

describe('systemAudioResultMessage', () => {
  it('explains missing tab audio without blaming the platform', () => {
    expect(systemAudioResultMessage(env(), 'browser', true, false)).toMatch(/Share tab audio/);
  });

  it('explains why window audio is missing on Linux', () => {
    const message = systemAudioResultMessage(env(), 'window', true, false);
    expect(message).toMatch(/cannot capture window audio/);
    expect(message).toMatch(/loopback input/);
  });

  it('asks for the system audio checkbox on Windows monitors', () => {
    const message = systemAudioResultMessage(env({ platform: 'windows' }), 'monitor', true, false);
    expect(message).toMatch(/Share system audio/);
  });

  it('stays quiet when audio arrived or was not requested', () => {
    expect(systemAudioResultMessage(env(), 'monitor', true, true)).toBeNull();
    expect(systemAudioResultMessage(env(), 'monitor', false, false)).toBeNull();
  });
});

describe('planSystemAudioFallback', () => {
  it('uses display audio when the picker delivered it', () => {
    expect(
      planSystemAudioFallback({
        requested: true,
        displayHasAudio: true,
        loopbackDevices: [loopback],
        displayMessage: null,
      }),
    ).toEqual({ deviceId: null, label: null, source: 'display', warning: null });
  });

  it('honours the user pick and reports it', () => {
    const plan = planSystemAudioFallback({
      requested: true,
      displayHasAudio: false,
      selectedDeviceId: 'mon-1',
      loopbackDevices: [loopback],
      displayMessage: 'no audio',
    });
    expect(plan.deviceId).toBe('mon-1');
    expect(plan.source).toBe('selected');
    expect(plan.warning).toMatch(/Monitor of Built-in Audio/);
  });

  it('falls back to the first loopback and says so', () => {
    const plan = planSystemAudioFallback({
      requested: true,
      displayHasAudio: false,
      loopbackDevices: [loopback],
      displayMessage: 'no audio',
    });
    expect(plan.deviceId).toBe('mon-1');
    expect(plan.source).toBe('auto');
    expect(plan.warning).toMatch(/No audio came from the shared surface/);
  });

  it('returns the precise display message when no loopback exists', () => {
    const plan = planSystemAudioFallback({
      requested: true,
      displayHasAudio: false,
      loopbackDevices: [],
      displayMessage: 'Chrome on Linux records audio only from browser tabs.',
    });
    expect(plan.deviceId).toBeNull();
    expect(plan.source).toBe('none');
    expect(plan.warning).toMatch(/browser tabs/);
  });
});

describe('systemAudioInputConstraints', () => {
  it('pins the loopback device and bypasses voice processing', () => {
    expect(systemAudioInputConstraints('mon-1')).toMatchObject({
      deviceId: { exact: 'mon-1' },
      echoCancellation: false,
      noiseSuppression: false,
      autoGainControl: false,
      channelCount: { ideal: 2 },
    });
  });
});
