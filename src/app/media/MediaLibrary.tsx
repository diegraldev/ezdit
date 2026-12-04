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
import { toast } from '@/ui/toast';
import {
  baseName,
  isSupportedMediaFile,
  MEDIA_ACCEPT,
  type MediaAsset,
  type MediaKind,
  mediaKindFor,
  type VoiceoverTake,
} from './types';

interface MediaLibraryValue {
  assets: MediaAsset[];
  importing: boolean;
  selectedId: string | null;
  selectAsset: (id: string | null) => void;
  importFiles: (files: FileList | File[]) => Promise<void>;
  openPicker: (accept?: string) => void;
  removeAsset: (id: string) => void;
  addVoiceover: (take: VoiceoverTake) => MediaAsset;
}

const MediaLibraryContext = createContext<MediaLibraryValue | null>(null);

interface ProbeResult {
  duration?: number;
  width?: number;
  height?: number;
  thumbnailUrl?: string;
}

type MediaEngineInstance = import('@/engine/media').MediaEngine;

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

function sortAssets(assets: MediaAsset[]): MediaAsset[] {
  return [...assets].sort((a, b) => b.addedAt - a.addedAt);
}

/**
 * Local media library for the shell. Owns object URLs and thumbnails; the media
 * engine (WS-2) can replace this provider without touching the media bin UI.
 */
export function MediaLibraryProvider({ children }: { children: ReactNode }) {
  const [assets, setAssets] = useState<MediaAsset[]>([]);
  const [importingCount, setImportingCount] = useState(0);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const assetsRef = useRef<MediaAsset[]>([]);
  const engineRef = useRef<Promise<MediaEngineInstance> | null>(null);

  // The media engine is heavy (mediabunny), so it is loaded on the first import.
  const engine = useCallback((): Promise<MediaEngineInstance> => {
    engineRef.current ??= import('@/engine/media').then(({ MediaEngine }) => new MediaEngine());
    return engineRef.current;
  }, []);

  useEffect(() => {
    assetsRef.current = assets;
  }, [assets]);

  useEffect(() => {
    return () => {
      for (const asset of assetsRef.current) {
        URL.revokeObjectURL(asset.url);
        if (asset.thumbnailUrl && asset.thumbnailUrl !== asset.url) {
          URL.revokeObjectURL(asset.thumbnailUrl);
        }
      }
      void engineRef.current?.then((instance) => instance.dispose());
    };
  }, []);

  const selectAsset = useCallback((id: string | null) => setSelectedId(id), []);

  const removeAsset = useCallback(
    (id: string) => {
      void engine()
        .then((instance) => instance.removeAsset(id))
        .catch(() => {
          // The asset may not have reached the engine yet; UI cleanup is enough.
        });
      setAssets((current) => {
        const target = current.find((asset) => asset.id === id);
        if (target) {
          URL.revokeObjectURL(target.url);
          if (target.thumbnailUrl && target.thumbnailUrl !== target.url) {
            URL.revokeObjectURL(target.thumbnailUrl);
          }
        }
        return current.filter((asset) => asset.id !== id);
      });
      setSelectedId((current) => (current === id ? null : current));
    },
    [engine],
  );

  const importFiles = useCallback(
    async (files: FileList | File[]) => {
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
        if (!kind) continue;
        const url = URL.createObjectURL(file);
        setImportingCount((count) => Math.max(0, count - 1));

        const id = crypto.randomUUID();
        let engineMeta: { duration?: number; width?: number; height?: number } = {};
        try {
          const instance = await engine();
          const imported = await instance.importFile(file, { id });
          engineMeta = {
            duration: imported.metadata.duration || undefined,
            width: imported.metadata.width || undefined,
            height: imported.metadata.height || undefined,
          };
        } catch {
          // The bin still works with browser metadata; the engine can retry later.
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
        const complete: MediaAsset = {
          ...asset,
          duration: meta.duration ?? engineMeta.duration,
          width: meta.width ?? engineMeta.width,
          height: meta.height ?? engineMeta.height,
          thumbnailUrl: meta.thumbnailUrl ?? (kind === 'image' ? url : undefined),
        };
        setAssets((current) => sortAssets([...current, complete]));
        setSelectedId(complete.id);
      }
    },
    [engine],
  );

  const openPicker = useCallback((accept = MEDIA_ACCEPT) => {
    const input = inputRef.current;
    if (!input) return;
    input.accept = accept;
    input.value = '';
    input.click();
  }, []);

  const addVoiceover = useCallback(
    (take: VoiceoverTake): MediaAsset => {
      const url = URL.createObjectURL(take.blob);
      const asset: MediaAsset = {
        id: crypto.randomUUID(),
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
      void engine()
        .then((instance) => instance.importFile(file, { id: asset.id }))
        .catch(() => {
          // Bin playback uses the object URL; engine registration can retry later.
        });
      setAssets((current) => sortAssets([...current, asset]));
      setSelectedId(asset.id);
      return asset;
    },
    [engine],
  );

  const value = useMemo<MediaLibraryValue>(
    () => ({
      assets,
      importing: importingCount > 0,
      selectedId,
      selectAsset,
      importFiles,
      openPicker,
      removeAsset,
      addVoiceover,
    }),
    [
      addVoiceover,
      assets,
      importFiles,
      importingCount,
      openPicker,
      removeAsset,
      selectAsset,
      selectedId,
    ],
  );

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
