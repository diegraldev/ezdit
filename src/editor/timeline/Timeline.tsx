import { AudioLines, Plus } from 'lucide-react';
import {
  type DragEvent,
  type RefObject,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  addKeystrokeBlock,
  createKeystrokeBlock,
  keyLaneLayout,
  moveKeystrokeBlock,
  removeKeystrokeBlock,
  trimKeystrokeBlock,
  updateKeystrokeBlockText,
} from '@/editor/keys/lane';
import type { ClipFades } from '@/state/ops';
import { useProjectStore } from '@/state/projectStore';
import { type Project, projectDuration, type Track } from '@/state/schema';
import { transport } from '@/state/transport';
import { CaptionLane } from './CaptionLane';
import { commitTimelineProject } from './commit';
import { KeystrokeLane } from './KeystrokeLane';
import { MEDIA_ASSET_DRAG_TYPE, type TimelineMediaSource, type TimelineProps } from './media';
import {
  addCaption,
  addZoom,
  type ClipMove,
  createCaption,
  createZoomSegment,
  mergeCaption,
  moveCaption,
  moveClips,
  moveTrack as moveTrackOp,
  moveZoom,
  readZooms,
  removeCaption,
  removeClips,
  removeTrack as removeTrackOp,
  removeZoom,
  rippleDelete,
  setTrackExtras,
  splitCaption,
  splitClipsAtTime,
  splittableClipsAtTime,
  type TrackExtras,
  trimCaption,
  trimZoom,
  updateCaptionText,
} from './pendingOps';
import { timelineSelection } from './selection';
import { Playhead, TimelineRuler, TimelineToolbar } from './TimelineChrome';
import { TrackRow } from './TrackRow';
import {
  anchoredScrollLeft,
  clampPixelsPerSecond,
  DEFAULT_PIXELS_PER_SECOND,
  isRowVisible,
  LABEL_WIDTH,
  layoutTracks,
  RULER_HEIGHT,
  timeAtCursor,
  timelineWidth,
  viewportNeedsRefresh,
  visibleTimeRange,
  xToTime,
} from './timelineMath';
import type { DropTrack, TimelineInteractions } from './types';
import { useTimelineDensity } from './useTimelineDensity';
import { useTimelineMedia } from './useTimelineMedia';
import { ZoomLane } from './ZoomLane';

interface Viewport {
  scrollLeft: number;
  scrollTop: number;
  width: number;
  height: number;
}

function useViewport(ref: RefObject<HTMLDivElement | null>): Viewport {
  const [viewport, setViewport] = useState<Viewport>({
    scrollLeft: 0,
    scrollTop: 0,
    width: 0,
    height: 0,
  });

  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    let frame = 0;
    let last: Viewport = {
      scrollLeft: element.scrollLeft,
      scrollTop: element.scrollTop,
      width: element.clientWidth,
      height: element.clientHeight,
    };
    const update = (force: boolean) => {
      frame = 0;
      const next: Viewport = {
        scrollLeft: element.scrollLeft,
        scrollTop: element.scrollTop,
        width: element.clientWidth,
        height: element.clientHeight,
      };
      if (!force && !viewportNeedsRefresh(last, next)) return;
      last = next;
      setViewport(next);
    };
    const onScroll = () => {
      if (frame === 0) frame = requestAnimationFrame(() => update(false));
    };
    // The overscan bands around the viewport are wider than the refresh
    // threshold, so the rendered window never exposes an empty strip while the
    // user scrolls. React only re-renders once every ~160 px, not every frame.
    update(true);
    element.addEventListener('scroll', onScroll, { passive: true });
    const observer = new ResizeObserver(() => update(true));
    observer.observe(element);
    return () => {
      element.removeEventListener('scroll', onScroll);
      observer.disconnect();
      if (frame !== 0) cancelAnimationFrame(frame);
    };
  }, [ref]);

  return viewport;
}

/** Icon-only add affordance that fits the 18–20px section strips. */
function LaneAddButton({ title, onClick }: { title: string; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={title}
      title={title}
      className="ml-auto grid size-4 shrink-0 place-items-center rounded-xs text-muted transition-colors hover:bg-white/5 hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-1 focus-visible:ring-offset-surface"
    >
      <Plus className="size-3" />
    </button>
  );
}

