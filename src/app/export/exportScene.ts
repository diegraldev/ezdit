import { Quality } from 'mediabunny';
import { createDemoTextures } from '@/editor/preview/demoScene';
import { fitProject } from '@/editor/preview/viewport';
import { downloadBlob, exportToMp4 } from '@/engine/export/exportMp4';
import { Compositor } from '@/engine/render/compositor';
import { createFrameSource } from '@/engine/render/frameSource';
import type { Project } from '@/state/schema';
import {
  canvasFor,
  type ExportSettings,
  estimateFrameCount,
  qualityLevelFor,
} from './exportSettings';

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
}

/**
 * Shell-level export entry point. It renders the same scene description the
 * preview compositor consumes, frame by deterministic frame. WS-9 can replace
 * the scene source with decoded media without changing the dialog.
 */
export async function exportScene(options: SceneExportOptions): Promise<SceneExportResult> {
  const { project, settings, duration, signal, onProgress } = options;
  const { width, height } = canvasFor(settings.resolution, settings.aspect);
  const canvas = document.createElement('canvas');
  const compositor = new Compositor(canvas);
  compositor.resize(width, height, 1);
  const textures = createDemoTextures();
  const frameSource = createFrameSource({
    'clip-screen': textures.screen,
    'clip-webcam': textures.webcam,
    screen: textures.screen,
    webcam: textures.webcam,
  });

  const viewport = fitProject(project.canvas.width, project.canvas.height, width, height, 0);
  const quality = new Quality(qualityLevelFor(settings.quality));
  const totalFrames = estimateFrameCount(duration, settings.fps);
  const started = performance.now();
  let lastReport = 0;

  try {
    // Let React paint the "Exporting" state before the encode loop saturates the main thread.
    await new Promise((resolve) => window.setTimeout(resolve, 60));
    const result = await exportToMp4(canvas, {
      width,
      height,
      fps: settings.fps,
      duration,
      quality,
      signal,
      drawFrame: (time) => {
        compositor.render(project, time, frameSource, { viewport });
      },
      onProgress: (ratio) => {
        const now = performance.now();
        if (now - lastReport < 90 && ratio < 1) return;
        lastReport = now;
        const done = Math.max(ratio, 0.0001);
        const elapsed = (now - started) / 1000;
        onProgress?.({ ratio, etaSeconds: Math.max(0, (elapsed / done) * (1 - ratio)) });
      },
    });
    onProgress?.({ ratio: 1, etaSeconds: 0 });
    return {
      blob: result.blob,
      filename: settings.filename,
      milliseconds: result.milliseconds,
      frames: result.frames ?? totalFrames,
      codec: result.codec,
    };
  } finally {
    compositor.dispose();
  }
}

export function saveExport(result: SceneExportResult): void {
  downloadBlob(result.blob, result.filename);
}
