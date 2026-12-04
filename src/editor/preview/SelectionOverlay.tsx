import type {
  KeyboardEvent as ReactKeyboardEvent,
  PointerEvent as ReactPointerEvent,
  WheelEvent as ReactWheelEvent,
} from 'react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useProjectStore } from '@/state/projectStore';
import { type Clip, findClip, type Transform } from '@/state/schema';
import { transport } from '@/state/transport';
import {
  BUBBLE_CORNERS,
  type BubbleCorner,
  boundsOf,
  clampBoundsToCanvas,
  clampTransformToCanvas,
  clampZoomFocus,
  effectiveRect,
  hitTestClips,
  marqueeSelection,
  type Point,
  placeBubble,
  RESIZE_HANDLES,
  type ResizeHandle,
  readZooms,
  rectFromPoints,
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
  viewport: Viewport;
  /** Kept for callers that already pass the selected clip; selection lives in the store now. */
  clip?: Clip;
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
  start: Point;
}

interface MoveGesture extends GestureBase {
  kind: 'move';
  ids: string[];
  origins: Map<string, Transform>;
  /** Axis-aligned bounds of the other clips, for smart snapping. */
  targets: { x: number; y: number; width: number; height: number }[];
  canvas: Size;
  bubbleId?: string;
}

interface ResizeGesture extends GestureBase {
  kind: 'resize';
  id: string;
  handle: ResizeHandle;
  origin: Transform;
  /** Axis-aligned boxes of the other visible clips, for edge snapping. */
  targets: { x: number; y: number; width: number; height: number }[];
  canvas: Size;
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
  canvas: Size;
}

type Gesture = MoveGesture | ResizeGesture | RotateGesture | MarqueeGesture | ZoomGesture;

interface PointerSample {
  clientX: number;
  clientY: number;
  shiftKey: boolean;
  altKey: boolean;
}

function sameFocus(a: ZoomSegment, b: ZoomSegment): boolean {
  return (
    a.focus.mode === b.focus.mode &&
    Math.abs(a.focus.x - b.focus.x) < 1e-6 &&
    Math.abs(a.focus.y - b.focus.y) < 1e-6
  );
}

function sameZoom(a: ZoomSegment, b: ZoomSegment): boolean {
  return (
    Math.abs(a.start - b.start) < 1e-6 &&
    Math.abs(a.end - b.end) < 1e-6 &&
    Math.abs(a.scale - b.scale) < 1e-4 &&
    sameFocus(a, b)
  );
}

