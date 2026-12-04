import { Clapperboard, MonitorX } from 'lucide-react';
import type {
  KeyboardEvent as ReactKeyboardEvent,
  MouseEvent as ReactMouseEvent,
  PointerEvent as ReactPointerEvent,
} from 'react';
import { useCallback, useEffect, useRef, useState } from 'react';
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
import { boundsOf } from './gestures';
import './preview.css';
import { requestPreviewFit, subscribePreviewFit } from './previewViewport';
import { SelectionOverlay } from './SelectionOverlay';
import { useProjectCursors } from './useProjectCursors';
import { largestRect, type Rect, writeFitViewport } from './viewport';

const STAGE_PADDING = 16;
const MIN_ZOOM_FACTOR = 0.2;
const MAX_ZOOM_FACTOR = 6;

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

/**
 * The largest visual clip in project space. Fit uses it as extra content so a clip pushed past
 * the composition edge stays recoverable. Filtering muted tracks keeps hidden layers out.
 */
function mainClipBounds(project: Project): Rect | null {
  const rects: Rect[] = [];
  for (const track of project.tracks) {
    if (track.kind !== 'video' || track.muted) continue;
    for (const clip of track.clips) rects.push(boundsOf(clip.transform));
  }
  return largestRect(rects);
}

export function PreviewCanvas() {
  const wrapperRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const project = useProjectStore((state) => state.project);
  const cursorSamplerRef = useProjectCursors(project);
  const sampleCursor = useCallback(
    (time: number) => cursorSamplerRef.current?.sample(time) ?? null,
    [cursorSamplerRef],
  );
  const [viewport, setViewport] = useState<Viewport>({ offsetX: 0, offsetY: 0, scale: 1 });
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const projectRef = useRef(project);
  projectRef.current = project;
  const manualViewportRef = useRef<Viewport | null>(null);
  const baseViewportRef = useRef<Viewport>({ offsetX: 0, offsetY: 0, scale: 1 });
  const panRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    originX: number;
    originY: number;
    originScale: number;
  } | null>(null);
  const panFrameRef = useRef(0);
  const panSampleRef = useRef<{ x: number; y: number } | null>(null);

  const zoomPreview = useCallback((clientX: number, clientY: number, factor: number) => {
    const wrapper = wrapperRef.current;
    if (!wrapper) return;
    const rect = wrapper.getBoundingClientRect();
    const base = baseViewportRef.current;
    const current = manualViewportRef.current ?? base;
    const minScale = Math.max(base.scale * MIN_ZOOM_FACTOR, 0.01);
    const maxScale = Math.max(base.scale * MAX_ZOOM_FACTOR, minScale);
    const scale = Math.min(Math.max(current.scale * factor, minScale), maxScale);
    if (Math.abs(scale - current.scale) < 1e-6) return;
    const x = clientX - rect.left;
    const y = clientY - rect.top;
    const ratio = scale / current.scale;
    const next = {
      scale,
      offsetX: x - (x - current.offsetX) * ratio,
      offsetY: y - (y - current.offsetY) * ratio,
    };
    manualViewportRef.current = next;
    setViewport(next);
  }, []);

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
    const baseViewportScratch: Viewport = { offsetX: 0, offsetY: 0, scale: 1 };
    const fitViewportScratch: Viewport = { offsetX: 0, offsetY: 0, scale: 1 };
    renderOptions.viewport = viewportScratch;
    let lastOffsetX = Number.NaN;
    let lastOffsetY = Number.NaN;
    let lastScale = Number.NaN;

    const publishViewport = (view: Viewport): void => {
      if (
        view.offsetX === lastOffsetX &&
        view.offsetY === lastOffsetY &&
        view.scale === lastScale
      ) {
        return;
      }
      lastOffsetX = view.offsetX;
      lastOffsetY = view.offsetY;
      lastScale = view.scale;
      setViewport({ offsetX: lastOffsetX, offsetY: lastOffsetY, scale: lastScale });
    };

    // Fit resets manual zoom/pan and centres the composition plus the largest clip in the padded
    // stage. The canvas stays at project resolution; only the viewport mapping changes.
    const applyFit = (): void => {
      const width = Math.max(wrapper.clientWidth, 1);
      const height = Math.max(wrapper.clientHeight, 1);
      const current = projectRef.current;
      writeFitViewport(
        fitViewportScratch,
        current.canvas.width,
        current.canvas.height,
        width,
        height,
        STAGE_PADDING,
        mainClipBounds(current),
      );
      manualViewportRef.current = {
        offsetX: fitViewportScratch.offsetX,
        offsetY: fitViewportScratch.offsetY,
        scale: fitViewportScratch.scale,
      };
      viewportScratch.offsetX = fitViewportScratch.offsetX;
      viewportScratch.offsetY = fitViewportScratch.offsetY;
      viewportScratch.scale = fitViewportScratch.scale;
      publishViewport(viewportScratch);
    };
    const unsubscribeFit = subscribePreviewFit(applyFit);
    const onWheel = (event: WheelEvent): void => {
      if (!(event.ctrlKey || event.metaKey)) return;
      const target = event.target;
      if (target instanceof Element && target.closest('[data-zoom-area], [data-ui]')) return;
      event.preventDefault();
      zoomPreview(event.clientX, event.clientY, Math.exp(-event.deltaY * 0.0025));
    };
    wrapper.addEventListener('wheel', onWheel, { passive: false });

    let frame = 0;
    let averageFrameMs = 4;
    let qualityFrames = 0;
    let renderScale = 1;
    let lastProject: Project | null = null;
    let hasMedia = projectHasMedia(projectRef.current);

    const render = (): void => {
      const current = projectRef.current;
      if (current !== lastProject) {
        // A different document starts from a clean auto-fit, never the previous manual view.
        if (lastProject && current.id !== lastProject.id) manualViewportRef.current = null;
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

      // Auto-fit is always the project canvas so playback never jumps; Fit adds the main clip
      // and persists as a manual view until the user asks for it again.
      writeFitViewport(
        baseViewportScratch,
        current.canvas.width,
        current.canvas.height,
        width,
        height,
        STAGE_PADDING,
        null,
      );
      baseViewportRef.current = baseViewportScratch;
      const manual = manualViewportRef.current;
      if (manual) {
        viewportScratch.offsetX = manual.offsetX;
        viewportScratch.offsetY = manual.offsetY;
        viewportScratch.scale = manual.scale;
      } else {
        viewportScratch.offsetX = baseViewportScratch.offsetX;
        viewportScratch.offsetY = baseViewportScratch.offsetY;
        viewportScratch.scale = baseViewportScratch.scale;
      }
      publishViewport(viewportScratch);

      const started = performance.now();
      // One shared sampler drives preview and export; it reuses its output object per frame.
      renderOptions.cursor = sampleCursor(transport.time) ?? undefined;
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
      unsubscribeFit();
      wrapper.removeEventListener('wheel', onWheel);
      cancelAnimationFrame(frame);
      if (panFrameRef.current) cancelAnimationFrame(panFrameRef.current);
      panFrameRef.current = 0;
      panRef.current = null;
      matteController?.dispose();
      matteController = null;
      mediaSource?.dispose();
      // The engine is a session singleton shared with the timeline and exporter; never dispose it.
      compositor.dispose();
    };
  }, [sampleCursor, zoomPreview]);

  const handlePointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 1) return;
    const target = event.target as HTMLElement;
    if (target.closest('[data-ui], [data-handle], [data-zoom-drag]')) return;
    const wrapper = wrapperRef.current;
    if (!wrapper) return;
    event.preventDefault();
    const current = manualViewportRef.current ?? baseViewportRef.current;
    panRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      originX: current.offsetX,
      originY: current.offsetY,
      originScale: current.scale,
    };
    wrapper.setPointerCapture(event.pointerId);
    document.body.style.cursor = 'grabbing';
  };

  const flushPan = () => {
    panFrameRef.current = 0;
    const pan = panRef.current;
    const sample = panSampleRef.current;
    if (!pan || !sample) return;
    const next = {
      scale: pan.originScale,
      offsetX: pan.originX + (sample.x - pan.startX),
      offsetY: pan.originY + (sample.y - pan.startY),
    };
    manualViewportRef.current = next;
    setViewport(next);
  };

  const handlePointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!panRef.current) return;
    panSampleRef.current = { x: event.clientX, y: event.clientY };
    if (event.cancelable) event.preventDefault();
    if (!panFrameRef.current) panFrameRef.current = requestAnimationFrame(flushPan);
  };

  const endPan = () => {
    const pan = panRef.current;
    if (!pan) return;
    panRef.current = null;
    panSampleRef.current = null;
    if (panFrameRef.current) {
      cancelAnimationFrame(panFrameRef.current);
      panFrameRef.current = 0;
    }
    document.body.style.cursor = '';
    const wrapper = wrapperRef.current;
    if (wrapper?.hasPointerCapture(pan.pointerId)) {
      wrapper.releasePointerCapture(pan.pointerId);
    }
  };

  const handleDoubleClick = (event: ReactMouseEvent<HTMLDivElement>) => {
    const target = event.target as HTMLElement;
    if (target.closest('[data-ui], [data-handle], [data-zoom-drag]')) return;
    requestPreviewFit();
  };

  const handleKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey) return;
    const target = event.target;
    if (
      target instanceof HTMLInputElement ||
      target instanceof HTMLTextAreaElement ||
      (target instanceof HTMLElement && target.isContentEditable)
    ) {
      return;
    }
    const wrapper = wrapperRef.current;
    if (!wrapper) return;
    const rect = wrapper.getBoundingClientRect();
    const centerX = rect.left + rect.width / 2;
    const centerY = rect.top + rect.height / 2;
    if (event.key === '0') {
      event.preventDefault();
      requestPreviewFit();
      return;
    }
    if (event.key === '+' || event.key === '=') {
      event.preventDefault();
      zoomPreview(centerX, centerY, 1.2);
      return;
    }
    if (event.key === '-' || event.key === '_') {
      event.preventDefault();
      zoomPreview(centerX, centerY, 1 / 1.2);
    }
  };

  const empty = project.tracks.every((track) => track.clips.length === 0);

  return (
    <div className="preview-stage relative flex min-h-0 flex-1 flex-col">
      <section
        ref={wrapperRef}
        className="relative min-h-0 flex-1 overflow-hidden"
        aria-label="Preview stage. Ctrl or Command plus wheel zooms, middle-drag pans, 0 fits."
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={endPan}
        onPointerCancel={endPan}
        onDoubleClick={handleDoubleClick}
        onKeyDown={handleKeyDown}
      >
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
            data-testid="preview-composition"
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
      </section>
    </div>
  );
}
