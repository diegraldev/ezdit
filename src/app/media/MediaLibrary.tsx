import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { applyKeystrokesFromTelemetry, applySfxFromTelemetry } from '@/editor/keys/generate';
import { ensureSfxAssets, isSfxAssetId } from '@/engine/media/sfxAssets';
import { importRecordingAssets, loadRecordedFile } from '@/recorder/importRecording';
import type { RecordingResult } from '@/recorder/types';
import { useProjectStore } from '@/state/projectStore';
import { DEFAULT_KEYSTROKE_STYLE } from '@/state/schema';
import { transport } from '@/state/transport';
import { storageErrorMessage } from '@/storage/errors';
import {
  deleteMediaAsset,
  getMediaBlob,
  listMediaAssets,
  putMediaAsset,
  updateMediaAsset,
} from '@/storage/media';
import { toast } from '@/ui/toast';
import { applyAutoZoomToRecording } from './autoZoom';
import { isAutoZoomEnabled } from './companion';
import { forgetMediaAsset, getMediaEngine } from './engine';
import { commitPlacement } from './insert';
import { loadKeysPreferences } from './keysPreferences';
import { findClipIdForMedia, insertMediaAssets } from './placement';
import {
  binAssetFromRecording,
  placementAssetFromRecording,
  recordingImportWarning,
} from './recordingImport';
import {
  baseName,
  isSupportedMediaFile,
  MEDIA_ACCEPT,
  type MediaAsset,
  type MediaKind,
  mediaKindFor,
  type VoiceoverTake,
} from './types';
import { mediaAssetFromStored, mergeMediaAssets, releaseAssetUrls } from './urls';

export type MediaLibraryStatus = 'restoring' | 'importing' | 'empty' | 'ready';

interface MediaLibraryValue {
  assets: MediaAsset[];
  /** Coarse state for the media bin's skeleton and empty presentation. */
  status: MediaLibraryStatus;
  importing: boolean;
  selectedId: string | null;
  selectAsset: (id: string | null) => void;
  importFiles: (files: FileList | File[]) => Promise<void>;
  openPicker: (accept?: string) => void;
  removeAsset: (id: string) => void;
  addVoiceover: (take: VoiceoverTake) => MediaAsset;
}

const MediaLibraryContext = createContext<MediaLibraryValue | null>(null);

type ProbeResult = {
  duration?: number;
  width?: number;
  height?: number;
  thumbnailUrl?: string;
};

function waitForMedia(element: HTMLMediaElement, event: string, timeout = 8000): Promise<void> {
  return new Promise((resolve, reject) => {
    let settled = false;
    const finish = (error?: Error) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      element.removeEventListener(event, onEvent);
      element.removeEventListener('error', onError);
      if (error) reject(error);
      else resolve();
    };
    const onEvent = () => finish();
    const onError = () => finish(new Error('The browser could not read this file.'));
    const timer = window.setTimeout(
      () => finish(new Error('Reading this file timed out.')),
      timeout,
    );
    element.addEventListener(event, onEvent);
    element.addEventListener('error', onError);
  });
}

async function probeImage(url: string): Promise<ProbeResult> {
  const image = new Image();
  image.src = url;
  await image.decode();
  return { width: image.naturalWidth, height: image.naturalHeight, thumbnailUrl: url };
}