function toWorld(
  rect: Pick<DOMRect, 'left' | 'top'>,
  viewport: Viewport,
  clientX: number,
  clientY: number,
): Point {
  return {
    x: (clientX - rect.left - viewport.offsetX) / viewport.scale,
    y: (clientY - rect.top - viewport.offsetY) / viewport.scale,
  };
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

  const writeBox = (id: string, transform: Transform, vp: Viewport) => {
    const element = boxRefs.current.get(id);
    if (!element) return;
    const rect = effectiveRect(transform);
    element.style.left = `${vp.offsetX + rect.x * vp.scale}px`;
    element.style.top = `${vp.offsetY + rect.y * vp.scale}px`;
    element.style.width = `${rect.width * vp.scale}px`;
    element.style.height = `${rect.height * vp.scale}px`;
    element.style.transform = `rotate(${transform.rotation}deg)`;
    const radius = Math.max(0, transform.radius) * Math.max(transform.scale, 0.01) * vp.scale;
    element.style.borderRadius = `${radius}px`;
  };

  const showGuides = (guides: readonly SnapGuide[], vp: Viewport) => {
    const vertical = guideXRef.current;
    const horizontal = guideYRef.current;
    const x = guides.find((guide) => guide.axis === 'x');
    const y = guides.find((guide) => guide.axis === 'y');
    if (vertical) {
      vertical.style.display = x ? 'block' : 'none';
      if (x) vertical.style.left = `${vp.offsetX + x.position * vp.scale}px`;
    }
    if (horizontal) {
      horizontal.style.display = y ? 'block' : 'none';
      if (y) horizontal.style.top = `${vp.offsetY + y.position * vp.scale}px`;
    }
  };

  const drawUnion = (transforms: readonly Transform[], vp: Viewport) => {
    const element = unionRef.current;
    if (!element) return;
    const bounds = transforms.length > 1 ? unionBounds(transforms) : null;
    if (!bounds) {
      element.style.display = 'none';
      return;
    }
    element.style.display = 'block';
    element.style.left = `${vp.offsetX + bounds.x * vp.scale}px`;
    element.style.top = `${vp.offsetY + bounds.y * vp.scale}px`;
    element.style.width = `${bounds.width * vp.scale}px`;
    element.style.height = `${bounds.height * vp.scale}px`;
  };

  const drawMarquee = (
    rect: { x: number; y: number; width: number; height: number } | null,
    vp: Viewport,
  ) => {
    const element = marqueeRef.current;
    if (!element) return;
    if (!rect || (rect.width * vp.scale < 2 && rect.height * vp.scale < 2)) {
      element.style.display = 'none';
      return;
    }
    element.style.display = 'block';
    element.style.left = `${vp.offsetX + rect.x * vp.scale}px`;
    element.style.top = `${vp.offsetY + rect.y * vp.scale}px`;
    element.style.width = `${rect.width * vp.scale}px`;
    element.style.height = `${rect.height * vp.scale}px`;
  };

  const drawZoom = (segment: ZoomSegment, canvas: Size, vp: Viewport) => {
    const element = zoomAreaRef.current;
    if (!element) return;
    const area = zoomedArea(segment, canvas);
    element.style.left = `${vp.offsetX + area.x * vp.scale}px`;
    element.style.top = `${vp.offsetY + area.y * vp.scale}px`;
    element.style.width = `${area.width * vp.scale}px`;
    element.style.height = `${area.height * vp.scale}px`;
  };

  const applySample = (gesture: Gesture, sample: PointerSample, vp: Viewport) => {
    const world = toWorld(gesture.rect, vp, sample.clientX, sample.clientY);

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
        const corner = snapBubbleCorner(boundsOf(bubble), gesture.canvas, 12 / vp.scale);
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
            threshold: 7 / vp.scale,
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
      for (const [id, transform] of drafts) writeBox(id, transform, vp);
      if (drafts.size > 1) drawUnion([...drafts.values()], vp);
      showGuides(guides, vp);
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
          threshold: 7 / vp.scale,
        },
      });
      const next = clampTransformToCanvas(result.transform, gesture.canvas);
      draftsRef.current = new Map([[gesture.id, next]]);
      writeBox(gesture.id, next, vp);
      showGuides(result.guides, vp);
      return;
    }

    if (gesture.kind === 'rotate') {
      const next = rotateTransform(gesture.origin, gesture.start, world, {
        snap: sample.shiftKey,
      });
      draftsRef.current = new Map([[gesture.id, next]]);
      writeBox(gesture.id, next, vp);
      showGuides([], vp);
      return;
    }

    if (gesture.kind === 'marquee') {
      drawMarquee(rectFromPoints(gesture.start, world), vp);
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
   * Zoom focus/scale lives on `Project.zooms`, which has no store action yet (WS-1 owns ops).
   * Writing the document inside an open transaction keeps the gesture as one undo entry and
   * lets `commitTransaction` push the snapshot. `readZooms` preserves every optional field.
   */
  const commitZoom = (next: ZoomSegment) => {
    const store = useProjectStore.getState();
    const current = readZooms(store.project);
    const previous = current.find((candidate) => candidate.id === next.id);
    if (!previous || sameZoom(previous, next)) return;
    const zooms = current.map((candidate) => (candidate.id === next.id ? next : candidate));
    useProjectStore.setState({
      project: { ...store.project, zooms, updatedAt: new Date().toISOString() },
    });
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
    const start = toWorld(rect, vp, event.clientX, event.clientY);
    const base = { pointerId: event.pointerId, rect, viewport: vp, start };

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
        canvas: project.canvas,
      };
      drawZoom({ ...zoom, focus: { mode: 'fixed', x: focus.x, y: focus.y } }, project.canvas, vp);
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
      gestureRef.current = {
        ...base,
        kind: 'resize',
        id: primaryClip.id,
        handle,
        origin: primaryClip.transform,
        targets: visibleClips(project, transport.time)
          .filter((clip) => clip.id !== primaryClip.id)
          .map((clip) => boundsOf(clip.transform)),
        canvas: project.canvas,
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
        canvas: project.canvas,
        bubbleId: bubbleClip?.kind === 'webcam' ? bubbleClip.id : undefined,
      };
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
          ? toWorld(gesture.rect, gesture.viewport, sample.clientX, sample.clientY)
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

    showGuides([], gesture.viewport);
    drawMarquee(null, gesture.viewport);

    // Reconcile the DOM with the committed document (also covers a cancelled gesture).
    const state = useProjectStore.getState();
    const selectionIds = gesture.kind === 'move' ? gesture.ids : ids;
    const committed = selectionIds
      .map((id) => findClip(state.project, id))
      .filter((clip): clip is Clip => clip !== undefined);
    for (const clip of committed) writeBox(clip.id, clip.transform, gesture.viewport);
    drawUnion(
      committed.map((clip) => clip.transform),
      gesture.viewport,
    );
    if (gesture.kind === 'zoom') {
      const zoomSegment = readZooms(state.project).find(
        (candidate) => candidate.id === gesture.zoom.id,
      );
      if (zoomSegment) drawZoom(zoomSegment, gesture.canvas, gesture.viewport);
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
  const zoomArea = zoom ? zoomedArea(zoom, project.canvas) : null;

  return (
    <div
      ref={rootRef}
      className="absolute inset-0 select-none outline-none"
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
      {selectedClips.map((clip) => {
        const rect = effectiveRect(clip.transform);
        const single = selectedClips.length === 1;
        return (
          <div
            key={clip.id}
            data-clip-box={clip.id}
            ref={(element) => {
              if (element) boxRefs.current.set(clip.id, element);
              else boxRefs.current.delete(clip.id);
            }}
            className={`absolute cursor-move border border-emerald-400/90 ${
              single ? '' : 'border-emerald-400/40'
            }`}
            style={{
              left: viewport.offsetX + rect.x * viewport.scale,
              top: viewport.offsetY + rect.y * viewport.scale,
              width: rect.width * viewport.scale,
              height: rect.height * viewport.scale,
              borderRadius:
                Math.max(0, clip.transform.radius) *
                Math.max(clip.transform.scale, 0.01) *
                viewport.scale,
              transform: `rotate(${clip.transform.rotation}deg)`,
              touchAction: 'none',
            }}
          >
            <span className="pointer-events-none absolute -bottom-6 left-0 max-w-full truncate rounded bg-emerald-400 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-950 shadow">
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
                    <span className="pointer-events-none size-2.5 rounded-[3px] border border-emerald-950/80 bg-white shadow-[0_1px_2px_rgba(0,0,0,0.55)]" />
                  </span>
                ))}
                <div
                  data-handle="rotate"
                  className="absolute left-1/2 top-0 flex h-8 w-6 -translate-x-1/2 -translate-y-8 cursor-grab items-start justify-center active:cursor-grabbing"
                  style={{ touchAction: 'none' }}
                >
                  <span className="pointer-events-none absolute bottom-0 h-5 w-px bg-emerald-400/70" />
                  <span className="pointer-events-none size-3 rounded-full border-2 border-emerald-500 bg-white shadow" />
                </div>
              </>
            ) : null}
          </div>
        );
      })}

      <div
        ref={unionRef}
        data-union
        className="pointer-events-none absolute border border-dashed border-emerald-300/70"
        style={{
          display: union ? 'block' : 'none',
          left: union ? viewport.offsetX + union.x * viewport.scale : 0,
          top: union ? viewport.offsetY + union.y * viewport.scale : 0,
          width: union ? union.width * viewport.scale : 0,
          height: union ? union.height * viewport.scale : 0,
        }}
      >
        <span className="absolute -top-5 left-0 rounded bg-emerald-300/90 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-950">
          {selectedClips.length} clips
        </span>
      </div>

      <div
        ref={guideXRef}
        data-guide="x"
        className="pointer-events-none absolute top-0 bottom-0 hidden w-px bg-pink-400/80 shadow-[0_0_8px_rgba(244,114,182,0.65)]"
        style={{ display: 'none' }}
      />
      <div
        ref={guideYRef}
        data-guide="y"
        className="pointer-events-none absolute right-0 left-0 hidden h-px bg-pink-400/80 shadow-[0_0_8px_rgba(244,114,182,0.65)]"
        style={{ display: 'none' }}
      />

      <div
        ref={marqueeRef}
        data-marquee
        className="pointer-events-none absolute border border-emerald-300/80 bg-emerald-400/10"
        style={{ display: 'none' }}
      />

      {zoom && zoomArea ? (
        <div
          ref={zoomAreaRef}
          data-zoom-area
          className="pointer-events-none absolute border border-dashed border-amber-300/70 bg-amber-300/[0.04]"
          style={{
            left: viewport.offsetX + zoomArea.x * viewport.scale,
            top: viewport.offsetY + zoomArea.y * viewport.scale,
            width: zoomArea.width * viewport.scale,
            height: zoomArea.height * viewport.scale,
          }}
        >
          <span className="absolute -top-5 left-0 rounded bg-amber-300 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-amber-950">
            {zoom.scale.toFixed(2)}×
          </span>
          <span className="absolute inset-y-0 left-1/2 w-px -translate-x-1/2 bg-amber-200/25" />
          <span className="absolute inset-x-0 top-1/2 h-px -translate-y-1/2 bg-amber-200/25" />
          <div
            data-zoom-drag
            className="pointer-events-auto absolute top-1/2 left-1/2 grid size-10 -translate-x-1/2 -translate-y-1/2 cursor-crosshair place-items-center rounded-full"
            style={{ touchAction: 'none' }}
            title="Drag to aim the zoom, scroll to change its scale"
            role="presentation"
          >
            <span className="pointer-events-none absolute size-6 rounded-full border-2 border-amber-300 bg-amber-300/20 shadow-[0_0_14px_rgba(252,211,77,0.7)]" />
            <span className="pointer-events-none size-1.5 rounded-full bg-amber-100" />
          </div>
        </div>
      ) : null}

      {zooms.length > 0 ? (
        <div
          data-ui
          className="pointer-events-auto absolute top-3 left-1/2 z-20 flex -translate-x-1/2 items-center gap-1 rounded-full border border-white/10 bg-black/65 p-1 text-[10px] font-medium text-zinc-300 backdrop-blur"
        >
          <span className="px-2 tracking-[0.14em] text-zinc-500 uppercase">Focus</span>
          {zooms.map((segment, index) => {
            const active = segment.id === zoomId;
            return (
              <button
                key={segment.id}
                type="button"
                aria-pressed={active}
                onClick={() => setZoomId(active ? null : segment.id)}
                className={`rounded-full px-2 py-1 transition-colors ${
                  active
                    ? 'bg-amber-300 text-amber-950'
                    : 'text-zinc-300 hover:bg-white/10 hover:text-white'
                }`}
              >
                Zoom {index + 1}
              </button>
            );
          })}
        </div>
      ) : null}

      {selectedClips.length === 1 && primaryClip?.kind === 'webcam' ? (
        <div
          data-ui
          className="pointer-events-auto absolute bottom-3 left-1/2 z-20 flex -translate-x-1/2 items-center gap-1 rounded-full border border-white/10 bg-black/65 p-1 pr-1.5 pl-2.5 backdrop-blur"
        >
          <span className="text-[10px] font-medium tracking-[0.14em] text-zinc-500 uppercase">
            Bubble
          </span>
          <button
            type="button"
            title="Make the webcam bubble smaller"
            aria-label="Make the webcam bubble smaller"
            onClick={() => resizeSelectedBubble(0.82)}
            className="grid size-6 place-items-center rounded-full text-sm text-zinc-300 transition-colors hover:bg-white/10 hover:text-white"
          >
            −
          </button>
          <button
            type="button"
            title="Make the webcam bubble larger"
            aria-label="Make the webcam bubble larger"
            onClick={() => resizeSelectedBubble(1.22)}
            className="grid size-6 place-items-center rounded-full text-sm text-zinc-300 transition-colors hover:bg-white/10 hover:text-white"
          >
            +
          </button>
          <span className="mx-0.5 h-4 w-px bg-white/10" />
          {BUBBLE_CORNERS.map((corner) => (
            <button
              key={corner}
              type="button"
              title={`Snap webcam to ${corner}`}
              aria-label={`Snap webcam to the ${corner} corner`}
              onClick={() => applyBubblePreset(corner)}
              className="grid size-6 place-items-center rounded-full text-sm text-zinc-300 transition-colors hover:bg-white/10 hover:text-white"
            >
              {BUBBLE_ARROWS[corner]}
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}