export function Timeline({
  media,
  initialPixelsPerSecond,
  initialTool = 'select',
  onMediaDrop,
  onCollapse,
  onGenerateCaptions,
}: TimelineProps = {}) {
  const project = useProjectStore((state) => state.project);
  const storeSelectedId = useProjectStore((state) => state.selectedClipId);
  const addTrack = useProjectStore((state) => state.addTrack);

  const [pixelsPerSecond, setPixelsPerSecond] = useState(() =>
    clampPixelsPerSecond(initialPixelsPerSecond ?? DEFAULT_PIXELS_PER_SECOND),
  );
  const [selectedIds, setSelectedIds] = useState<string[]>(() =>
    storeSelectedId ? [storeSelectedId] : [],
  );
  const [selectedZoomId, setSelectedZoomId] = useState<string | null>(null);
  const [selectedCaptionId, setSelectedCaptionId] = useState<string | null>(null);
  const [selectedKeyId, setSelectedKeyId] = useState<string | null>(null);
  const [bladeMode, setBladeMode] = useState(initialTool === 'blade');
  const [snapEnabled, setSnapEnabled] = useState(true);

  const scrollerRef = useRef<HTMLDivElement>(null);
  const guidesRef = useRef<HTMLDivElement>(null);
  const lanesRef = useRef(new Map<string, HTMLDivElement>());

  const selectedIdsRef = useRef(selectedIds);
  selectedIdsRef.current = selectedIds;
  const selectedZoomRef = useRef(selectedZoomId);
  selectedZoomRef.current = selectedZoomId;
  const selectedCaptionRef = useRef(selectedCaptionId);
  selectedCaptionRef.current = selectedCaptionId;
  const selectedKeyRef = useRef(selectedKeyId);
  selectedKeyRef.current = selectedKeyId;
  const ppsRef = useRef(pixelsPerSecond);
  ppsRef.current = pixelsPerSecond;
  const projectRef = useRef(project);
  projectRef.current = project;
  const snapRef = useRef(snapEnabled);
  snapRef.current = snapEnabled;

  const viewport = useViewport(scrollerRef);
  const density = useTimelineDensity();
  const mediaSource = useTimelineMedia(media, project);
  const zooms = useMemo(() => readZooms(project), [project]);
  const captions = project.captions;
  const keystrokes = project.keystrokes ?? [];
  const duration = Math.max(
    projectDuration(project),
    ...zooms.map((zoom) => zoom.end),
    ...captions.map((caption) => caption.end),
    ...keystrokes.map((block) => block.end),
  );
  const contentWidth = timelineWidth(duration, pixelsPerSecond);
  // Empty effects/captions lanes collapse to a 24px add strip so the default
  // four-track project fits the 304px panel without scrolling.
  const layout = useMemo(
    () =>
      layoutTracks(project.tracks, density, {
        effects: zooms.length > 0,
        captions: captions.length > 0,
      }),
    [project.tracks, density, zooms.length, captions.length],
  );
  const keyLane = useMemo(() => keyLaneLayout(layout, keystrokes), [layout, keystrokes]);
  const trackById = useMemo(
    () => new Map(project.tracks.map((track) => [track.id, track])),
    [project.tracks],
  );
  const anySolo = useMemo(
    () => project.tracks.some((track) => (track as typeof track & TrackExtras).solo === true),
    [project.tracks],
  );
  const trackPositions = useMemo(() => {
    const positions = new Map<string, { canMoveUp: boolean; canMoveDown: boolean }>();
    for (const kind of ['video', 'audio'] as const) {
      const group = project.tracks.filter((track) => track.kind === kind);
      group.forEach((track, index) => {
        positions.set(track.id, {
          canMoveUp: index > 0,
          canMoveDown: index < group.length - 1,
        });
      });
    }
    return positions;
  }, [project.tracks]);

  useEffect(() => {
    transport.setDuration(duration);
  }, [duration]);

  useEffect(() => {
    const current = selectedIdsRef.current;
    if (storeSelectedId === null) {
      if (current.length > 0) setSelectedIds([]);
      if (timelineSelection.get()?.type === 'clip') timelineSelection.set(null);
      return;
    }
    if (!current.includes(storeSelectedId)) setSelectedIds([storeSelectedId]);
    // A clip picked in the preview must clear zoom/caption selection in the lanes too.
    const selection = timelineSelection.get();
    if (selection?.type !== 'clip' || selection.id !== storeSelectedId) {
      timelineSelection.set({ type: 'clip', id: storeSelectedId });
    }
  }, [storeSelectedId]);

  useEffect(() => {
    const alive = new Set(project.tracks.flatMap((track) => track.clips.map((clip) => clip.id)));
    const current = selectedIdsRef.current;
    const next = current.filter((id) => alive.has(id));
    if (next.length === current.length) return;
    setSelectedIds(next);
    if (next.length === 0) {
      useProjectStore.getState().selectClip(null);
      timelineSelection.set(null);
    }
  }, [project]);

  const setSelection = useCallback((ids: string[], primary?: string | null) => {
    setSelectedIds(ids);
    setSelectedZoomId(null);
    setSelectedCaptionId(null);
    setSelectedKeyId(null);
    const nextPrimary = primary === undefined ? (ids.at(-1) ?? null) : primary;
    useProjectStore.getState().selectClip(nextPrimary);
    timelineSelection.set(nextPrimary ? { type: 'clip', id: nextPrimary } : null);
  }, []);

  const selectZoom = useCallback((zoomId: string | null) => {
    setSelectedZoomId(zoomId);
    setSelectedCaptionId(null);
    setSelectedKeyId(null);
    setSelectedIds([]);
    useProjectStore.getState().selectClip(null);
    timelineSelection.set(zoomId ? { type: 'zoom', id: zoomId } : null);
  }, []);

  const selectCaption = useCallback((captionId: string | null) => {
    setSelectedCaptionId(captionId);
    setSelectedZoomId(null);
    setSelectedKeyId(null);
    setSelectedIds([]);
    useProjectStore.getState().selectClip(null);
    timelineSelection.set(captionId ? { type: 'caption', id: captionId } : null);
  }, []);

  const selectKeystroke = useCallback((keyId: string | null) => {
    setSelectedKeyId(keyId);
    setSelectedCaptionId(null);
    setSelectedZoomId(null);
    setSelectedIds([]);
    useProjectStore.getState().selectClip(null);
    timelineSelection.set(keyId ? { type: 'keystroke', id: keyId } : null);
  }, []);

  useEffect(() => {
    if (selectedZoomId && !zooms.some((zoom) => zoom.id === selectedZoomId)) {
      setSelectedZoomId(null);
      if (timelineSelection.get()?.type === 'zoom') timelineSelection.set(null);
    }
    if (selectedCaptionId && !captions.some((caption) => caption.id === selectedCaptionId)) {
      setSelectedCaptionId(null);
      if (timelineSelection.get()?.type === 'caption') timelineSelection.set(null);
    }
    if (selectedKeyId && !keystrokes.some((block) => block.id === selectedKeyId)) {
      setSelectedKeyId(null);
      if (timelineSelection.get()?.type === 'keystroke') timelineSelection.set(null);
    }
  }, [zooms, captions, keystrokes, selectedZoomId, selectedCaptionId, selectedKeyId]);

  // Selections made outside the timeline (Escape, the inspector, the preview) land here so the
  // lane highlight follows. Clip selection itself stays owned by `projectStore.selectedClipId`.
  useEffect(() => {
    return timelineSelection.subscribe(() => {
      const next = timelineSelection.get();
      if (next?.type === 'zoom') {
        if (selectedZoomRef.current === next.id) return;
        setSelectedZoomId(next.id);
        setSelectedCaptionId(null);
        setSelectedKeyId(null);
        setSelectedIds([]);
        useProjectStore.getState().selectClip(null);
        return;
      }
      if (next?.type === 'caption') {
        if (selectedCaptionRef.current === next.id) return;
        setSelectedCaptionId(next.id);
        setSelectedZoomId(null);
        setSelectedKeyId(null);
        setSelectedIds([]);
        useProjectStore.getState().selectClip(null);
        return;
      }
      if (next?.type === 'keystroke') {
        if (selectedKeyRef.current === next.id) return;
        setSelectedKeyId(next.id);
        setSelectedZoomId(null);
        setSelectedCaptionId(null);
        setSelectedIds([]);
        useProjectStore.getState().selectClip(null);
        return;
      }
      if (next?.type === 'clip') {
        setSelectedZoomId(null);
        setSelectedCaptionId(null);
        setSelectedKeyId(null);
        return;
      }
      if (
        selectedZoomRef.current !== null ||
        selectedCaptionRef.current !== null ||
        selectedKeyRef.current !== null ||
        selectedIdsRef.current.length > 0
      ) {
        setSelectedZoomId(null);
        setSelectedCaptionId(null);
        setSelectedKeyId(null);
        setSelectedIds([]);
      }
    });
  }, []);

  const selectClip = useCallback(
    (clipId: string, additive: boolean) => {
      const current = selectedIdsRef.current;
      if (additive) {
        const has = current.includes(clipId);
        const ids = has ? current.filter((id) => id !== clipId) : [...current, clipId];
        setSelection(ids, has ? (ids.at(-1) ?? null) : clipId);
        return;
      }
      if (current.includes(clipId)) {
        setSelection(current, clipId);
        return;
      }
      setSelection([clipId], clipId);
    },
    [setSelection],
  );

  const selectOnly = useCallback(
    (clipId: string) => {
      setSelection([clipId], clipId);
    },
    [setSelection],
  );

  const clearSelection = useCallback(() => {
    setSelection([], null);
  }, [setSelection]);

  const apply = useCallback((next: Project) => {
    commitTimelineProject(next);
  }, []);

  const moveSelection = useCallback(
    (moves: ClipMove[]) => {
      apply(moveClips(useProjectStore.getState().project, moves));
    },
    [apply],
  );

  const trim = useCallback((clipId: string, edge: 'start' | 'end', time: number) => {
    useProjectStore.getState().trimClip(clipId, edge, time);
  }, []);

  const deleteClip = useCallback(
    (clipId: string) => {
      const current = useProjectStore.getState().project;
      const next = removeClips(current, [clipId]);
      if (next === current) return;
      apply(next);
      setSelection([], null);
    },
    [apply, setSelection],
  );

  const setFades = useCallback((clipId: string, patch: Partial<ClipFades>) => {
    useProjectStore.getState().setClipFades(clipId, patch);
  }, []);

  const splitClip = useCallback(
    (clipId: string, time: number) => {
      apply(splitClipsAtTime(useProjectStore.getState().project, [clipId], time));
    },
    [apply],
  );

  const updateTrackExtras = useCallback(
    (trackId: string, patch: TrackExtras) => {
      apply(setTrackExtras(useProjectStore.getState().project, trackId, patch));
    },
    [apply],
  );

  const moveTrack = useCallback(
    (trackId: string, delta: -1 | 1) => {
      apply(moveTrackOp(useProjectStore.getState().project, trackId, delta));
    },
    [apply],
  );

  const removeTrack = useCallback(
    (trackId: string) => {
      apply(removeTrackOp(useProjectStore.getState().project, trackId));
    },
    [apply],
  );

  const toggleCrossfade = useCallback(
    (trackId: string, leftClipId: string, rightClipId: string) => {
      const store = useProjectStore.getState();
      const track = store.project.tracks.find((candidate) => candidate.id === trackId);
      const rightClip = track?.clips.find((candidate) => candidate.id === rightClipId);
      if (!rightClip) return;
      if ((rightClip.crossfade ?? 0) > 0) {
        store.removeCrossfade(rightClip.id);
        return;
      }
      store.addCrossfade(trackId, leftClipId, rightClipId, 0.4);
    },
    [],
  );

  const addZoomAt = useCallback(
    (time: number) => {
      const current = useProjectStore.getState().project;
      const id = crypto.randomUUID();
      const remaining = projectDuration(current) - time;
      const zoom = createZoomSegment(id, time, remaining >= 0.5 ? Math.min(2.5, remaining) : 2.5);
      apply(addZoom(current, zoom));
      setSelectedZoomId(id);
      setSelectedCaptionId(null);
      setSelectedIds([]);
      useProjectStore.getState().selectClip(null);
      timelineSelection.set({ type: 'zoom', id });
    },
    [apply],
  );

  const addCaptionAt = useCallback(
    (time: number) => {
      const current = useProjectStore.getState().project;
      const id = crypto.randomUUID();
      apply(addCaption(current, createCaption(id, time)));
      setSelectedCaptionId(id);
      setSelectedZoomId(null);
      setSelectedIds([]);
      useProjectStore.getState().selectClip(null);
      timelineSelection.set({ type: 'caption', id });
    },
    [apply],
  );

  const moveZoomSegment = useCallback(
    (id: string, start: number) => {
      apply(moveZoom(useProjectStore.getState().project, id, start));
    },
    [apply],
  );

  const trimZoomSegment = useCallback(
    (id: string, edge: 'start' | 'end', time: number) => {
      apply(trimZoom(useProjectStore.getState().project, id, edge, time));
    },
    [apply],
  );

  const moveCaptionSegment = useCallback(
    (id: string, start: number) => {
      apply(moveCaption(useProjectStore.getState().project, id, start));
    },
    [apply],
  );

  const trimCaptionSegment = useCallback(
    (id: string, edge: 'start' | 'end', time: number) => {
      apply(trimCaption(useProjectStore.getState().project, id, edge, time));
    },
    [apply],
  );

  const updateCaption = useCallback(
    (id: string, text: string) => {
      apply(updateCaptionText(useProjectStore.getState().project, id, text));
    },
    [apply],
  );

  const splitCaptionAt = useCallback(
    (id: string, time: number) => {
      apply(splitCaption(useProjectStore.getState().project, id, time));
    },
    [apply],
  );

  const mergeCaptionWith = useCallback(
    (id: string) => {
      apply(mergeCaption(useProjectStore.getState().project, id));
    },
    [apply],
  );

  const addKeystrokeAt = useCallback(
    (time: number) => {
      const current = useProjectStore.getState().project;
      const id = crypto.randomUUID();
      apply(addKeystrokeBlock(current, createKeystrokeBlock(id, time)));
      setSelectedKeyId(id);
      setSelectedCaptionId(null);
      setSelectedZoomId(null);
      setSelectedIds([]);
      useProjectStore.getState().selectClip(null);
      timelineSelection.set({ type: 'keystroke', id });
    },
    [apply],
  );

  const moveKeystroke = useCallback(
    (id: string, start: number) => {
      apply(moveKeystrokeBlock(useProjectStore.getState().project, id, start));
    },
    [apply],
  );

  const trimKeystroke = useCallback(
    (id: string, edge: 'start' | 'end', time: number) => {
      apply(trimKeystrokeBlock(useProjectStore.getState().project, id, edge, time));
    },
    [apply],
  );

  const updateKeystrokeText = useCallback(
    (id: string, text: string) => {
      apply(updateKeystrokeBlockText(useProjectStore.getState().project, id, text));
    },
    [apply],
  );

  const clearKeystrokes = useCallback(() => {
    const current = useProjectStore.getState().project;
    if ((current.keystrokes ?? []).length === 0) return;
    apply({ ...current, keystrokes: [], updatedAt: new Date().toISOString() });
    selectKeystroke(null);
  }, [apply, selectKeystroke]);

  const deleteActive = useCallback(() => {
    const zoomId = selectedZoomRef.current;
    if (zoomId) {
      apply(removeZoom(useProjectStore.getState().project, zoomId));
      selectZoom(null);
      return;
    }
    const keyId = selectedKeyRef.current;
    if (keyId) {
      apply(removeKeystrokeBlock(useProjectStore.getState().project, keyId));
      selectKeystroke(null);
      return;
    }
    const captionId = selectedCaptionRef.current;
    if (captionId) {
      apply(removeCaption(useProjectStore.getState().project, captionId));
      selectCaption(null);
      return;
    }
    const ids = selectedIdsRef.current;
    if (ids.length === 0) return;
    const current = useProjectStore.getState().project;
    const next = removeClips(current, ids);
    if (next === current) return;
    apply(next);
    setSelection([], null);
  }, [apply, selectZoom, selectCaption, selectKeystroke, setSelection]);

  const resolveDropTrack = useCallback(
    (sourceTrackId: string, clientY: number): DropTrack | null => {
      const current = projectRef.current;
      const source = current.tracks.find((track) => track.id === sourceTrackId);
      const sourceLane = lanesRef.current.get(sourceTrackId);
      if (!source || !sourceLane) return null;
      const sourceRect = sourceLane.getBoundingClientRect();
      for (const track of current.tracks) {
        if (track.kind !== source.kind) continue;
        const lane = lanesRef.current.get(track.id);
        if (!lane) continue;
        const rect = lane.getBoundingClientRect();
        if (clientY >= rect.top && clientY <= rect.bottom) {
          return { trackId: track.id, kind: track.kind, deltaY: rect.top - sourceRect.top };
        }
      }
      return null;
    },
    [],
  );

  const setDropTarget = useCallback((trackId: string | null) => {
    for (const [id, element] of lanesRef.current) {
      element.dataset.dropTarget = id === trackId ? 'true' : 'false';
    }
  }, []);

  const trackAtClientY = useCallback((clientY: number): Track | null => {
    for (const track of projectRef.current.tracks) {
      const lane = lanesRef.current.get(track.id);
      if (!lane) continue;
      const rect = lane.getBoundingClientRect();
      if (clientY >= rect.top && clientY <= rect.bottom) return track;
    }
    return null;
  }, []);

  const isMediaDrag = (event: DragEvent<HTMLElement>): boolean =>
    event.dataTransfer.types.includes(MEDIA_ASSET_DRAG_TYPE);

  const handleMediaDragOver = (event: DragEvent<HTMLElement>) => {
    if (!onMediaDrop || !isMediaDrag(event)) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = 'copy';
    setDropTarget(trackAtClientY(event.clientY)?.id ?? null);
  };

  const handleMediaDragLeave = (event: DragEvent<HTMLElement>) => {
    if (!onMediaDrop) return;
    const next = event.relatedTarget as Node | null;
    if (!next || !event.currentTarget.contains(next)) setDropTarget(null);
  };

  const handleMediaDrop = (event: DragEvent<HTMLElement>) => {
    if (!onMediaDrop || !isMediaDrag(event)) return;
    event.preventDefault();
    event.stopPropagation();
    const assetId = event.dataTransfer.getData(MEDIA_ASSET_DRAG_TYPE);
    const track = trackAtClientY(event.clientY);
    const lane = track ? lanesRef.current.get(track.id) : null;
    setDropTarget(null);
    if (!assetId) return;
    const at = lane
      ? xToTime(event.clientX - lane.getBoundingClientRect().left, ppsRef.current)
      : transport.time;
    onMediaDrop(assetId, track?.id ?? null, at);
  };

  const showGuides = useCallback((times: number[]) => {
    const container = guidesRef.current;
    if (!container) return;
    const nodes = container.children;
    for (let index = 0; index < nodes.length; index += 1) {
      const node = nodes[index];
      if (!(node instanceof HTMLElement)) continue;
      const time = times[index];
      if (time === undefined) {
        node.style.opacity = '0';
        continue;
      }
      node.style.opacity = '1';
      node.style.transform = `translate3d(${LABEL_WIDTH + time * ppsRef.current}px, 0, 0)`;
    }
  }, []);

  const seekFromPointer = useCallback((clientX: number, element: HTMLElement) => {
    const rect = element.getBoundingClientRect();
    transport.seek(xToTime(clientX - rect.left, ppsRef.current));
  }, []);

  const interactions = useMemo<TimelineInteractions>(
    () => ({
      selectClip,
      selectOnly,
      clearSelection,
      moveClips: moveSelection,
      deleteClip,
      trimClip: trim,
      setFades,
      splitClip,
      resolveDropTrack,
      setDropTarget,
      showGuides,
      seekFromPointer,
      setTrackExtras: updateTrackExtras,
      toggleCrossfade,
      isSnappingEnabled: () => snapRef.current,
    }),
    [
      selectClip,
      selectOnly,
      clearSelection,
      moveSelection,
      deleteClip,
      trim,
      setFades,
      splitClip,
      resolveDropTrack,
      setDropTarget,
      showGuides,
      seekFromPointer,
      updateTrackExtras,
      toggleCrossfade,
    ],
  );

  const deleteSelection = useCallback(
    (ripple: boolean) => {
      const ids = selectedIdsRef.current;
      if (ids.length === 0) return;
      const current = useProjectStore.getState().project;
      const next = ripple ? rippleDelete(current, ids) : removeClips(current, ids);
      if (next === current) return;
      commitTimelineProject(next);
      setSelection([], null);
    },
    [setSelection],
  );

  const splitAtPlayhead = useCallback(() => {
    const current = useProjectStore.getState().project;
    const selected = selectedIdsRef.current;
    const ids =
      selected.length > 0
        ? selected
        : current.tracks.flatMap((track) => track.clips.map((clip) => clip.id));
    const time = transport.time;
    const splittable = splittableClipsAtTime(current, ids, time);
    if (splittable.length === 0) return;
    apply(splitClipsAtTime(current, splittable, time));
  }, [apply]);

  const splitActive = useCallback(() => {
    const captionId = selectedCaptionRef.current;
    if (captionId) {
      splitCaptionAt(captionId, transport.time);
      return;
    }
    if (selectedZoomRef.current) return;
    splitAtPlayhead();
  }, [splitAtPlayhead, splitCaptionAt]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (target?.closest('input, textarea, select, [contenteditable="true"], dialog[open]')) {
        return;
      }
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      const key = event.key.toLowerCase();
      if (event.key === 'Escape') {
        if (
          selectedIdsRef.current.length === 0 &&
          selectedZoomRef.current === null &&
          selectedCaptionRef.current === null &&
          selectedKeyRef.current === null
        ) {
          return;
        }
        event.preventDefault();
        event.stopPropagation();
        clearSelection();
        return;
      }
      if (key === 's') {
        event.preventDefault();
        event.stopPropagation();
        splitActive();
        return;
      }
      if (key === 'm' && selectedCaptionRef.current) {
        event.preventDefault();
        event.stopPropagation();
        mergeCaptionWith(selectedCaptionRef.current);
        return;
      }
      if (key === 'c') {
        event.preventDefault();
        event.stopPropagation();
        setBladeMode((value) => !value);
        return;
      }
      if (key === 'v') {
        event.preventDefault();
        event.stopPropagation();
        setBladeMode(false);
        return;
      }
      if (
        (event.key === 'Backspace' || event.key === 'Delete') &&
        (selectedIdsRef.current.length > 0 ||
          selectedZoomRef.current !== null ||
          selectedCaptionRef.current !== null ||
          selectedKeyRef.current !== null)
      ) {
        event.preventDefault();
        event.stopPropagation();
        if (event.shiftKey && selectedIdsRef.current.length > 0) deleteSelection(true);
        else deleteActive();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [splitActive, deleteActive, deleteSelection, mergeCaptionWith, clearSelection]);

  useEffect(() => {
    const element = scrollerRef.current;
    if (!element) return;
    const onWheel = (event: WheelEvent) => {
      if (event.ctrlKey || event.metaKey) {
        event.preventDefault();
        const rect = element.getBoundingClientRect();
        const cursorOffset = event.clientX - rect.left;
        setPixelsPerSecond((previous) => {
          const next = clampPixelsPerSecond(previous * Math.exp(-event.deltaY * 0.0015));
          if (next === previous) return previous;
          const anchor = timeAtCursor(element.scrollLeft, cursorOffset, previous);
          requestAnimationFrame(() => {
            element.scrollLeft = anchoredScrollLeft(anchor, next, cursorOffset);
          });
          return next;
        });
        return;
      }
      if (event.shiftKey && Math.abs(event.deltaY) > Math.abs(event.deltaX)) {
        event.preventDefault();
        element.scrollLeft += event.deltaY;
      }
    };
    element.addEventListener('wheel', onWheel, { passive: false });
    return () => element.removeEventListener('wheel', onWheel);
  }, []);

  const zoomBy = useCallback((factor: number) => {
    const element = scrollerRef.current;
    setPixelsPerSecond((previous) => {
      const next = clampPixelsPerSecond(previous * factor);
      if (!element || next === previous) return next;
      const cursorOffset = element.clientWidth / 2;
      const anchor = timeAtCursor(element.scrollLeft, cursorOffset, previous);
      requestAnimationFrame(() => {
        element.scrollLeft = anchoredScrollLeft(anchor, next, cursorOffset);
      });
      return next;
    });
  }, []);

  const fitTimeline = useCallback(() => {
    const element = scrollerRef.current;
    if (!element) return;
    const available = Math.max(80, element.clientWidth - LABEL_WIDTH - 32);
    setPixelsPerSecond(clampPixelsPerSecond(available / Math.max(duration, 1)));
    element.scrollLeft = 0;
  }, [duration]);

  const registerLane = useCallback((trackId: string, element: HTMLDivElement | null) => {
    if (element) lanesRef.current.set(trackId, element);
    else lanesRef.current.delete(trackId);
  }, []);

  const visibleRange = visibleTimeRange(viewport.scrollLeft, viewport.width, pixelsPerSecond);
  const viewTop = viewport.scrollTop - RULER_HEIGHT;
  const viewBottom = viewTop + viewport.height;
  const visibleRows =
    viewport.height === 0
      ? layout.rows
      : layout.rows.filter((row) => isRowVisible(row.top, row.height, viewTop, viewBottom, 240));

  return (
    <section
      className="flex h-full min-h-0 flex-col border-t border-line bg-surface"
      data-testid="timeline"
      aria-label="Timeline"
      onDragOver={handleMediaDragOver}
      onDragLeave={handleMediaDragLeave}
      onDrop={handleMediaDrop}
    >
      <TimelineToolbar
        pixelsPerSecond={pixelsPerSecond}
        onZoom={setPixelsPerSecond}
        onZoomIn={() => zoomBy(1.3)}
        onZoomOut={() => zoomBy(1 / 1.3)}
        onFit={fitTimeline}
        bladeMode={bladeMode}
        onToggleBlade={() => setBladeMode((value) => !value)}
        snapEnabled={snapEnabled}
        onToggleSnap={() => setSnapEnabled((value) => !value)}
        selectedCount={
          selectedIds.length +
          (selectedZoomId ? 1 : 0) +
          (selectedCaptionId ? 1 : 0) +
          (selectedKeyId ? 1 : 0)
        }
        clipCount={selectedIds.length}
        onSplit={splitActive}
        onDelete={deleteActive}
        onRippleDelete={() => deleteSelection(true)}
        onCollapse={onCollapse}
      />

      <div ref={scrollerRef} className="relative min-h-0 flex-1 overflow-auto">
        <div
          data-timeline-content
          className="relative"
          style={{ width: LABEL_WIDTH + contentWidth }}
        >
          <div
            className="sticky top-0 z-30 flex border-b border-line bg-panel"
            style={{ height: RULER_HEIGHT }}
          >
            <div
              className="sticky left-0 z-40 flex shrink-0 items-center gap-2 border-r border-line bg-panel px-2"
              style={{ width: LABEL_WIDTH }}
            >
              <span className="font-mono text-[10px] font-semibold uppercase tracking-[0.08em] text-faint">
                Timeline
              </span>
            </div>
            <TimelineRuler
              duration={duration}
              pixelsPerSecond={pixelsPerSecond}
              visibleRange={visibleRange}
              onSeek={seekFromPointer}
            />
          </div>

          <div className="relative" style={{ height: keyLane.totalHeight }}>
            <ZoomLane
              top={layout.effectsTop}
              height={layout.effectsHeight}
              pixelsPerSecond={pixelsPerSecond}
              zooms={zooms}
              selectedId={selectedZoomId}
              visibleRange={visibleRange}
              collapsed={layout.effectsCollapsed}
              onSelect={selectZoom}
              onAdd={addZoomAt}
              onMove={moveZoomSegment}
              onTrim={trimZoomSegment}
            />

            <div
              className="absolute left-0 right-0 z-10 flex items-center"
              style={{ top: layout.videoStripTop, height: layout.videoTop - layout.videoStripTop }}
            >
              <div
                className="sticky left-0 z-20 flex h-full shrink-0 items-center gap-2 border-r border-line bg-surface px-2"
                style={{ width: LABEL_WIDTH }}
              >
                <span className="font-mono text-[10px] font-semibold uppercase tracking-[0.08em] text-faint">
                  Video
                </span>
                <LaneAddButton title="Add a video track above" onClick={() => addTrack('video')} />
              </div>
              <div className="h-px flex-1 bg-line" />
            </div>

            {visibleRows.map((row) => {
              const track = trackById.get(row.trackId);
              if (!track) return null;
              return (
                <TrackRow
                  key={track.id}
                  track={track}
                  top={row.top}
                  height={row.height}
                  pixelsPerSecond={pixelsPerSecond}
                  selectedIds={selectedIds}
                  anySolo={anySolo}
                  bladeMode={bladeMode}
                  media={mediaSource}
                  visibleRange={visibleRange}
                  canMoveUp={trackPositions.get(track.id)?.canMoveUp ?? false}
                  canMoveDown={trackPositions.get(track.id)?.canMoveDown ?? false}
                  onMoveTrack={(delta) => moveTrack(track.id, delta)}
                  onRemoveTrack={() => removeTrack(track.id)}
                  interactions={interactions}
                  registerLane={registerLane}
                />
              );
            })}

            <div
              className="absolute left-0 right-0 z-10 flex items-center"
              style={{ top: layout.dividerTop, height: layout.audioTop - layout.dividerTop }}
            >
              <div
                className="sticky left-0 z-20 flex h-full shrink-0 items-center gap-1.5 border-y border-line bg-surface px-2"
                style={{ width: LABEL_WIDTH }}
              >
                <AudioLines className="size-3.5 text-muted" />
                <span className="font-mono text-[10px] font-semibold uppercase tracking-[0.08em] text-faint">
                  Audio
                </span>
              </div>
              <div className="flex h-full flex-1 items-center">
                <div className="h-px w-full bg-line" />
              </div>
            </div>

            <div
              className="absolute left-0 right-0 z-10 flex items-center"
              style={{ top: layout.bottomTop, height: layout.captionsTop - layout.bottomTop }}
            >
              <div
                className="sticky left-0 z-20 flex h-full shrink-0 items-center border-r border-line bg-surface px-2"
                style={{ width: LABEL_WIDTH }}
              >
                <LaneAddButton title="Add an audio track below" onClick={() => addTrack('audio')} />
              </div>
              <div className="h-px flex-1 bg-line" />
            </div>

            <CaptionLane
              top={layout.captionsTop}
              height={layout.captionsHeight}
              pixelsPerSecond={pixelsPerSecond}
              captions={captions}
              selectedId={selectedCaptionId}
              visibleRange={visibleRange}
              collapsed={layout.captionsCollapsed}
              onSelect={selectCaption}
              onAdd={addCaptionAt}
              onMove={moveCaptionSegment}
              onTrim={trimCaptionSegment}
              onUpdateText={updateCaption}
              onSplit={splitCaptionAt}
              onMerge={mergeCaptionWith}
              onGenerate={onGenerateCaptions}
            />

            {keyLane.height > 0 ? (
              <KeystrokeLane
                top={keyLane.top}
                height={keyLane.height}
                pixelsPerSecond={pixelsPerSecond}
                blocks={keystrokes}
                selectedId={selectedKeyId}
                visibleRange={visibleRange}
                onSelect={selectKeystroke}
                onAdd={addKeystrokeAt}
                onMove={moveKeystroke}
                onTrim={trimKeystroke}
                onUpdateText={updateKeystrokeText}
                onClear={clearKeystrokes}
              />
            ) : null}

            <div ref={guidesRef} className="pointer-events-none absolute inset-0 z-40">
              {[0, 1, 2].map((index) => (
                <div
                  key={index}
                  data-guide
                  className="absolute inset-y-0 left-0 w-px bg-accent/80 transition-opacity duration-75"
                  style={{ opacity: 0, willChange: 'transform' }}
                />
              ))}
            </div>

            <Playhead
              pixelsPerSecond={pixelsPerSecond}
              labelWidth={LABEL_WIDTH}
              height={keyLane.totalHeight}
            />
          </div>
        </div>
      </div>
    </section>
  );
}

/** Re-exported so callers can type a media provider without deep imports. */
export type { TimelineMediaSource };