async function probeVideo(url: string): Promise<ProbeResult> {
  const video = document.createElement('video');
  video.preload = 'metadata';
  video.muted = true;
  video.playsInline = true;
  video.src = url;
  video.load();
  await waitForMedia(video, 'loadedmetadata');

  const duration = Number.isFinite(video.duration) ? video.duration : undefined;
  const width = video.videoWidth || undefined;
  const height = video.videoHeight || undefined;
  let thumbnailUrl: string | undefined;

  try {
    const target = duration ? Math.min(Math.max(duration * 0.08, 0.05), 1.5) : 0.05;
    const seeked = waitForMedia(video, 'seeked', 4000);
    video.currentTime = target;
    await seeked;
    if (video.videoWidth > 0 && video.videoHeight > 0) {
      const canvas = document.createElement('canvas');
      canvas.width = 480;
      canvas.height = 270;
      const context = canvas.getContext('2d');
      if (context) {
        const sourceRatio = video.videoWidth / video.videoHeight;
        const targetRatio = canvas.width / canvas.height;
        let drawWidth = canvas.width;
        let drawHeight = canvas.height;
        if (sourceRatio > targetRatio) drawHeight = canvas.width / sourceRatio;
        else drawWidth = canvas.height * sourceRatio;
        context.drawImage(
          video,
          (canvas.width - drawWidth) / 2,
          (canvas.height - drawHeight) / 2,
          drawWidth,
          drawHeight,
        );
        const blob = await new Promise<Blob | null>((resolve) =>
          canvas.toBlob(resolve, 'image/webp', 0.82),
        );
        if (blob) thumbnailUrl = URL.createObjectURL(blob);
      }
    }
  } catch {
    thumbnailUrl = undefined;
  } finally {
    video.removeAttribute('src');
    video.load();
  }

  return { duration, width, height, thumbnailUrl };
}

async function probeAudio(url: string): Promise<ProbeResult> {
  const audio = document.createElement('audio');
  audio.preload = 'metadata';
  audio.src = url;
  await waitForMedia(audio, 'loadedmetadata');
  const duration = Number.isFinite(audio.duration) ? audio.duration : undefined;
  audio.removeAttribute('src');
  audio.load();
  return { duration };
}

async function probeMedia(kind: MediaKind, url: string): Promise<ProbeResult> {
  try {
    if (kind === 'image') return await probeImage(url);
    if (kind === 'video') return await probeVideo(url);
    return await probeAudio(url);
  } catch {
    return {};
  }
}

function describeError(cause: unknown): string {
  if (cause instanceof Error && cause.message) return cause.message;
  return 'The file could not be read.';
}

/**
 * Local media library for the shell. Owns object URLs and thumbnails, restores the OPFS registry
 * after a reload and listens for finished recordings.
 */
