import { describe, expect, it } from 'vitest';
import { cameraConstraints, microphoneConstraints, toDeviceCatalog } from './devices';

const device = (
  kind: MediaDeviceKind,
  deviceId: string,
  label: string,
): { kind: MediaDeviceKind; deviceId: string; label: string } => ({ kind, deviceId, label });

describe('toDeviceCatalog', () => {
  it('splits cameras and microphones and keeps stable ids', () => {
    const catalog = toDeviceCatalog([
      device('videoinput', 'cam-1', 'FaceTime HD'),
      device('audioinput', 'mic-1', 'MacBook Pro Mic'),
      device('audiooutput', 'speaker-1', 'Speakers'),
    ]);
    expect(catalog.cameras).toEqual([{ id: 'cam-1', label: 'FaceTime HD' }]);
    expect(catalog.microphones).toEqual([{ id: 'mic-1', label: 'MacBook Pro Mic' }]);
  });

  it('de-duplicates and falls back when labels are hidden', () => {
    const catalog = toDeviceCatalog([
      device('videoinput', 'cam-1', ''),
      device('videoinput', 'cam-1', 'Duplicate'),
      device('audioinput', '', ''),
    ]);
    expect(catalog.cameras).toEqual([{ id: 'cam-1', label: 'Camera 1' }]);
    expect(catalog.microphones).toEqual([{ id: '', label: 'Microphone 1' }]);
  });
});

describe('constraints', () => {
  it('pins an exact device when one is selected', () => {
    expect(cameraConstraints('cam-1').deviceId).toEqual({ exact: 'cam-1' });
    expect(microphoneConstraints('mic-1').deviceId).toEqual({ exact: 'mic-1' });
    expect(cameraConstraints().deviceId).toBeUndefined();
  });
});
