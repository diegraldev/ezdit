import type {
  KeyboardEvent as ReactKeyboardEvent,
  PointerEvent as ReactPointerEvent,
  WheelEvent as ReactWheelEvent,
} from 'react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Camera } from '@/engine/render/types';
import { useProjectStore } from '@/state/projectStore';
import { type Clip, findClip, type Transform } from '@/state/schema';
import { transport } from '@/state/transport';
import { Button, IconButton } from '@/ui';
import {
  BUBBLE_CORNERS,
  type BubbleCorner,
  boundsOf,
  cameraPointToProject,
  cameraRect,
  clampBoundsToCanvas,
  clampTransformToCanvas,
  clampZoomFocus,
  contentRect,
  effectiveRect,
  hitTestClips,
  marqueeSelection,
  type Point,
  placeBubble,
  previewCamera,
  projectPointToCamera,
  RESIZE_HANDLES,
  type ResizeHandle,
  readZooms,
  rectFromPoints,
  replaceZoom,
  resizeBubble,
  resizeTransformSnapped,
  rotateTransform,
  type Size,
  type SnapGuide,
  sanitizeTransform,
  setZoomFocus,
  setZoomScale,
  snapBounds,
  snapBubbleCorner,
  translateTransform,
  unionBounds,
  visibleClips,
  type ZoomSegment,
  zoomedArea,
  zoomScaleFromWheel,
} from './gestures';
import type { Viewport } from './viewport';

interface SelectionOverlayProps {
  /** Project → preview mapping from `fitProject`; the overlay adds the compositor camera. */
  viewport: Viewport;
}

interface HandleLayout {
  handle: ResizeHandle;
  left: string;
  top: string;
  cursor: string;
}

const HANDLE_LAYOUT: readonly HandleLayout[] = [
  { handle: 'nw', left: '0%', top: '0%', cursor: 'cursor-nwse-resize' },
  { handle: 'n', left: '50%', top: '0%', cursor: 'cursor-ns-resize' },
  { handle: 'ne', left: '100%', top: '0%', cursor: 'cursor-nesw-resize' },
  { handle: 'e', left: '100%', top: '50%', cursor: 'cursor-ew-resize' },
  { handle: 'se', left: '100%', top: '100%', cursor: 'cursor-nwse-resize' },
  { handle: 's', left: '50%', top: '100%', cursor: 'cursor-ns-resize' },
  { handle: 'sw', left: '0%', top: '100%', cursor: 'cursor-nesw-resize' },
  { handle: 'w', left: '0%', top: '50%', cursor: 'cursor-ew-resize' },
];

const BUBBLE_ARROWS: Record<BubbleCorner, string> = {
  nw: '↖',
  ne: '↗',
  sw: '↙',
  se: '↘',
};

interface GestureBase {
  pointerId: number;
  /** Overlay bounds in client space, captured when the gesture starts. */
  rect: DOMRect;
  viewport: Viewport;
  /** Camera sampled at pointer-down, so a playing preview cannot shift mid-gesture. */
  camera: Camera;
  canvas: Size;
  /** Padded composition safe area, for magnetic padding snaps. */
  safeArea: { x: number; y: number; width: number; height: number };
  start: Point;
}

interface MoveGesture extends GestureBase {
  kind: 'move';
  ids: string[];
  origins: Map<string, Transform>;
  /** Axis-aligned bounds of the other clips, for smart snapping. */
  targets: { x: number; y: number; width: number; height: number }[];
  bubbleId?: string;
}

interface ResizeGesture extends GestureBase {
  kind: 'resize';
  id: string;
  handle: ResizeHandle;
  origin: Transform;
  /** Axis-aligned boxes of the other visible clips, for edge snapping. */
  targets: { x: number; y: number; width: number; height: number }[];
}

interface RotateGesture extends GestureBase {
  kind: 'rotate';
  id: string;
  origin: Transform;
}

interface MarqueeGesture extends GestureBase {
  kind: 'marquee';
  additive: boolean;
  base: string[];
  clips: Clip[];
}

interface ZoomGesture extends GestureBase {
  kind: 'zoom';
  zoom: ZoomSegment;
  focus: Point;
}

type Gesture = MoveGesture | ResizeGesture | RotateGesture | MarqueeGesture | ZoomGesture;

interface PointerSample {
  clientX: number;
  clientY: number;
  shiftKey: boolean;
  altKey: boolean;
}

function toWorld(
  rect: Pick<DOMRect, 'left' | 'top'>,
  viewport: Viewport,
  camera: Camera,
  canvas: Size,
  clientX: number,
  clientY: number,
): Point {
  const scale = Number.isFinite(viewport.scale) && viewport.scale > 0 ? viewport.scale : 1;
  return cameraPointToProject(
    {
      x: (clientX - rect.left - viewport.offsetX) / scale,
      y: (clientY - rect.top - viewport.offsetY) / scale,
    },
    camera,
    canvas,
  );
}

function sameIds(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((id, index) => id === b[index]);
}

function isResizeHandle(value: string | undefined): value is ResizeHandle {
  return (
    value !== undefined && value !== 'rotate' && RESIZE_HANDLES.includes(value as ResizeHandle)
  );
}

