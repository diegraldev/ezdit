import { create } from 'zustand';
import {
  addTrack,
  moveClip,
  removeClip,
  splitClip,
  trimClip,
  updateClip,
  updateTrack,
} from './ops';
import { type Clip, createDemoProject, type Project, type Track, type TrackKind } from './schema';

const HISTORY_LIMIT = 100;

export interface ProjectStore {
  project: Project;
  past: Project[];
  future: Project[];
  selectedClipId: string | null;
  selectClip: (clipId: string | null) => void;
  addTrack: (kind: TrackKind) => void;
  moveClip: (clipId: string, trackId: string, start: number) => void;
  splitClip: (clipId: string, time: number) => void;
  removeClip: (clipId: string) => void;
  trimClip: (clipId: string, edge: 'start' | 'end', time: number) => void;
  updateClip: (clipId: string, patch: Partial<Clip>) => void;
  updateTrack: (trackId: string, patch: Partial<Pick<Track, 'name' | 'muted' | 'locked'>>) => void;
  updateBackground: (patch: Partial<Project['background']>) => void;
  undo: () => void;
  redo: () => void;
  reset: () => void;
}

export const useProjectStore = create<ProjectStore>((set, get) => {
  const commit = (recipe: (project: Project) => Project) => {
    const state = get();
    const next = recipe(state.project);
    if (next === state.project) return;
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
    selectedClipId: 'clip-screen',

    selectClip: (clipId) => set({ selectedClipId: clipId }),

    addTrack: (kind) => commit((project) => addTrack(project, kind)),

    moveClip: (clipId, trackId, start) =>
      commit((project) => moveClip(project, clipId, trackId, start)),

    splitClip: (clipId, time) => commit((project) => splitClip(project, clipId, time)),

    removeClip: (clipId) => {
      commit((project) => removeClip(project, clipId));
      if (get().selectedClipId === clipId) set({ selectedClipId: null });
    },

    trimClip: (clipId, edge, time) => commit((project) => trimClip(project, clipId, edge, time)),

    updateClip: (clipId, patch) => commit((project) => updateClip(project, clipId, patch)),

    updateTrack: (trackId, patch) => commit((project) => updateTrack(project, trackId, patch)),

    updateBackground: (patch) =>
      commit((project) => ({
        ...project,
        background: { ...project.background, ...patch },
        updatedAt: new Date().toISOString(),
      })),

    undo: () => {
      const state = get();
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
      const next = state.future[0];
      if (!next) return;
      set({
        project: next,
        past: [...state.past, state.project].slice(-HISTORY_LIMIT),
        future: state.future.slice(1),
      });
    },

    reset: () => set({ project: createDemoProject(), past: [], future: [] }),
  };
});
