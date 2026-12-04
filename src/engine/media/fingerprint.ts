export interface FingerprintSource {
  name: string;
  size: number;
  lastModified: number;
}

/**
 * Stable cache key for a source file. Two imports of the same byte-for-byte
 * file share thumbnails and waveforms; the file itself is never hashed.
 */
export function fingerprintFile(file: FingerprintSource): string {
  const name = file.name.trim().toLowerCase().replace(/\s+/g, '_');
  return `${name}:${file.size}:${Math.trunc(file.lastModified)}`;
}
