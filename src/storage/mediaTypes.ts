/**
 * Metadata for one OPFS-backed media file. The bytes live in `media/<id>`; this record lives in
 * IndexedDB so the media bin can render without touching OPFS.
 */
export interface MediaAsset {
  id: string;
  name: string;
  mimeType: string;
  /** Bytes written, in bytes. */
  size: number;
  /** ISO timestamp. */
  createdAt: string;
  /** Duration in seconds when known (video/audio). */
  duration?: number;
  /** Where the asset came from, e.g. `recording` or `import`. */
  source?: string;
  /** Optional telemetry track id produced alongside a recording. */
  telemetryId?: string;
}

export interface MediaWriteOptions {
  name?: string;
  mimeType?: string;
  source?: string;
  duration?: number;
  telemetryId?: string;
}

/** Chunks accepted by a streaming writer (recorder output, fetch streams, ...). */
export type MediaChunk = Blob | ArrayBuffer | ArrayBufferView;
