import { useEffect, useRef, useState } from 'react';
import { Compositor } from '@/engine/render/compositor';
import {
  createCompositeFrameSource,
  createFrameSource,
  createLeasedFrameSource,
  type LeasedFrameSource,
} from '@/engine/render/frameSource';
import { nextRenderScale } from '@/engine/render/quality';
import type { FrameLeaseLike, FrameSource, RenderOptions, Viewport } from '@/engine/render/types';
import { useProjectStore } from '@/state/projectStore';
import type { Project } from '@/state/schema';
import { transport } from '@/state/transport';
import { createDemoTextures } from './demoScene';
import { SelectionOverlay } from './SelectionOverlay';
import { writeFitProject } from './viewport';

interface MediaEngineHandle {
  getFrameLease(assetId: string, sourceTime: number): Promise<FrameLeaseLike>;
  dispose(): void;
}

function hasVisualMedia(project: Project): boolean {
  for (const track of project.tracks) {
    if (track.kind !== 'video') continue;
    for (const clip of track.clips) {
      if (clip.mediaId) return true;
    }
  }
  return false;
}

export function PreviewCanvas() {
  const wrapperRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const project = useProjectStore((state) => state.project);
  const selectedClipId = useProjectStore((state) => state.selectedClipId);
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
    let mediaEngine: MediaEngineHandle | null = null;
    let mediaSource: LeasedFrameSource | null = null;
    let mediaLoading = false;

    // Demo fixtures stay visible until a clip actually references media bytes.
    const textures = createDemoTextures();
    const demoFrames = createFrameSource({
      'clip-screen': textures.screen,
      'clip-webcam': textures.webcam,
      screen: textures.screen,
      webcam: textures.webcam,
    });
    let frameSource: FrameSource = demoFrames;

    const attachMedia = (engine: MediaEngineHandle): void => {
      if (disposed) {
        engine.dispose();
        return;
      }
      mediaEngine = engine;
      mediaSource = createLeasedFrameSource(() => engine, {
        onError: (cause) => {
          if (disposed) return;
          setNotice(cause instanceof Error ? cause.message : 'Could not decode a media frame.');
        },
      });
      frameSource = createCompositeFrameSource(demoFrames, mediaSource);
    };

    // Mediabunny is heavy; load it only once the project really has media.
    const loadMediaEngine = (): void => {
      if (mediaLoading || disposed) return;
      mediaLoading = true;
      void import('@/engine/media')
        .then(({ MediaEngine }) => {
          const engine = new MediaEngine({
            onError: (cause) => {
              if (disposed) return;
              setNotice(cause instanceof Error ? cause.message : 'Media decoding failed.');
            },
          });
          mediaLoading = false;
          attachMedia(engine);
        })
        .catch((cause: unknown) => {
          mediaLoading = false;
          if (disposed) return;
          setNotice(cause instanceof Error ? cause.message : 'Could not load the media engine.');
        });
    };

    const renderOptions: RenderOptions = { viewport: { offsetX: 0, offsetY: 0, scale: 1 } };
    const viewportScratch: Viewport = { offsetX: 0, offsetY: 0, scale: 1 };
    renderOptions.viewport = viewportScratch;
    let lastOffsetX = Number.NaN;
    let lastOffsetY = Number.NaN;
    let lastScale = Number.NaN;

    let frame = 0;
    let averageFrameMs = 4;
    let qualityFrames = 0;
    let renderScale = 1;

    const render = (): void => {
      const current = projectRef.current;
      if (!mediaSource && !mediaLoading && hasVisualMedia(current)) loadMediaEngine();

      const width = Math.max(wrapper.clientWidth, 1);
      const height = Math.max(wrapper.clientHeight, 1);
      const dpr = Math.min(window.devicePixelRatio || 1, 2) * renderScale;
      compositor.resize(width, height, dpr);

      writeFitProject(viewportScratch, current.canvas.width, current.canvas.height, width, height);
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
      mediaSource?.dispose();
      mediaEngine?.dispose();
      compositor.dispose();
    };
  }, []);

  const selectedClip = project.tracks
    .flatMap((track) => track.clips)
    .find((clip) => clip.id === selectedClipId);

  return (
    <div className="relative flex min-h-0 flex-1 flex-col bg-[#04070b]">
      <div ref={wrapperRef} className="relative min-h-0 flex-1 overflow-hidden">
        <canvas
          ref={canvasRef}
          className="absolute inset-0 size-full"
          aria-label="Video preview"
          onPointerDown={() => useProjectStore.getState().selectClip(null)}
        />
        {error ? (
          <div className="absolute inset-0 grid place-items-center p-8 text-center text-sm text-zinc-400">
            <p>{error}</p>
          </div>
        ) : null}
        {notice ? (
          <div
            role="status"
            aria-live="polite"
            className="pointer-events-none absolute left-3 top-3 max-w-xs rounded-lg border border-amber-400/20 bg-amber-950/70 px-3 py-2 text-[11px] leading-snug text-amber-200/90 backdrop-blur"
          >
            {notice}
          </div>
        ) : null}
        {selectedClip && selectedClip.kind !== 'audio' ? (
          <SelectionOverlay clip={selectedClip} viewport={viewport} />
        ) : null}
      </div>
      <div className="pointer-events-none absolute inset-x-0 bottom-3 flex justify-center">
        <div className="rounded-full border border-white/5 bg-black/40 px-3 py-1 text-[11px] font-medium tracking-wide text-zinc-500 backdrop-blur">
          {project.canvas.width} × {project.canvas.height} · {project.canvas.fps} fps · WebGL2
        </div>
      </div>
    </div>
  );
}
