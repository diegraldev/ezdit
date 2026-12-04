import { isLoopbackLabel } from './systemAudio';

export interface DeviceOption {
  id: string;
  label: string;
}

export interface DeviceCatalog {
  cameras: DeviceOption[];
  microphones: DeviceOption[];
  /** Monitor/loopback inputs that mirror desktop output, used for system audio. */
  systemAudio: DeviceOption[];
}

interface MinimalDeviceInfo {
  kind: MediaDeviceKind;
  deviceId: string;
  label: string;
}

/** Stable, de-duplicated picker entries with readable fallbacks when labels are hidden. */
export function toDeviceCatalog(devices: readonly MinimalDeviceInfo[]): DeviceCatalog {
  const seen = new Set<string>();
  const cameras: DeviceOption[] = [];
  const microphones: DeviceOption[] = [];
  const systemAudio: DeviceOption[] = [];

  for (const device of devices) {
    if (seen.has(device.deviceId)) continue;
    seen.add(device.deviceId);
    if (device.kind !== 'videoinput' && device.kind !== 'audioinput') continue;
    const isCamera = device.kind === 'videoinput';
    const label = device.label.trim();
    if (!isCamera && isLoopbackLabel(label)) {
      systemAudio.push({ id: device.deviceId, label });
      continue;
    }
    const bucket = isCamera ? cameras : microphones;
    const fallback = `${isCamera ? 'Camera' : 'Microphone'} ${bucket.length + 1}`;
    bucket.push({ id: device.deviceId, label: label || fallback });
  }

  return { cameras, microphones, systemAudio };
}

export async function listDevices(): Promise<DeviceCatalog> {
  if (
    typeof navigator === 'undefined' ||
    typeof navigator.mediaDevices?.enumerateDevices !== 'function'
  ) {
    return { cameras: [], microphones: [], systemAudio: [] };
  }
  try {
    const devices = await navigator.mediaDevices.enumerateDevices();
    return toDeviceCatalog(devices);
  } catch {
    return { cameras: [], microphones: [], systemAudio: [] };
  }
}

export function cameraConstraints(deviceId?: string): MediaTrackConstraints {
  return {
    ...(deviceId ? { deviceId: { exact: deviceId } } : {}),
    width: { ideal: 1920 },
    height: { ideal: 1080 },
    frameRate: { ideal: 30, max: 60 },
  };
}

export function microphoneConstraints(deviceId?: string): MediaTrackConstraints {
  return {
    ...(deviceId ? { deviceId: { exact: deviceId } } : {}),
    echoCancellation: true,
    noiseSuppression: true,
    autoGainControl: true,
    channelCount: 1,
  };
}
