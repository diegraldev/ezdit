import { create } from 'zustand';
import { storageErrorMessage } from '@/storage/errors';
import { saveProject } from '@/storage/projects';
import { createAutosave, type SaveStatus } from './autosave';
import {
  addClip,
  addCrossfade,
  addTrack,
  type ClipFades,
  duplicateClip,
  moveClip,
  removeClip,
  removeCrossfade,
  rippleDelete,
  setClipFades,
  setClipTransform,
  setClipVolume,
  setProjectBlurs,
  setProjectCaptions,
  setProjectKeystrokes,
  setProjectZooms,
  splitClip,
  trimClip,
  updateCaption,
  updateClip,
  updateKeystrokeStyle,
  updateTrack,
} from './ops';
import {
  type BlurBlock,
  type Caption,
  type Clip,
  createDemoProject,
  type KeystrokeChip,
  type KeystrokeOverlayStyle,
  type Project,
  type Track,
  type TrackKind,
  type Transform,
  type ZoomSegment,
} from './schema';

const HISTORY_LIMIT = 100;

interface Transaction {
  /** Project at the moment the gesture started; becomes the single undo entry. */
  base: Project;
  depth: number;
}

export interface ProjectStore {
  project: Project;
  past: Project[];
  future: Project[];
  selectedClipId: string | null;
  transaction: Transaction | null;
  saveStatus: SaveStatus;
  saveError: string | null;

  selectClip: (clipId: string | null) => void;

  addTrack: (kind: TrackKind, position?: number) => void;
  addClip: (trackId: string, clip: Clip) => void;
  moveClip: (clipId: string, trackId: string, start: number) => void;
  splitClip: (clipId: string, time: number) => void;
  removeClip: (clipId: string) => void;
  rippleDelete: (clipId: string) => void;
  duplicateClip: (clipId: string) => void;
  trimClip: (clipId: string, edge: 'start' | 'end', time: number) => void;
  updateClip: (clipId: string, patch: Partial<Clip>) => void;
  setClipVolume: (clipId: string, volume: number) => void;
  setClipFades: (clipId: string, fades: Partial<ClipFades>) => void;
  setClipTransform: (clipId: string, patch: Partial<Transform>) => void;
  addCrossfade: (
    trackId: string,
    leftClipId: string,
    rightClipId: string,
    duration: number,
  ) => void;
  removeCrossfade: (clipId: string) => void;
  updateTrack: (trackId: string, patch: Partial<Pick<Track, 'name' | 'muted' | 'locked'>>) => void;
  updateBackground: (patch: Partial<Project['background']>) => void;
  renameProject: (name: string) => void;
  setProjectZooms: (zooms: ZoomSegment[]) => void;
  setProjectBlurs: (blurs: BlurBlock[]) => void;
  setProjectCaptions: (captions: Caption[]) => void;
  updateCaption: (captionId: string, patch: Partial<Caption>) => void;
  setProjectKeystrokes: (keystrokes: KeystrokeChip[]) => void;
  updateKeystrokeStyle: (patch: Partial<KeystrokeOverlayStyle>) => void;

  /** Replace the document (open/create) and drop history. */
  loadProject: (project: Project) => void;

  /**
   * Group continuous edits (drag, slider) into one history entry. Call `beginTransaction`
   * once when the gesture starts and `commitTransaction` when it ends. `cancelTransaction`
   * restores the project snapshot and leaves history untouched.
   */
  beginTransaction: () => void;
  commitTransaction: () => void;
  cancelTransaction: () => void;

  undo: () => void;
  redo: () => void;
  reset: () => void;
}