/**
 * Direct manipulation over the preview canvas.
 *
 * All transient geometry lives in refs and is painted to the DOM inside a single rAF per frame,
 * so pointer movement never re-renders React. The committed document is written once on pointer
 * up inside a store transaction, which makes every gesture exactly one undo entry.
 */
export function SelectionOverlay({ viewport }: SelectionOverlayProps) {
  const project = useProjectStore((state) => state.project);
  const selectedClipId = useProjectStore((state) => state.selectedClipId);
  const [ids, setIds] = useState<string[]>(() => (selectedClipId ? [selectedClipId] : []));
  const [zoomId, setZoomId] = useState<string | null>(null);

  const rootRef = useRef<HTMLDivElement>(null);
  const boxRefs = useRef(new Map<string, HTMLDivElement>());
  const guideXRef = useRef<HTMLDivElement>(null);
  const guideYRef = useRef<HTMLDivElement>(null);
  const gridRef = useRef<HTMLDivElement>(null);
  const marqueeRef = useRef<HTMLDivElement>(null);
  const zoomAreaRef = useRef<HTMLDivElement>(null);
  const unionRef = useRef<HTMLDivElement>(null);

  const gestureRef = useRef<Gesture | null>(null);
  const sampleRef = useRef<PointerSample | null>(null);
  const draftsRef = useRef(new Map<string, Transform>());
  const frameRef = useRef(0);
  const transactionRef = useRef(false);
  const wheelOpenRef = useRef(false);
  const wheelTimerRef = useRef<number | null>(null);
  const idsRef = useRef(ids);
  const viewportRef = useRef(viewport);
  const zoomIdRef = useRef(zoomId);

  const selectedClips = useMemo(
    () =>
      ids
        .map((id) => findClip(project, id))
        .filter((clip): clip is Clip => clip !== undefined && clip.kind !== 'audio'),
    [ids, project],
  );
  const primaryClip = selectedClips[0];
  const zooms = useMemo(() => readZooms(project), [project]);
  const zoom = zoomId ? zooms.find((candidate) => candidate.id === zoomId) : undefined;
  // Matches what the WS-3 compositor draws, so boxes stay glued to zoomed/keyframed content.
  const camera = previewCamera(project, transport.time);

  useEffect(() => {
    idsRef.current = ids;
    viewportRef.current = viewport;
    zoomIdRef.current = zoomId;
  }, [ids, viewport, zoomId]);

  // External selection (timeline, inspector, Escape) wins unless it is already in the group.
  useEffect(() => {
    setIds((previous) => {
      if (!selectedClipId) return previous.length === 0 ? previous : [];
      if (previous.includes(selectedClipId)) return previous;
      return [selectedClipId];
    });
  }, [selectedClipId]);

  useEffect(() => {
    if (zoomId && !zooms.some((candidate) => candidate.id === zoomId)) setZoomId(null);
  }, [zooms, zoomId]);

  useEffect(() => {
    return () => {
      if (frameRef.current) cancelAnimationFrame(frameRef.current);
      if (wheelTimerRef.current !== null) {
        window.clearTimeout(wheelTimerRef.current);
        wheelTimerRef.current = null;
        if (wheelOpenRef.current) useProjectStore.getState().commitTransaction();
        wheelOpenRef.current = false;
      }
      if (transactionRef.current) {
        transactionRef.current = false;
        useProjectStore.getState().cancelTransaction();
      }
    };
  }, []);

  const beginTransaction = () => {
    useProjectStore.getState().beginTransaction();
    transactionRef.current = true;
  };

  const finishTransaction = () => {
    if (!transactionRef.current) return;
    transactionRef.current = false;
    useProjectStore.getState().commitTransaction();
  };

  const abortTransaction = () => {
    if (!transactionRef.current) return;
    transactionRef.current = false;
    useProjectStore.getState().cancelTransaction();
  };

  const setSelection = (next: string[]) => {
    if (sameIds(ids, next)) {
      useProjectStore.getState().selectClip(next[0] ?? null);
      return;
    }
    setIds(next);
    useProjectStore.getState().selectClip(next[0] ?? null);
  };

  const writeBox = useCallback(
    (id: string, transform: Transform, vp: Viewport, view: Camera, canvas: Size) => {
      const element = boxRefs.current.get(id);
      if (!element) return;
      const rect = cameraRect(effectiveRect(transform), view, canvas);
      element.style.left = `${vp.offsetX + rect.x * vp.scale}px`;
      element.style.top = `${vp.offsetY + rect.y * vp.scale}px`;
      element.style.width = `${rect.width * vp.scale}px`;
      element.style.height = `${rect.height * vp.scale}px`;
      element.style.transform = `rotate(${transform.rotation}deg)`;
      const radius =
        Math.max(0, transform.radius) *
        Math.max(transform.scale, 0.01) *
        Math.max(view.scale, 1e-4) *
        vp.scale;
      element.style.borderRadius = `${radius}px`;
    },
    [],
  );

  const showGuides = (guides: readonly SnapGuide[], vp: Viewport, view: Camera, canvas: Size) => {
    const vertical = guideXRef.current;
    const horizontal = guideYRef.current;
    const x = guides.find((guide) => guide.axis === 'x');
    const y = guides.find((guide) => guide.axis === 'y');
    if (vertical) {
      vertical.style.display = x ? 'block' : 'none';
      if (x) {
        const point = projectPointToCamera({ x: x.position, y: 0 }, view, canvas);
        vertical.style.left = `${vp.offsetX + point.x * vp.scale}px`;
      }
    }
    if (horizontal) {
      horizontal.style.display = y ? 'block' : 'none';
      if (y) {
        const point = projectPointToCamera({ x: 0, y: y.position }, view, canvas);
        horizontal.style.top = `${vp.offsetY + point.y * vp.scale}px`;
      }
    }
  };

  /**
   * Subtle alignment grid shown only while a clip is moved or resized. It is drawn inside the
   * camera-mapped composition, so it follows zoom and keeps its cells glued to project space.
   */
  const showGrid = (visible: boolean, vp: Viewport, view: Camera, canvas: Size) => {
    const element = gridRef.current;
    if (!element) return;
    element.style.opacity = visible ? '1' : '0';
    if (!visible) return;
    const rect = cameraRect(
      { x: 0, y: 0, width: Math.max(1, canvas.width), height: Math.max(1, canvas.height) },
      view,
      canvas,
    );
    const cellWidth = Math.max(1, (canvas.width / 12) * Math.max(view.scale, 1e-4) * vp.scale);
    const cellHeight = Math.max(1, (canvas.height / 8) * Math.max(view.scale, 1e-4) * vp.scale);
    element.style.left = `${vp.offsetX + rect.x * vp.scale}px`;
    element.style.top = `${vp.offsetY + rect.y * vp.scale}px`;
    element.style.width = `${rect.width * vp.scale}px`;
    element.style.height = `${rect.height * vp.scale}px`;
    element.style.backgroundSize = `${cellWidth}px ${cellHeight}px`;
  };

  const drawUnion = useCallback(
    (transforms: readonly Transform[], vp: Viewport, view: Camera, canvas: Size) => {
      const element = unionRef.current;
      if (!element) return;
      const bounds = transforms.length > 1 ? unionBounds(transforms) : null;
      if (!bounds) {
        element.style.display = 'none';
        return;
      }
      const rect = cameraRect(bounds, view, canvas);
      element.style.display = 'block';
      element.style.left = `${vp.offsetX + rect.x * vp.scale}px`;
      element.style.top = `${vp.offsetY + rect.y * vp.scale}px`;
      element.style.width = `${rect.width * vp.scale}px`;
      element.style.height = `${rect.height * vp.scale}px`;
    },
    [],
  );

  const drawMarquee = (
    rect: { x: number; y: number; width: number; height: number } | null,
    vp: Viewport,
    view: Camera,
    canvas: Size,
  ) => {
    const element = marqueeRef.current;
    if (!element) return;
    const mapped = rect ? cameraRect(rect, view, canvas) : null;
    if (!mapped || (mapped.width * vp.scale < 2 && mapped.height * vp.scale < 2)) {
      element.style.display = 'none';
      return;
    }
    element.style.display = 'block';
    element.style.left = `${vp.offsetX + mapped.x * vp.scale}px`;
    element.style.top = `${vp.offsetY + mapped.y * vp.scale}px`;
    element.style.width = `${mapped.width * vp.scale}px`;
    element.style.height = `${mapped.height * vp.scale}px`;
  };

  const drawZoom = useCallback((segment: ZoomSegment, canvas: Size, vp: Viewport, view: Camera) => {
    const element = zoomAreaRef.current;
    if (!element) return;
    const area = cameraRect(zoomedArea(segment, canvas), view, canvas);
    element.style.left = `${vp.offsetX + area.x * vp.scale}px`;
    element.style.top = `${vp.offsetY + area.y * vp.scale}px`;
    element.style.width = `${area.width * vp.scale}px`;
    element.style.height = `${area.height * vp.scale}px`;
  }, []);

  // Keep the overlay glued to the compositor camera while the transport plays or seeks.
  useEffect(() => {
    return transport.subscribe(() => {
      if (gestureRef.current) return;
      if (idsRef.current.length === 0 && !zoomIdRef.current) return;
      const state = useProjectStore.getState();
      const view = previewCamera(state.project, transport.time);
      const vp = viewportRef.current;
      const canvas = state.project.canvas;
      const selected = idsRef.current
        .map((id) => findClip(state.project, id))
        .filter((clip): clip is Clip => clip !== undefined);
      for (const clip of selected) {
        writeBox(clip.id, clip.transform, vp, view, canvas);
      }
      drawUnion(
        selected.map((clip) => clip.transform),
        vp,
        view,
        canvas,
      );
      const currentZoomId = zoomIdRef.current;
      if (currentZoomId) {
        const segment = readZooms(state.project).find(
          (candidate) => candidate.id === currentZoomId,
        );
        if (segment) drawZoom(segment, canvas, vp, view);
      }
    });
  }, [writeBox, drawUnion, drawZoom]);

  const applySample = (gesture: Gesture, sample: PointerSample, vp: Viewport) => {
    const world = toWorld(
      gesture.rect,
      vp,
      gesture.camera,
      gesture.canvas,
      sample.clientX,
      sample.clientY,
    );

    if (gesture.kind === 'move') {
      const rawX = world.x - gesture.start.x;
      const rawY = world.y - gesture.start.y;
      const drafts = new Map<string, Transform>();
      const place = (dx: number, dy: number) => {
        for (const [id, origin] of gesture.origins) {
          drafts.set(id, sanitizeTransform(translateTransform(origin, dx, dy)));
        }
      };
      place(rawX, rawY);

      let guides: SnapGuide[] = [];
      let snapped = false;
      const bubble = gesture.bubbleId ? drafts.get(gesture.bubbleId) : undefined;
      if (bubble) {
        const corner = snapBubbleCorner(
          boundsOf(bubble),
          gesture.canvas,
          12 / (vp.scale * Math.max(gesture.camera.scale, 1e-4)),
        );
        if (corner) {
          snapped = true;
          place(rawX + corner.dx, rawY + corner.dy);
        }
      }

      if (!snapped) {
        const bounds = unionBounds([...drafts.values()]);
        if (bounds) {
          const result = snapBounds(bounds, {
            canvas: gesture.canvas,
            targets: gesture.targets,
            safeArea: gesture.safeArea,
            threshold: 8 / (vp.scale * Math.max(gesture.camera.scale, 1e-4)),
          });
          guides = result.guides;
          if (result.dx !== 0 || result.dy !== 0) place(rawX + result.dx, rawY + result.dy);
        }
      }

      const group = unionBounds([...drafts.values()]);
      if (group) {
        const correction = clampBoundsToCanvas(group, gesture.canvas);
        if (correction.x !== 0 || correction.y !== 0) {
          for (const [id, transform] of drafts) {
            drafts.set(id, translateTransform(transform, correction.x, correction.y));
          }
        }
      }

      draftsRef.current = drafts;
      for (const [id, transform] of drafts) {
        writeBox(id, transform, vp, gesture.camera, gesture.canvas);
      }
      if (drafts.size > 1) {
        drawUnion([...drafts.values()], vp, gesture.camera, gesture.canvas);
      }
      showGuides(guides, vp, gesture.camera, gesture.canvas);
      return;
    }

    if (gesture.kind === 'resize') {
      const delta = { x: world.x - gesture.start.x, y: world.y - gesture.start.y };
      const result = resizeTransformSnapped(gesture.origin, gesture.handle, delta, {
        keepAspect: sample.shiftKey,
        fromCenter: sample.altKey,
        snap: {
          canvas: gesture.canvas,
          targets: gesture.targets,
          safeArea: gesture.safeArea,
          threshold: 8 / (vp.scale * Math.max(gesture.camera.scale, 1e-4)),
        },
      });
      const next = clampTransformToCanvas(result.transform, gesture.canvas);
      draftsRef.current = new Map([[gesture.id, next]]);
      writeBox(gesture.id, next, vp, gesture.camera, gesture.canvas);
      showGuides(result.guides, vp, gesture.camera, gesture.canvas);
      return;
    }

    if (gesture.kind === 'rotate') {
      const next = rotateTransform(gesture.origin, gesture.start, world, {
        snap: sample.shiftKey,
      });
      draftsRef.current = new Map([[gesture.id, next]]);
      writeBox(gesture.id, next, vp, gesture.camera, gesture.canvas);
      showGuides([], vp, gesture.camera, gesture.canvas);
      return;
    }

    if (gesture.kind === 'marquee') {
      drawMarquee(rectFromPoints(gesture.start, world), vp, gesture.camera, gesture.canvas);
      return;
    }

    const focus = clampZoomFocus(
      {
        x: world.x / Math.max(1, gesture.canvas.width),
        y: world.y / Math.max(1, gesture.canvas.height),
      },
      gesture.zoom.scale,
      gesture.canvas,
    );
    gesture.focus = focus;
    drawZoom(
      { ...gesture.zoom, focus: { mode: 'fixed', x: focus.x, y: focus.y } },
      gesture.canvas,
      vp,
      gesture.camera,
    );
  };

  const flush = () => {
    frameRef.current = 0;
    const gesture = gestureRef.current;
    const sample = sampleRef.current;
    if (!gesture || !sample) return;
    applySample(gesture, sample, gesture.viewport);
  };

  const schedule = () => {
    if (frameRef.current) return;
    frameRef.current = requestAnimationFrame(flush);
  };

  /**
   * Zoom focus/scale lives on `Project.zooms`, which has no bound store action yet (WS-1 owns
   * `ops.ts`/`projectStore.ts`). `replaceZoom` is the pure document op; the open transaction
   * makes `commitTransaction` push one snapshot, so a reticle gesture is one undo entry.
   */
  const commitZoom = (next: ZoomSegment) => {
    const store = useProjectStore.getState();
    const project = replaceZoom(store.project, next);
    if (project === store.project) return;
    useProjectStore.setState({ project });
  };

  const resizeSelectedBubble = (factor: number) => {
    if (!primaryClip) return;
    const store = useProjectStore.getState();
    store.beginTransaction();
    store.setClipTransform(primaryClip.id, resizeBubble(primaryClip.transform, factor));
    store.commitTransaction();
  };

  const applyBubblePreset = (corner: BubbleCorner) => {
    if (!primaryClip) return;
    const store = useProjectStore.getState();
    const next = placeBubble(primaryClip.transform, project.canvas, corner);
    store.beginTransaction();
    store.setClipTransform(primaryClip.id, next);
    store.commitTransaction();
  };

  const handlePointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    const target = event.target as HTMLElement;
    if (target.closest('[data-ui]')) return;
    const root = rootRef.current;
    if (!root) return;

    const rect = root.getBoundingClientRect();
    const vp = viewport;
    const state = useProjectStore.getState();
    const view = previewCamera(state.project, transport.time);
    const canvas = state.project.canvas;
    const start = toWorld(rect, vp, view, canvas, event.clientX, event.clientY);
    const base = {
      pointerId: event.pointerId,
      rect,
      viewport: vp,
      camera: view,
      canvas,
      safeArea: contentRect(canvas, state.project.background.padding ?? 0),
      start,
    };

    if (event.cancelable) event.preventDefault();
    root.focus({ preventScroll: true });
    try {
      root.setPointerCapture(event.pointerId);
    } catch {
      // Pointer capture is best-effort (synthetic events in tests have no pointer).
    }

    const zoomHandle = target.closest('[data-zoom-drag]');
    if (zoomHandle && zoom) {
      const focus = clampZoomFocus(
        {
          x: start.x / Math.max(1, project.canvas.width),
          y: start.y / Math.max(1, project.canvas.height),
        },
        zoom.scale,
        project.canvas,
      );
      beginTransaction();
      gestureRef.current = {
        ...base,
        kind: 'zoom',
        zoom,
        focus,
      };
      drawZoom({ ...zoom, focus: { mode: 'fixed', x: focus.x, y: focus.y } }, canvas, vp, view);
      return;
    }

    // Any clip gesture ends zoom-focus editing so the two overlays never compete.
    if (zoomId) setZoomId(null);

    const handleElement = target.closest<HTMLElement>('[data-handle]');
    const handle = handleElement?.dataset.handle;
    if (handle === 'rotate' && primaryClip) {
      beginTransaction();
      gestureRef.current = {
        ...base,
        kind: 'rotate',
        id: primaryClip.id,
        origin: primaryClip.transform,
      };
      return;
    }
    if (isResizeHandle(handle) && primaryClip) {
      beginTransaction();
      showGrid(true, vp, view, canvas);
      gestureRef.current = {
        ...base,
        kind: 'resize',
        id: primaryClip.id,
        handle,
        origin: primaryClip.transform,
        targets: visibleClips(project, transport.time)
          .filter((clip) => clip.id !== primaryClip.id)
          .map((clip) => boundsOf(clip.transform)),
      };
      return;
    }

    const clips = visibleClips(project, transport.time);
    const entries = clips.map((clip) => ({ id: clip.id, transform: clip.transform }));
    const hit = hitTestClips(entries, start);
    const shift = event.shiftKey;

    if (hit) {
      let nextIds = ids;
      if (shift) {
        if (ids.includes(hit.id)) {
          setSelection(ids.filter((id) => id !== hit.id));
          return;
        }
        nextIds = [...ids, hit.id];
      } else if (!ids.includes(hit.id) || ids.length > 1) {
        nextIds = [hit.id];
      }
      setSelection(nextIds);

      const origins = new Map<string, Transform>();
      for (const id of nextIds) {
        const clip = findClip(project, id);
        if (clip) origins.set(id, clip.transform);
      }
      if (origins.size === 0) return;

      const selectedSet = new Set(nextIds);
      const targets = clips
        .filter((clip) => !selectedSet.has(clip.id))
        .map((clip) => boundsOf(clip.transform));
      const bubbleClip = nextIds.length === 1 ? findClip(project, nextIds[0] ?? '') : undefined;

      beginTransaction();
      gestureRef.current = {
        ...base,
        kind: 'move',
        ids: nextIds,
        origins,
        targets,
        bubbleId: bubbleClip?.kind === 'webcam' ? bubbleClip.id : undefined,
      };
      showGrid(true, vp, view, canvas);
      return;
    }

    if (!shift) setSelection([]);
    gestureRef.current = {
      ...base,
      kind: 'marquee',
      additive: shift,
      base: shift ? ids : [],
      clips,
    };
  };

  const handlePointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!gestureRef.current) return;
    sampleRef.current = {
      clientX: event.clientX,
      clientY: event.clientY,
      shiftKey: event.shiftKey,
      altKey: event.altKey,
    };
    if (event.cancelable) event.preventDefault();
    schedule();
  };

  const finish = (cancelled: boolean) => {
    const gesture = gestureRef.current;
    if (!gesture) return;

    if (frameRef.current) {
      cancelAnimationFrame(frameRef.current);
      frameRef.current = 0;
    }
    if (!cancelled && sampleRef.current) {
      applySample(gesture, sampleRef.current, gesture.viewport);
    }

    if (gesture.kind === 'marquee') {
      if (!cancelled) {
        const sample = sampleRef.current;
        const end = sample
          ? toWorld(
              gesture.rect,
              gesture.viewport,
              gesture.camera,
              gesture.canvas,
              sample.clientX,
              sample.clientY,
            )
          : gesture.start;
        const hits = marqueeSelection(gesture.clips, rectFromPoints(gesture.start, end));
        const merged = gesture.additive ? Array.from(new Set([...gesture.base, ...hits])) : hits;
        setSelection(merged);
      }
    } else if (gesture.kind === 'zoom') {
      if (cancelled) {
        abortTransaction();
      } else {
        commitZoom(setZoomFocus(gesture.zoom, gesture.focus, gesture.canvas));
        finishTransaction();
      }
    } else if (cancelled) {
      abortTransaction();
    } else {
      const drafts = draftsRef.current;
      if (drafts.size > 0) {
        const store = useProjectStore.getState();
        for (const [id, transform] of drafts) {
          store.setClipTransform(id, transform);
        }
      }
      finishTransaction();
    }

    draftsRef.current.clear();
    gestureRef.current = null;
    sampleRef.current = null;

    const root = rootRef.current;
    if (root) {
      try {
        if (root.hasPointerCapture(gesture.pointerId))
          root.releasePointerCapture(gesture.pointerId);
      } catch {
        // The pointer may already be gone.
      }
    }

    showGuides([], gesture.viewport, gesture.camera, gesture.canvas);
    showGrid(false, gesture.viewport, gesture.camera, gesture.canvas);
    drawMarquee(null, gesture.viewport, gesture.camera, gesture.canvas);

    // Reconcile the DOM with the committed document (also covers a cancelled gesture).
    const state = useProjectStore.getState();
    const selectionIds = gesture.kind === 'move' ? gesture.ids : ids;
    const committed = selectionIds
      .map((id) => findClip(state.project, id))
      .filter((clip): clip is Clip => clip !== undefined);
    for (const clip of committed) {
      writeBox(clip.id, clip.transform, gesture.viewport, gesture.camera, gesture.canvas);
    }
    drawUnion(
      committed.map((clip) => clip.transform),
      gesture.viewport,
      gesture.camera,
      gesture.canvas,
    );
    if (gesture.kind === 'zoom') {
      const zoomSegment = readZooms(state.project).find(
        (candidate) => candidate.id === gesture.zoom.id,
      );
      if (zoomSegment) {
        drawZoom(zoomSegment, gesture.canvas, gesture.viewport, gesture.camera);
      }
    }
  };

  const handlePointerUp = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!gestureRef.current) return;
    sampleRef.current = {
      clientX: event.clientX,
      clientY: event.clientY,
      shiftKey: event.shiftKey,
      altKey: event.altKey,
    };
    finish(false);
  };

  const handlePointerCancel = () => {
    finish(true);
  };

  const handleKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'Escape') {
      if (!zoomId && ids.length === 0) return;
      event.preventDefault();
      event.stopPropagation();
      setZoomId(null);
      setSelection([]);
      return;
    }

    if (event.key === 'Delete' || event.key === 'Backspace') {
      if (ids.length === 0) return;
      event.preventDefault();
      event.stopPropagation();
      const store = useProjectStore.getState();
      const existing = ids.filter((id) => findClip(store.project, id) !== undefined);
      if (existing.length === 0) return;
      // One transaction: deleting a multi-selection is a single undo entry.
      store.beginTransaction();
      for (const id of existing) store.removeClip(id);
      store.commitTransaction();
      setIds([]);
      store.selectClip(null);
      return;
    }

    const step = event.shiftKey ? 10 : 1;
    let dx = 0;
    let dy = 0;
    if (event.key === 'ArrowLeft') dx = -step;
    else if (event.key === 'ArrowRight') dx = step;
    else if (event.key === 'ArrowUp') dy = -step;
    else if (event.key === 'ArrowDown') dy = step;
    else return;
    if (selectedClips.length === 0) return;

    event.preventDefault();
    event.stopPropagation();

    const drafts = selectedClips.map((clip) => ({
      id: clip.id,
      transform: sanitizeTransform(translateTransform(clip.transform, dx, dy)),
    }));
    const group = unionBounds(drafts.map((draft) => draft.transform));
    if (group) {
      const correction = clampBoundsToCanvas(group, project.canvas);
      if (correction.x !== 0 || correction.y !== 0) {
        for (const draft of drafts) {
          draft.transform = translateTransform(draft.transform, correction.x, correction.y);
        }
      }
    }

    const store = useProjectStore.getState();
    store.beginTransaction();
    for (const draft of drafts) store.setClipTransform(draft.id, draft.transform);
    store.commitTransaction();
  };

  const handleWheel = (event: ReactWheelEvent<HTMLDivElement>) => {
    if (!zoomId) return;
    event.preventDefault();
    event.stopPropagation();
    const store = useProjectStore.getState();
    const current = readZooms(store.project).find((candidate) => candidate.id === zoomId);
    if (!current) return;
    const scale = zoomScaleFromWheel(current.scale, event.deltaY);
    if (scale === current.scale) return;
    const next = setZoomScale(current, scale, store.project.canvas);
    if (!wheelOpenRef.current) {
      store.beginTransaction();
      wheelOpenRef.current = true;
    }
    commitZoom(next);
    if (wheelTimerRef.current !== null) window.clearTimeout(wheelTimerRef.current);
    wheelTimerRef.current = window.setTimeout(() => {
      wheelTimerRef.current = null;
      if (wheelOpenRef.current) {
        wheelOpenRef.current = false;
        useProjectStore.getState().commitTransaction();
      }
    }, 260);
  };

  const union =
    selectedClips.length > 1 ? unionBounds(selectedClips.map((clip) => clip.transform)) : null;
  const unionRect = union ? cameraRect(union, camera, project.canvas) : null;
  const zoomArea = zoom
    ? cameraRect(zoomedArea(zoom, project.canvas), camera, project.canvas)
    : null;

  return (
    <div
      ref={rootRef}
      className="group absolute inset-0 z-20 select-none outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-inset"
      style={{ touchAction: 'none' }}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerCancel={handlePointerCancel}
      onKeyDown={handleKeyDown}
      onWheel={handleWheel}
      tabIndex={-1}
      role="application"
      aria-label="Preview selection and transform"
    >
      <div
        ref={gridRef}
        data-grid
        aria-hidden
        className="pointer-events-none absolute z-0 border border-accent/10 opacity-0 transition-opacity duration-[140ms] ease-[var(--ease-out)] motion-reduce:transition-none"
        style={{
          backgroundImage:
            'linear-gradient(to right, rgba(169,188,201,0.07) 1px, transparent 1px), linear-gradient(to bottom, rgba(169,188,201,0.07) 1px, transparent 1px)',
          backgroundRepeat: 'repeat',
        }}
      />
      {selectedClips.map((clip) => {
        const rect = cameraRect(effectiveRect(clip.transform), camera, project.canvas);
        const single = selectedClips.length === 1;
        return (
          <div
            key={clip.id}
            data-clip-box={clip.id}
            ref={(element) => {
              if (element) boxRefs.current.set(clip.id, element);
              else boxRefs.current.delete(clip.id);
            }}
            className={`absolute cursor-move border ${
              single
                ? 'border-accent outline outline-1 outline-canvas outline-offset-1'
                : 'border-dashed border-accent/50'
            }`}
            style={{
              left: viewport.offsetX + rect.x * viewport.scale,
              top: viewport.offsetY + rect.y * viewport.scale,
              width: rect.width * viewport.scale,
              height: rect.height * viewport.scale,
              borderRadius:
                Math.max(0, clip.transform.radius) *
                Math.max(clip.transform.scale, 0.01) *
                Math.max(camera.scale, 1e-4) *
                viewport.scale,
              transform: `rotate(${clip.transform.rotation}deg)`,
              touchAction: 'none',
            }}
          >
            <span className="pointer-events-none absolute -bottom-6 left-0 max-w-full truncate rounded-xs bg-accent px-1.5 py-0.5 text-[10px] font-medium text-accent-ink">
              {clip.name}
            </span>
            {single ? (
              <>
                {HANDLE_LAYOUT.map(({ handle, left, top, cursor }) => (
                  <span
                    key={handle}
                    data-handle={handle}
                    className={`absolute grid size-6 place-items-center ${cursor}`}
                    style={{
                      left,
                      top,
                      transform: 'translate(-50%, -50%)',
                      touchAction: 'none',
                    }}
                  >
                    <span className="pointer-events-none size-2 rounded-[2px] border border-bone-ink/70 bg-bone group-focus:ring-2 group-focus:ring-accent group-focus:ring-offset-1 group-focus:ring-offset-canvas" />
                  </span>
                ))}
                <div
                  data-handle="rotate"
                  className="absolute left-1/2 top-0 flex h-8 w-6 -translate-x-1/2 -translate-y-8 cursor-grab items-start justify-center active:cursor-grabbing"
                  style={{ touchAction: 'none' }}
                >
                  <span className="pointer-events-none absolute bottom-0 h-5 w-px bg-accent/70" />
                  <span className="pointer-events-none size-3 rounded-full border border-bone-ink/70 bg-bone group-focus:ring-2 group-focus:ring-accent group-focus:ring-offset-1 group-focus:ring-offset-canvas" />
                </div>
              </>
            ) : null}
          </div>
        );
      })}

      <div
        ref={unionRef}
        data-union
        className="pointer-events-none absolute border border-dashed border-accent/60"
        style={{
          display: unionRect ? 'block' : 'none',
          left: unionRect ? viewport.offsetX + unionRect.x * viewport.scale : 0,
          top: unionRect ? viewport.offsetY + unionRect.y * viewport.scale : 0,
          width: unionRect ? unionRect.width * viewport.scale : 0,
          height: unionRect ? unionRect.height * viewport.scale : 0,
        }}
      >
        <span className="absolute -top-5 left-0 rounded-xs bg-accent px-1.5 py-0.5 text-[10px] font-medium text-accent-ink">
          {selectedClips.length} clips
        </span>
      </div>

      <div
        ref={guideXRef}
        data-guide="x"
        className="pointer-events-none absolute top-0 bottom-0 z-10 hidden w-px bg-accent/80 motion-safe:animate-fade-in motion-reduce:animate-none"
        style={{ display: 'none' }}
      />
      <div
        ref={guideYRef}
        data-guide="y"
        className="pointer-events-none absolute right-0 left-0 z-10 hidden h-px bg-accent/80 motion-safe:animate-fade-in motion-reduce:animate-none"
        style={{ display: 'none' }}
      />

      <div
        ref={marqueeRef}
        data-marquee
        className="pointer-events-none absolute border border-accent/70 bg-accent/10"
        style={{ display: 'none' }}
      />

      {zoom && zoomArea ? (
        <div
          ref={zoomAreaRef}
          data-zoom-area
          className="pointer-events-none absolute border border-dashed border-accent/60 bg-accent/[0.04]"
          style={{
            left: viewport.offsetX + zoomArea.x * viewport.scale,
            top: viewport.offsetY + zoomArea.y * viewport.scale,
            width: zoomArea.width * viewport.scale,
            height: zoomArea.height * viewport.scale,
          }}
        >
          <span className="absolute -top-5 left-0 rounded-xs bg-accent px-1.5 py-0.5 font-mono text-[10px] font-medium text-accent-ink">
            {zoom.scale.toFixed(2)}×
          </span>
          <span className="absolute inset-y-0 left-1/2 w-px -translate-x-1/2 bg-accent/25" />
          <span className="absolute inset-x-0 top-1/2 h-px -translate-y-1/2 bg-accent/25" />
          <div
            data-zoom-drag
            className="pointer-events-auto absolute top-1/2 left-1/2 grid size-10 -translate-x-1/2 -translate-y-1/2 cursor-crosshair place-items-center rounded-full"
            style={{ touchAction: 'none' }}
            title="Drag to aim the zoom, scroll to change its scale"
            role="presentation"
          >
            <span className="pointer-events-none absolute size-6 rounded-full border-2 border-accent bg-accent-soft" />
            <span className="pointer-events-none size-1.5 rounded-full bg-accent" />
          </div>
        </div>
      ) : null}

      {zooms.length > 0 ? (
        <div
          data-ui
          className="pointer-events-auto absolute top-3 left-1/2 z-20 flex -translate-x-1/2 items-center gap-0.5 rounded-sm border border-line-strong bg-panel-raised p-0.5 text-[10px] font-medium text-muted shadow-popover"
        >
          <span className="px-2 text-[10px] font-semibold tracking-[0.08em] text-faint uppercase">
            Focus
          </span>
          {zooms.map((segment, index) => {
            const active = segment.id === zoomId;
            return (
              <Button
                key={segment.id}
                size="xs"
                variant="ghost"
                aria-pressed={active}
                onClick={() => {
                  const next = active ? null : segment.id;
                  setZoomId(next);
                  if (next) setSelection([]);
                }}
                className={
                  active
                    ? 'h-6 rounded-xs bg-accent px-2 text-accent-ink hover:bg-accent-bright hover:text-accent-ink'
                    : 'h-6 rounded-xs px-2'
                }
              >
                Zoom {index + 1}
              </Button>
            );
          })}
        </div>
      ) : null}

      {selectedClips.length === 1 && primaryClip?.kind === 'webcam' ? (
        <div
          data-ui
          className="pointer-events-auto absolute bottom-12 left-1/2 z-20 flex -translate-x-1/2 items-center gap-0.5 rounded-sm border border-line-strong bg-panel-raised p-0.5 pr-1 pl-2 text-muted shadow-popover"
        >
          <span className="text-[10px] font-semibold tracking-[0.08em] text-faint uppercase">
            Bubble
          </span>
          <IconButton
            label="Make the webcam bubble smaller"
            tooltip={false}
            size="xs"
            variant="ghost"
            className="rounded-xs text-sm"
            onClick={() => resizeSelectedBubble(0.82)}
          >
            −
          </IconButton>
          <IconButton
            label="Make the webcam bubble larger"
            tooltip={false}
            size="xs"
            variant="ghost"
            className="rounded-xs text-sm"
            onClick={() => resizeSelectedBubble(1.22)}
          >
            +
          </IconButton>
          <span className="mx-1 h-4 w-px bg-line" />
          {BUBBLE_CORNERS.map((corner) => (
            <IconButton
              key={corner}
              label={`Snap webcam to the ${corner} corner`}
              tooltip={false}
              size="xs"
              variant="ghost"
              className="rounded-xs text-sm"
              onClick={() => applyBubblePreset(corner)}
            >
              {BUBBLE_ARROWS[corner]}
            </IconButton>
          ))}
        </div>
      ) : null}
    </div>
  );
}
