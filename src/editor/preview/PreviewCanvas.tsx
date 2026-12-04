import { Clapperboard, MonitorX } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { MediaEngine } from '@/engine/media';
import { ensureMediaAsset, getMediaEngine } from '@/engine/media/session';
import { Compositor } from '@/engine/render/compositor';
import {
  createCompositeFrameSource,
  createLeasedFrameSource,
  type LeasedFrameSource,
} from '@/engine/render/frameSource';
import { nextRenderScale } from '@/engine/render/quality';
import type { FrameSource, RenderOptions, Viewport } from '@/engine/render/types';
import type { MatteFrameProvider, WebcamMatteController } from '@/ml/mattePipeline';
import { useProjectStore } from '@/state/projectStore';
import type { Project } from '@/state/schema';
import { transport } from '@/state/transport';
import { EmptyState } from '@/ui';
import { createDemoFrameSource, createDemoTextures } from './demoScene';
import './preview.css';
import { SelectionOverlay } from './SelectionOverlay';
import { writeFitProject } from './viewport';

/** Every asset id the compositor may ask a frame for. */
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

/** Allocation-free check for the rAF loop. */
function projectHasMedia(project: Project): boolean {
  for (const track of project.tracks) {
    for (const clip of track.clips) {
      if (clip.mediaId) return true;
    }
  }
  return Boolean(project.background.assetId);
}

/** True while any visible webcam clip asks for background removal. */
function projectNeedsMatte(project: Project): boolean {
  for (const track of project.tracks) {
    if (track.kind !== 'video' || track.muted) continue;
    for (const clip of track.clips) {
      if (clip.kind === 'webcam' && clip.effects.matte && clip.mediaId) return true;
    }
  }
  return false;
}