export const useProjectStore = create<ProjectStore>((set, get) => {
  const commit = (recipe: (project: Project) => Project) => {
    const state = get();
    const next = recipe(state.project);
    if (next === state.project) return;
    if (state.transaction) {
      // Inside a gesture: update the document, push history once on commit.
      set({ project: next });
      return;
    }
    set({
      project: next,
      past: [...state.past, state.project].slice(-HISTORY_LIMIT),
      future: [],
    });
  };

  return {
    project: createDemoProject(),
    past: [],
    future: [],
    selectedClipId: null,
    transaction: null,
    saveStatus: 'idle',
    saveError: null,

    selectClip: (clipId) => set({ selectedClipId: clipId }),

    addTrack: (kind, position) => commit((project) => addTrack(project, kind, position)),

    addClip: (trackId, clip) => commit((project) => addClip(project, trackId, clip)),

    moveClip: (clipId, trackId, start) =>
      commit((project) => moveClip(project, clipId, trackId, start)),

    splitClip: (clipId, time) => commit((project) => splitClip(project, clipId, time)),

    removeClip: (clipId) => {
      commit((project) => removeClip(project, clipId));
      if (get().selectedClipId === clipId) set({ selectedClipId: null });
    },

    rippleDelete: (clipId) => {
      commit((project) => rippleDelete(project, clipId));
      if (get().selectedClipId === clipId) set({ selectedClipId: null });
    },

    duplicateClip: (clipId) => commit((project) => duplicateClip(project, clipId)),

    trimClip: (clipId, edge, time) => commit((project) => trimClip(project, clipId, edge, time)),

    updateClip: (clipId, patch) => commit((project) => updateClip(project, clipId, patch)),

    setClipVolume: (clipId, volume) => commit((project) => setClipVolume(project, clipId, volume)),

    setClipFades: (clipId, fades) => commit((project) => setClipFades(project, clipId, fades)),

    setClipTransform: (clipId, patch) =>
      commit((project) => setClipTransform(project, clipId, patch)),

    addCrossfade: (trackId, leftClipId, rightClipId, duration) =>
      commit((project) => addCrossfade(project, trackId, leftClipId, rightClipId, duration)),

    removeCrossfade: (clipId) => commit((project) => removeCrossfade(project, clipId)),

    updateTrack: (trackId, patch) => commit((project) => updateTrack(project, trackId, patch)),

    updateBackground: (patch) =>
      commit((project) => ({
        ...project,
        background: { ...project.background, ...patch },
        updatedAt: new Date().toISOString(),
      })),

    setProjectZooms: (zooms) => commit((project) => setProjectZooms(project, zooms)),

    setProjectBlurs: (blurs) => commit((project) => setProjectBlurs(project, blurs)),

    setProjectCaptions: (captions) => commit((project) => setProjectCaptions(project, captions)),

    updateCaption: (captionId, patch) =>
      commit((project) => updateCaption(project, captionId, patch)),

    setProjectKeystrokes: (keystrokes) =>
      commit((project) => setProjectKeystrokes(project, keystrokes)),

    updateKeystrokeStyle: (patch) => commit((project) => updateKeystrokeStyle(project, patch)),

    renameProject: (name) => {
      const trimmed = name.trim();
      if (!trimmed) return;
      commit((project) => ({ ...project, name: trimmed, updatedAt: new Date().toISOString() }));
    },

    loadProject: (project) =>
      set({
        project,
        past: [],
        future: [],
        selectedClipId: null,
        transaction: null,
        saveStatus: 'idle',
        saveError: null,
      }),

    beginTransaction: () => {
      const state = get();
      if (state.transaction) {
        set({ transaction: { ...state.transaction, depth: state.transaction.depth + 1 } });
        return;
      }
      set({ transaction: { base: state.project, depth: 1 } });
    },

    commitTransaction: () => {
      const state = get();
      const transaction = state.transaction;
      if (!transaction) return;
      if (transaction.depth > 1) {
        set({ transaction: { ...transaction, depth: transaction.depth - 1 } });
        return;
      }
      const changed = state.project !== transaction.base;
      set({
        transaction: null,
        ...(changed
          ? {
              past: [...state.past, transaction.base].slice(-HISTORY_LIMIT),
              future: [],
            }
          : {}),
      });
    },

    cancelTransaction: () => {
      const transaction = get().transaction;
      if (!transaction) return;
      set({ project: transaction.base, transaction: null });
    },

    undo: () => {
      const state = get();
      if (state.transaction) {
        // An undo during a gesture cancels the gesture instead of unwinding further.
        set({ project: state.transaction.base, transaction: null });
        return;
      }
      const previous = state.past.at(-1);
      if (!previous) return;
      set({
        project: previous,
        past: state.past.slice(0, -1),
        future: [state.project, ...state.future].slice(0, HISTORY_LIMIT),
      });
    },

    redo: () => {
      const state = get();
      if (state.transaction) return;
      const next = state.future[0];
      if (!next) return;
      set({
        project: next,
        past: [...state.past, state.project].slice(-HISTORY_LIMIT),
        future: state.future.slice(1),
      });
    },

    reset: () =>
      set({
        project: createDemoProject(),
        past: [],
        future: [],
        selectedClipId: null,
        transaction: null,
        saveStatus: 'idle',
        saveError: null,
      }),
  };
});

const canAutosave = typeof indexedDB !== 'undefined' && typeof IDBKeyRange !== 'undefined';

const autosave = canAutosave
  ? createAutosave({
      save: async (project) => {
        await saveProject(project);
      },
      describeError: storageErrorMessage,
      onStatus: (status, error) => {
        useProjectStore.setState({ saveStatus: status, saveError: error ?? null });
      },
    })
  : null;

if (autosave) {
  useProjectStore.subscribe((state, previous) => {
    if (state.project !== previous.project) autosave.schedule(state.project);
  });
}

/** Force-write the latest edit (journal flush, export, before unload). */
export async function flushProjectAutosave(): Promise<void> {
  await autosave?.flush();
}
