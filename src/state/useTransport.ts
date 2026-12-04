import { useSyncExternalStore } from 'react';
import { transport } from '@/state/transport';

export function useTransportPlaying(): boolean {
  return useSyncExternalStore(
    (listener) => transport.subscribe(listener),
    () => transport.playing,
  );
}

export function useTransportTime(): number {
  return useSyncExternalStore(
    (listener) => transport.subscribe(listener),
    () => transport.time,
  );
}
