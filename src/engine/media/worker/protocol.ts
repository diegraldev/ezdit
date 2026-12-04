import type { MediaKind } from '../types';

export interface FilmstripWorkerSpec {
  kind: MediaKind;
  times: number[];
  width: number;
  height?: number;
  quality: number;
}

export interface PeaksWorkerSpec {
  buckets: number;
  start: number;
  end: number;
}

export type MediaWorkerRequest =
  | { type: 'filmstrip'; id: number; file: File; spec: FilmstripWorkerSpec }
  | { type: 'peaks'; id: number; file: File; spec: PeaksWorkerSpec };

export interface FilmstripWorkerResult {
  width: number;
  height: number;
  frames: Array<{ time: number; buffer: ArrayBuffer }>;
}

export interface PeaksWorkerResult {
  sampleRate: number;
  channels: number;
  duration: number;
  start: number;
  buckets: number;
  peaks: ArrayBuffer;
}

export type MediaWorkerResponse =
  | ({ type: 'filmstrip'; id: number } & FilmstripWorkerResult)
  | ({ type: 'peaks'; id: number } & PeaksWorkerResult)
  | { type: 'error'; id: number; message: string; code?: string };
