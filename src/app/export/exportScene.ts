import { loadClipCursors } from '@/app/cursor/loadCursors';
import { createDemoTextures, demoTextureKeys } from '@/editor/preview/demoScene';
import { ProjectCursorSampler } from '@/engine/autoedit/clipCursor';
import type { ExportMedia } from '@/engine/export';
import { exportProject } from '@/engine/export';
import { downloadBlob } from '@/engine/export/exportMp4';
import type { AudioDecodeOptions, FrameLease, PrefetchOptions } from '@/engine/media';
import { ensureSfxAssets } from '@/engine/media/sfxAssets';
import { type ProjectMattes, prepareProjectMattes } from '@/ml/mattePipeline';
import type { Project } from '@/state/schema';
import { ensureMediaAsset, getMediaEngine } from '../media/engine';
import { type ExportSettings, estimateFrameCount } from './exportSettings';

export interface ExportProgress {
  /** 0..1 */
  ratio: number;
  /** Remaining seconds, or null while warming up. */
  etaSeconds: number | null;
}

export interface SceneExportOptions {
  project: Project;
  settings: ExportSettings;
  duration: number;
  signal?: AbortSignal;
  onProgress?: (progress: ExportProgress) => void;
}

export interface SceneExportResult {
  blob: Blob;
  filename: string;
  milliseconds: number;
  frames: number;
  codec: string;
  /** Missing media or decoder warnings; the export still produced a file. */
  warnings?: string[];
}

function mediaIdsOf(project: Project): string[] {
  const ids = new Set<string>();
  for (const track of project.tracks) {
    for (const clip of track.clips) {
      if (clip.mediaId) ids.add(clip.mediaId);
    }
  }
  if (project.background.assetId) ids.add(project.background.assetId);
  return [...ids];
}

/**
 * Shell-level export entry point. It hands the document to the WS-9 pipeline (`exportProject`),
 * which renders through the canonical compositor and a leased frame source backed by the same
 * shared media engine the preview uses. The dialog only deals with settings, progress and the
 * resulting file.
 */
export async function exportScene(options: SceneExportOptions): Promise<SceneExportResult> {
  const { project, settings, duration, signal, onProgress } = options;
  const engine = await getMediaEngine();
  const warnings: string[] = [];

  // Generated SFX clips point at the bundled beds; make sure the bytes exist in OPFS on a fresh
  // install or another machine before the mixdown asks for them.
  const hasSfx = project.tracks.some((track) =>
    track.clips.some((clip) => {
      const mediaId = clip.mediaId;
      return mediaId === 'sfx-click' || mediaId === 'sfx-typing';
    }),
  );
  if (hasSfx) {
    const assets = await ensureSfxAssets();
    if (assets.missing.length > 0) {
      warnings.push(
        'The bundled click/typing SFX could not be loaded; those clips will be silent.',
      );
    }
  }

  // Register OPFS bytes for a reloaded project before the export asks for frames.
  const missing: string[] = [];
  await Promise.all(
    mediaIdsOf(project).map(async (mediaId) => {
      const asset = await ensureMediaAsset(mediaId);
      if (!asset) missing.push(mediaId);
    }),
  );
  if (missing.length > 0) {
    warnings.push(
      `Missing media for ${missing.length} clip${missing.length === 1 ? '' : 's'}; those layers render against the background only.`,
    );
  }

  // Clips without a mediaId keep their procedural fixtures in the export, exactly like preview.
  const demoImages = new Map<string, ImageBitmap>();
  const demoKeys = demoTextureKeys(project);
  if (demoKeys.size > 0) {
    const textures = createDemoTextures();
    await Promise.all(
      [...demoKeys].map(async ([assetId, key]) => {
        try {
          demoImages.set(assetId, await createImageBitmap(textures[key]));
        } catch {
          // A browser without createImageBitmap still exports real media layers.
        }
      }),
    );
  }

  const media: ExportMedia = {
    getFrameLease: (assetId: string, sourceTime: number, request?: { signal?: AbortSignal }) => {
      const fixture = demoImages.get(assetId);
      if (fixture) {
        return Promise.resolve({
          assetId,
          image: fixture,
          timestamp: 0,
          duration: Number.POSITIVE_INFINITY,
          width: fixture.width,
          height: fixture.height,
          exact: true,
          release: () => undefined,
        } satisfies FrameLease);
      }
      return engine.getFrameLease(assetId, sourceTime, request);
    },
    decodeAudio: (assetId: string, request?: AudioDecodeOptions) =>
      engine.decodeAudio(assetId, request),
    hasAudio: (assetId: string): boolean => {
      try {
        return engine.getAsset(assetId).metadata.hasAudio;
      } catch {
        return false;
      }
    },
    prefetch: (assetId: string, fromTime: number, request?: PrefetchOptions) =>
      engine.prefetch(assetId, fromTime, request),
  };

  // Webcam mattes are prepared offline through the same engine that feeds the export.
  let mattes: ProjectMattes | null = null;
  const wantsMatte = project.tracks.some((track) =>
    track.clips.some((clip) => clip.effects.matte === true),
  );
  if (wantsMatte) {
    try {
      mattes = await prepareProjectMattes(project, engine, {
        fps: settings.fps,
        ...(signal ? { signal } : {}),
      });
    } catch (cause) {
      warnings.push(
        `Webcam matte could not be prepared, exporting unmasked: ${
          cause instanceof Error ? cause.message : 'unknown error'
        }`,
      );
    }
  }

  try {
    // Screen clips with a stored telemetry file share the preview's `ClipCursor` mapping, so the
    // burned-in cursor matches the live canvas frame for frame.
    const cursors = await loadClipCursors(project, signal ? { signal } : {});
    const cursorSampler = cursors.size > 0 ? new ProjectCursorSampler(project, cursors) : null;

    let lastReport = 0;
    const result = await exportProject(
      project,
      {
        media,
        resolution: settings.resolution,
        aspect: settings.aspect,
        fps: settings.fps,
        quality: settings.quality,
        filename: settings.filename,
        // The dialog previews and downloads a Blob, so keep the take in memory for now.
        target: { type: 'memory' },
        ...(mattes ? { matteSource: mattes.source } : {}),
        ...(cursorSampler ? { cursor: (time: number) => cursorSampler.sample(time) } : {}),
        ...(signal ? { signal } : {}),
      },
      {
        onProgress: (progress) => {
          const now = performance.now();
          if (now - lastReport < 90 && progress.percent < 1) return;
          lastReport = now;
          onProgress?.({ ratio: progress.percent, etaSeconds: progress.etaSeconds });
        },
        onWarning: (message) => {
          if (!warnings.includes(message)) warnings.push(message);
        },
      },
    );

    if (!result.blob) {
      throw new Error('The exporter did not return a downloadable file.');
    }
    onProgress?.({ ratio: 1, etaSeconds: 0 });
    return {
      blob: result.blob,
      filename: result.filename,
      milliseconds: result.milliseconds,
      frames: result.frames || estimateFrameCount(duration, settings.fps),
      codec: result.videoCodec,
      ...(warnings.length > 0 ? { warnings } : {}),
    };
  } finally {
    mattes?.dispose();
    for (const image of demoImages.values()) image.close();
  }
}

export function saveExport(result: SceneExportResult): void {
  downloadBlob(result.blob, result.filename);
}
