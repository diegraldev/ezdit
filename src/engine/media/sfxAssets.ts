/**
 * Bundled SFX assets: bytes live in `public/sounds`, but the editor treats them
 * as ordinary OPFS media so preview audio and export decode them through the
 * same engine as every other clip.
 *
 * Registration is idempotent and keyed by the deterministic ids the SFX
 * generator writes into `clip.mediaId`.
 */

import { getMediaAsset, putMediaAsset } from '@/storage/media';
import { ensureMediaAsset, getMediaEngine } from './session';

export interface SfxAssetSpec {
  id: string;
  /** File name inside `public/sounds`. */
  file: string;
  name: string;
  /** Seconds; the audio engine uses it as a clip-length hint. */
  duration: number;
}

export const SFX_ASSETS: readonly SfxAssetSpec[] = [
  { id: 'sfx-click', file: 'click.wav', name: 'SFX · click', duration: 0.07 },
  { id: 'sfx-typing', file: 'typing.wav', name: 'SFX · typing', duration: 2.6 },
];

export interface SfxAssetResult {
  /** Assets available in the registry after the call. */
  registered: string[];
  /** Assets that could not be fetched or stored. */
  missing: string[];
}

function soundBaseUrl(): string {
  const base =
    typeof document === 'undefined' ? 'http://localhost/' : document.baseURI || 'http://localhost/';
  return new URL('sounds/', base).href;
}

async function loadAsset(spec: SfxAssetSpec, baseUrl: string): Promise<boolean> {
  const existing = await getMediaAsset(spec.id);
  if (existing) {
    await ensureMediaAsset(spec.id);
    return true;
  }

  const response = await fetch(`${baseUrl}${spec.file}`);
  if (!response.ok) return false;
  const blob = await response.blob();
  const file = new File([blob], spec.file, { type: blob.type || 'audio/wav' });
  await putMediaAsset(file, {
    id: spec.id,
    name: spec.name,
    mimeType: 'audio/wav',
    source: 'import',
    duration: spec.duration,
  });
  const engine = await getMediaEngine();
  await engine.importFile(file, { id: spec.id });
  return true;
}

/**
 * Ensure the bundled click/typing beds are registered. Safe to call before
 * every generation; already-stored assets are only re-hydrated in the engine.
 */
export async function ensureSfxAssets(baseUrl = soundBaseUrl()): Promise<SfxAssetResult> {
  const registered: string[] = [];
  const missing: string[] = [];
  await Promise.all(
    SFX_ASSETS.map(async (spec) => {
      try {
        const ok = await loadAsset(spec, baseUrl);
        if (ok) registered.push(spec.id);
        else missing.push(spec.id);
      } catch {
        missing.push(spec.id);
      }
    }),
  );
  return { registered, missing };
}

/** `true` when an asset id is one of the bundled SFX beds. */
export function isSfxAssetId(id: string): boolean {
  return SFX_ASSETS.some((spec) => spec.id === id);
}