export function MediaLibraryProvider({ children }: { children: ReactNode }) {
  const [assets, setAssets] = useState<MediaAsset[]>([]);
  const [restoring, setRestoring] = useState(true);
  const [importingCount, setImportingCount] = useState(0);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const assetsRef = useRef<MediaAsset[]>([]);

  useEffect(() => {
    assetsRef.current = assets;
  }, [assets]);

  useEffect(() => {
    const mounted = assetsRef;
    return () => {
      for (const asset of mounted.current) releaseAssetUrls(asset);
    };
  }, []);

  // Restore the bin from OPFS/IndexedDB. The engine is not loaded here; clips hydrate their own
  // media ids on demand, so startup stays light even with a large library.
  useEffect(() => {
    let cancelled = false;
    const created: MediaAsset[] = [];
    void (async () => {
      try {
        const stored = await listMediaAssets();
        for (const record of stored) {
          if (cancelled) break;
          // Bundled SFX are editor assets, not user media; keep them out of the bin.
          if (isSfxAssetId(record.id)) continue;
          const file = await getMediaBlob(record.id);
          if (!file) continue;
          const asset = mediaAssetFromStored(record, file);
          if (!asset) continue;
          created.push(asset);
        }
        if (cancelled) {
          for (const asset of created) releaseAssetUrls(asset);
          return;
        }
        if (created.length > 0) {
          setAssets((current) => mergeMediaAssets(current, created));
        }
      } catch (cause) {
        if (!cancelled) {
          toast.error('Media library could not be restored', storageErrorMessage(cause));
        }
      } finally {
        if (!cancelled) setRestoring(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const selectAsset = useCallback((id: string | null) => setSelectedId(id), []);

  const removeAsset = useCallback((id: string) => {
    void getMediaEngine()
      .then((instance) => instance.removeAsset(id))
      .catch(() => {
        // The asset may not have reached the engine; storage and UI cleanup still run.
      });
    forgetMediaAsset(id);
    void deleteMediaAsset(id).catch((cause: unknown) => {
      toast.error('Could not remove this media from storage', storageErrorMessage(cause));
    });
    setAssets((current) => {
      const target = current.find((asset) => asset.id === id);
      if (target) releaseAssetUrls(target);
      return current.filter((asset) => asset.id !== id);
    });
    setSelectedId((current) => (current === id ? null : current));
  }, []);

  const importFiles = useCallback(async (files: FileList | File[]) => {
    const list = Array.from(files);
    const supported = list.filter((file) => isSupportedMediaFile(file));
    const skipped = list.length - supported.length;
    if (supported.length === 0) {
      toast.error(
        'No supported media in that drop',
        'Import MP4, WebM, MOV, PNG, JPG, WebP, MP3, WAV or M4A files.',
      );
      return;
    }
    if (skipped > 0) {
      toast.info(
        `${skipped} file${skipped === 1 ? '' : 's'} skipped`,
        'Only video, image and audio files can be imported.',
      );
    }

    setImportingCount((count) => count + supported.length);
    for (const file of supported) {
      const kind = mediaKindFor(file);
      try {
        if (!kind) continue;
        const url = URL.createObjectURL(file);
        const id = crypto.randomUUID();
        let engineMeta: { duration?: number; width?: number; height?: number } = {};
        try {
          const instance = await getMediaEngine();
          const imported = await instance.importFile(file, { id });
          engineMeta = {
            duration: imported.metadata.duration || undefined,
            width: imported.metadata.width || undefined,
            height: imported.metadata.height || undefined,
          };
        } catch (cause) {
          // The bin still works with browser metadata; the engine retries on demand.
          toast.error(`${file.name} may not preview`, describeError(cause));
        }

        const asset: MediaAsset = {
          id,
          name: baseName(file.name) || 'Untitled',
          kind,
          size: file.size,
          mimeType: file.type || kind,
          url,
          addedAt: Date.now(),
          source: 'import',
        };
        const meta = await probeMedia(kind, url);
        const duration = meta.duration ?? engineMeta.duration;
        const complete: MediaAsset = {
          ...asset,
          ...(duration !== undefined ? { duration } : {}),
          ...((meta.width ?? engineMeta.width) ? { width: meta.width ?? engineMeta.width } : {}),
          ...((meta.height ?? engineMeta.height)
            ? { height: meta.height ?? engineMeta.height }
            : {}),
          ...((meta.thumbnailUrl ?? (kind === 'image' ? url : undefined))
            ? { thumbnailUrl: meta.thumbnailUrl ?? url }
            : {}),
        };

        // Persist under the same id the clips reference, so a reload can restore the bytes.
        await putMediaAsset(file, {
          id,
          name: complete.name,
          mimeType: complete.mimeType,
          source: 'import',
          ...(complete.duration !== undefined ? { duration: complete.duration } : {}),
        }).catch((cause: unknown) => {
          toast.error(
            'Imported, but not saved for reload',
            `${complete.name}: ${storageErrorMessage(cause)}`,
          );
        });

        setAssets((current) => mergeMediaAssets(current, [complete]));
        setSelectedId(complete.id);
      } finally {
        setImportingCount((count) => Math.max(0, count - 1));
      }
    }
  }, []);

  const openPicker = useCallback((accept = MEDIA_ACCEPT) => {
    const input = inputRef.current;
    if (!input) return;
    input.accept = accept;
    input.value = '';
    input.click();
  }, []);

  const addVoiceover = useCallback((take: VoiceoverTake): MediaAsset => {
    const url = URL.createObjectURL(take.blob);
    const id = crypto.randomUUID();
    const asset: MediaAsset = {
      id,
      name: take.name || 'Voiceover',
      kind: 'audio',
      size: take.blob.size,
      mimeType: take.blob.type || 'audio/webm',
      url,
      duration: take.duration,
      addedAt: Date.now(),
      source: 'voiceover',
    };
    const file = new File([take.blob], `${asset.name}.webm`, {
      type: asset.mimeType,
    });
    void getMediaEngine()
      .then((instance) => instance.importFile(file, { id }))
      .catch((cause: unknown) => {
        toast.error('Voiceover could not be prepared', describeError(cause));
      });
    void putMediaAsset(file, {
      id,
      name: asset.name,
      mimeType: asset.mimeType,
      source: 'voiceover',
      duration: take.duration,
    }).catch((cause: unknown) => {
      toast.error('Voiceover was not saved for reload', storageErrorMessage(cause));
    });
    setAssets((current) => mergeMediaAssets(current, [asset]));
    setSelectedId(asset.id);
    return asset;
  }, []);

  // A finished take already lives in OPFS; register it with the shared engine, add it to the
  // bin and place screen/webcam/mic/system clips on the timeline as one undo entry.
  useEffect(() => {
    const onRecording = (event: Event) => {
      const result = (event as CustomEvent<RecordingResult>).detail;
      if (!result?.screen) return;
      void (async () => {
        try {
          const engine = await getMediaEngine();
          const imported = await importRecordingAssets(result, engine, async (asset) => {
            const file = await loadRecordedFile(asset);
            if (asset.url) URL.revokeObjectURL(asset.url);
            return file;
          });

          const warning = recordingImportWarning(imported);
          if (imported.imported.length === 0) {
            toast.error(
              'Recording could not be imported',
              warning ?? 'No recorded files were found in local storage.',
            );
            return;
          }

          const binAssets = imported.imported.map((entry) => binAssetFromRecording(entry));
          setAssets((current) => mergeMediaAssets(current, binAssets));
          setSelectedId(binAssets[0]?.id ?? null);
          // The recorder registers bytes before the engine probes them; persist the real
          // duration so reloading and inserting the take later uses the right length.
          await Promise.all(
            binAssets.map((asset) =>
              updateMediaAsset(asset.id, {
                name: asset.name,
                ...(asset.duration !== undefined ? { duration: asset.duration } : {}),
              }),
            ),
          ).catch((cause: unknown) => {
            toast.error('Recording duration was not saved', storageErrorMessage(cause));
          });

          const project = useProjectStore.getState().project;
          const placement = imported.imported.map(placementAssetFromRecording);
          const placed = insertMediaAssets(project, placement, {
            at: transport.time,
            canvas: project.canvas,
          });

          // The take is placed first; generated zooms ride along in the same undo entry. A missing
          // screen import or a telemetry problem must never discard the recording.
          const screenEntry = imported.imported.find((entry) => entry.recorded.kind === 'screen');
          const autoZoom = isAutoZoomEnabled();
          let finalProject = placed.project;
          let addedZooms = 0;
          let screenClipPlaced = false;
          let autoZoomError: string | null = null;
          if (autoZoom && screenEntry) {
            try {
              const applied = applyAutoZoomToRecording(
                finalProject,
                screenEntry.recorded.id,
                result.telemetry,
              );
              finalProject = applied.project;
              addedZooms = applied.added;
              screenClipPlaced = applied.screenClipId !== null;
            } catch (cause) {
              autoZoomError = describeError(cause);
            }
          }

          // Keystroke overlay + click/typing SFX come from the same stored telemetry, so a take
          // can be regenerated later. Both ride in the placement's single undo entry.
          const keysPreferences = loadKeysPreferences();
          let addedKeys = 0;
          let addedClicks = 0;
          let addedBursts = 0;
          let keysError: string | null = null;
          let sfxUnavailable = false;
          const screenClipId = screenEntry
            ? findClipIdForMedia(finalProject, screenEntry.recorded.id)
            : null;
          if (screenClipId && (keysPreferences.overlay || keysPreferences.sfx)) {
            try {
              if (keysPreferences.sfx) {
                const assets = await ensureSfxAssets();
                sfxUnavailable = assets.missing.length > 0;
              }
              if (keysPreferences.overlay) {
                const keys = applyKeystrokesFromTelemetry(
                  finalProject,
                  screenClipId,
                  result.telemetry,
                );
                finalProject = {
                  ...keys.project,
                  keystrokeStyle: keys.project.keystrokeStyle ?? { ...DEFAULT_KEYSTROKE_STYLE },
                };
                addedKeys = keys.added;
              }
              if (keysPreferences.sfx && !sfxUnavailable) {
                const sfx = applySfxFromTelemetry(finalProject, screenClipId, result.telemetry);
                if (sfx.ok) {
                  finalProject = sfx.project;
                  addedClicks = sfx.clicks;
                  addedBursts = sfx.bursts;
                }
              }
            } catch (cause) {
              keysError = describeError(cause);
            }
          }

          const first = placed.clips[0]?.clipId;
          if (commitPlacement(finalProject, first)) {
            toast.success(
              'Recording added to the timeline',
              `${binAssets.length} source${binAssets.length === 1 ? '' : 's'} imported.`,
            );
          }
          if (autoZoom && screenClipPlaced) {
            if (addedZooms > 0) {
              toast.success(
                `${addedZooms} auto-zoom block${addedZooms === 1 ? '' : 's'} added`,
                'Generated from the clicks in this take. Fine-tune them in the Effects lane.',
              );
            } else {
              toast.info(
                'No clicks detected — no auto-zoom added',
                'The take is on the timeline without zoom blocks.',
              );
            }
          }
          if (autoZoomError) toast.error('Auto-zoom could not be added', autoZoomError);
          if (addedKeys > 0 || addedClicks > 0 || addedBursts > 0) {
            toast.success(
              'Keystrokes and SFX added',
              `${addedKeys} key block${addedKeys === 1 ? '' : 's'} · ${addedClicks} click${
                addedClicks === 1 ? '' : 's'
              } · ${addedBursts} typing burst${addedBursts === 1 ? '' : 's'}. Edit them in the Keys lane and SFX tracks.`,
            );
          }
          if (keysError) toast.error('Keys could not be generated', keysError);
          if (sfxUnavailable) {
            toast.error(
              'SFX sounds were not added',
              'The bundled click/typing files could not be loaded. Check that /sounds is served.',
            );
          }
          if (warning) toast.error('Part of the recording was not imported', warning);
        } catch (cause) {
          toast.error('Recording could not be imported', describeError(cause));
        }
      })();
    };
    window.addEventListener('ezdit:recording', onRecording);
    return () => window.removeEventListener('ezdit:recording', onRecording);
  }, []);

  const value = useMemo<MediaLibraryValue>(() => {
    const status: MediaLibraryStatus =
      importingCount > 0
        ? 'importing'
        : restoring
          ? 'restoring'
          : assets.length === 0
            ? 'empty'
            : 'ready';
    return {
      assets,
      status,
      importing: importingCount > 0,
      selectedId,
      selectAsset,
      importFiles,
      openPicker,
      removeAsset,
      addVoiceover,
    };
  }, [
    addVoiceover,
    assets,
    importFiles,
    importingCount,
    openPicker,
    removeAsset,
    restoring,
    selectAsset,
    selectedId,
  ]);

  return (
    <MediaLibraryContext.Provider value={value}>
      {children}
      <input
        ref={inputRef}
        type="file"
        multiple
        accept={MEDIA_ACCEPT}
        className="hidden"
        aria-hidden
        tabIndex={-1}
        onChange={(event) => {
          if (event.target.files) void importFiles(event.target.files);
        }}
      />
    </MediaLibraryContext.Provider>
  );
}

export function useMediaLibrary(): MediaLibraryValue {
  const value = useContext(MediaLibraryContext);
  if (!value) throw new Error('useMediaLibrary must be used inside MediaLibraryProvider');
  return value;
}