export function PreviewCanvas() {
  const wrapperRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const project = useProjectStore((state) => state.project);
  const [viewport, setViewport] = useState<Viewport>({ offsetX: 0, offsetY: 0, scale: 1 });
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const projectRef = useRef(project);
  projectRef.current = project;

  useEffect(() => {
    const wrapper = wrapperRef.current;
    const canvas = canvasRef.current;
    if (!wrapper || !canvas) return;

    let compositor: Compositor;
    try {
      compositor = new Compositor(canvas);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'WebGL2 is unavailable');
      return;
    }

    let disposed = false;
    let mediaSource: LeasedFrameSource | null = null;
    let mediaLoading = false;

    // Demo fixtures fill only clips that do not reference real media (`mediaId`). They stay
    // underneath the shared media engine until a clip actually has bytes to decode.
    const textures = createDemoTextures();
    const demoFrames = createDemoFrameSource(projectRef.current, textures);
    let frameSource: FrameSource = demoFrames;

    const hydrating = new Set<string>();
    const requested = new Set<string>();

    // Webcam mattes decode through the same shared engine as the preview. The
    // controller prepares one clip at a time off the render loop; until a mask
    // is ready the compositor draws the unmasked webcam frame.
    let matteController: WebcamMatteController | null = null;
    let matteLoading = false;
    let matteProject: Project | null = null;
    let matteErrorShown = false;
    const matteProvider: MatteFrameProvider = {
      async getFrameLease(assetId, sourceTime, options) {
        const asset = await ensureMediaAsset(assetId);
        if (!asset) throw new Error('A webcam clip is missing its media file.');
        const engine = await getMediaEngine();
        options?.signal?.throwIfAborted();
        return engine.getFrameLease(assetId, sourceTime, options);
      },
    };
    const syncMattes = (current: Project): void => {
      matteProject = current;
      if (matteController) {
        matteController.sync(current);
        return;
      }
      if (matteLoading || !projectNeedsMatte(current)) return;
      matteLoading = true;
      void import('@/ml/mattePipeline')
        .then(({ WebcamMatteController: Controller }) => {
          matteLoading = false;
          if (disposed) return;
          matteController = new Controller(matteProvider, {
            onError: (cause) => {
              if (disposed || matteErrorShown) return;
              matteErrorShown = true;
              setNotice(
                cause instanceof Error
                  ? cause.message
                  : 'The webcam matte could not be prepared. Check the model files.',
              );
            },
          });
          if (matteProject) matteController.sync(matteProject);
        })
        .catch((cause: unknown) => {
          matteLoading = false;
          if (disposed) return;
          setNotice(
            cause instanceof Error ? cause.message : 'Could not load the webcam matte pipeline.',
          );
        });
    };

    const attachMedia = (engine: MediaEngine): void => {
      if (disposed) return;
      mediaSource = createLeasedFrameSource(() => engine, {
        onError: (cause, assetId) => {
          if (disposed || hydrating.has(assetId)) return;
          setNotice(cause instanceof Error ? cause.message : 'Could not decode a media frame.');
        },
      });
      frameSource = createCompositeFrameSource(demoFrames, mediaSource);
      // Retry anything that failed while its OPFS bytes were still loading.
      for (const id of requested) mediaSource.invalidate(id);
    };

    // Mediabunny is heavy; load it only once the project really references media.
    const loadMediaEngine = (): void => {
      if (mediaLoading || disposed || mediaSource) return;
      mediaLoading = true;
      void getMediaEngine()
        .then((engine) => {
          mediaLoading = false;
          attachMedia(engine);
        })
        .catch((cause: unknown) => {
          mediaLoading = false;
          if (disposed) return;
          setNotice(cause instanceof Error ? cause.message : 'Could not load the media engine.');
        });
    };

    // A reloaded project has clips but an empty engine: import each OPFS file with the same id
    // so the compositor can decode it. This is shared with the timeline and the exporter.
    const hydrate = (current: Project): void => {
      for (const mediaId of mediaIdsOf(current)) {
        if (requested.has(mediaId)) continue;
        requested.add(mediaId);
        hydrating.add(mediaId);
        void ensureMediaAsset(mediaId).then((asset) => {
          hydrating.delete(mediaId);
          if (disposed) return;
          if (asset) {
            mediaSource?.invalidate(mediaId);
            return;
          }
          requested.delete(mediaId);
          setNotice(
            'A clip is missing its media file. Re-import the file to restore this part of the timeline.',
          );
        });
      }
    };

    const renderOptions: RenderOptions = { viewport: { offsetX: 0, offsetY: 0, scale: 1 } };
    renderOptions.matteSource = (clipId, sourceTime) =>
      matteController?.source(clipId, sourceTime) ?? null;
    const viewportScratch: Viewport = { offsetX: 0, offsetY: 0, scale: 1 };
    renderOptions.viewport = viewportScratch;
    let lastOffsetX = Number.NaN;
    let lastOffsetY = Number.NaN;
    let lastScale = Number.NaN;

    let frame = 0;
    let averageFrameMs = 4;
    let qualityFrames = 0;
    let renderScale = 1;
    let lastProject: Project | null = null;
    let hasMedia = projectHasMedia(projectRef.current);

    const render = (): void => {
      const current = projectRef.current;
      if (current !== lastProject) {
        lastProject = current;
        hasMedia = projectHasMedia(current);
        demoFrames.update(current);
        hydrate(current);
        syncMattes(current);
      }
      if (!mediaSource && !mediaLoading && hasMedia) loadMediaEngine();

      const width = Math.max(wrapper.clientWidth, 1);
      const height = Math.max(wrapper.clientHeight, 1);
      const dpr = Math.min(window.devicePixelRatio || 1, 2) * renderScale;
      compositor.resize(width, height, dpr);

      writeFitProject(
        viewportScratch,
        current.canvas.width,
        current.canvas.height,
        width,
        height,
        16,
      );
      if (
        viewportScratch.offsetX !== lastOffsetX ||
        viewportScratch.offsetY !== lastOffsetY ||
        viewportScratch.scale !== lastScale
      ) {
        lastOffsetX = viewportScratch.offsetX;
        lastOffsetY = viewportScratch.offsetY;
        lastScale = viewportScratch.scale;
        setViewport({ offsetX: lastOffsetX, offsetY: lastOffsetY, scale: lastScale });
      }

      const started = performance.now();
      compositor.render(current, transport.time, frameSource, renderOptions);
      const cost = performance.now() - started;
      averageFrameMs = averageFrameMs * 0.9 + cost * 0.1;
      qualityFrames += 1;
      if (qualityFrames >= 90) {
        renderScale = nextRenderScale(renderScale, averageFrameMs);
        qualityFrames = 0;
      }
      frame = requestAnimationFrame(render);
    };
    frame = requestAnimationFrame(render);

    return () => {
      disposed = true;
      cancelAnimationFrame(frame);
      matteController?.dispose();
      matteController = null;
      mediaSource?.dispose();
      // The engine is a session singleton shared with the timeline and exporter; never dispose it.
      compositor.dispose();
    };
  }, []);

  const empty = project.tracks.every((track) => track.clips.length === 0);

  return (
    <div className="preview-stage relative flex min-h-0 flex-1 flex-col">
      <div ref={wrapperRef} className="relative min-h-0 flex-1 overflow-hidden">
        <canvas ref={canvasRef} className="absolute inset-0 size-full" aria-label="Video preview" />
        <div className="preview-grain pointer-events-none absolute inset-0" aria-hidden />
        {error ? (
          <div className="absolute inset-0 z-20 grid place-items-center bg-scrim/45 p-8">
            <EmptyState
              icon={<MonitorX />}
              title="Preview unavailable"
              description={error}
              className="max-w-sm rounded-md border border-line bg-panel px-6 py-6"
            />
          </div>
        ) : empty ? (
          <div className="pointer-events-none absolute inset-0 z-20 grid place-items-center p-8">
            <EmptyState
              icon={<Clapperboard />}
              title="Nothing on the stage"
              description="Import a recording or drag a clip here."
              className="max-w-[320px]"
            />
          </div>
        ) : null}
        {!error ? (
          <div
            className="pointer-events-none absolute z-[5] border border-line-strong shadow-[0_24px_80px_-40px_rgb(0_0_0/0.95)]"
            style={{
              left: viewport.offsetX,
              top: viewport.offsetY,
              width: project.canvas.width * viewport.scale,
              height: project.canvas.height * viewport.scale,
            }}
            aria-hidden
          />
        ) : null}
        {notice ? (
          <div
            role="status"
            aria-live="polite"
            className="absolute top-3 left-3 z-20 max-w-xs rounded-sm border border-warning/30 bg-warning-soft px-2.5 py-2 text-[11px] leading-4 text-warning"
          >
            {notice}
          </div>
        ) : null}
        <SelectionOverlay viewport={viewport} />
      </div>
    </div>
  );
}
