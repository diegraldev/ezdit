import { useEffect, useRef, useState } from 'react';
import { Compositor } from '@/engine/render/compositor';
import { useProjectStore } from '@/state/projectStore';
import { transport } from '@/state/transport';
import { buildDemoLayers, createDemoTextures } from './demoScene';
import { SelectionOverlay } from './SelectionOverlay';
import { fitProject, type Viewport } from './viewport';

export function PreviewCanvas() {
  const wrapperRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const project = useProjectStore((state) => state.project);
  const selectedClipId = useProjectStore((state) => state.selectedClipId);
  const [viewport, setViewport] = useState<Viewport>({ offsetX: 0, offsetY: 0, scale: 1 });
  const [error, setError] = useState<string | null>(null);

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

    const textures = createDemoTextures();
    for (const [id, source] of Object.entries(textures)) compositor.upload(id, source);

    let frame = 0;
    let lastFit = '';
    const render = () => {
      const rect = wrapper.getBoundingClientRect();
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      compositor.resize(rect.width, rect.height, dpr);

      const nextViewport = fitProject(
        project.canvas.width,
        project.canvas.height,
        rect.width,
        rect.height,
      );
      const key = `${nextViewport.offsetX}:${nextViewport.offsetY}:${nextViewport.scale}`;
      if (key !== lastFit) {
        lastFit = key;
        setViewport(nextViewport);
      }

      compositor.render(
        {
          background: project.background,
          viewport: nextViewport,
          layers: buildDemoLayers(transport.time),
        },
        transport.time,
      );
      frame = requestAnimationFrame(render);
    };
    frame = requestAnimationFrame(render);

    return () => {
      cancelAnimationFrame(frame);
      compositor.dispose();
    };
  }, [project.canvas.height, project.canvas.width, project.background]);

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
