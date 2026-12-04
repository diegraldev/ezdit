import { beforeEach, describe, expect, it } from 'vitest';
import { useProjectStore } from './projectStore';
import { createDemoProject, findClip } from './schema';

function volumeOf(clipId = 'clip-mic'): number | undefined {
  return findClip(useProjectStore.getState().project, clipId)?.volume;
}

describe('project store history', () => {
  beforeEach(() => {
    useProjectStore.getState().reset();
  });

  it('records one history entry per edit', () => {
    const store = useProjectStore.getState();
    store.setClipVolume('clip-mic', 0.5);
    store.setClipVolume('clip-mic', 0.25);
    expect(useProjectStore.getState().past).toHaveLength(2);
  });

  it('does not record no-op edits', () => {
    const before = useProjectStore.getState().project;
    useProjectStore.getState().setClipVolume('clip-mic', 1);
    expect(useProjectStore.getState().project).toBe(before);
    expect(useProjectStore.getState().past).toHaveLength(0);
  });

  it('undoes and redoes edits', () => {
    const store = useProjectStore.getState();
    store.setClipVolume('clip-mic', 0.5);
    expect(volumeOf()).toBe(0.5);

    useProjectStore.getState().undo();
    expect(volumeOf()).toBe(1);
    expect(useProjectStore.getState().future).toHaveLength(1);

    useProjectStore.getState().redo();
    expect(volumeOf()).toBe(0.5);
  });

  it('clears redo when a new edit lands', () => {
    useProjectStore.getState().setClipVolume('clip-mic', 0.5);
    useProjectStore.getState().undo();
    expect(useProjectStore.getState().future).toHaveLength(1);
    useProjectStore.getState().setClipVolume('clip-mic', 0.2);
    expect(useProjectStore.getState().future).toHaveLength(0);
  });

  it('records a split as a single undo entry', () => {
    const screenClips = () =>
      useProjectStore.getState().project.tracks.find((track) => track.id === 'track-screen')
        ?.clips ?? [];

    useProjectStore.getState().splitClip('clip-screen', 10);
    expect(screenClips()).toHaveLength(2);
    expect(useProjectStore.getState().past).toHaveLength(1);

    useProjectStore.getState().undo();
    expect(screenClips()).toHaveLength(1);
    expect(screenClips()[0]?.start).toBe(0);
    expect(screenClips()[0]?.duration).toBe(27);
  });
});

describe('addClip', () => {
  beforeEach(() => {
    useProjectStore.getState().reset();
  });

  it('adds one undo entry and restores the original on undo', () => {
    const project = useProjectStore.getState().project;
    const base = project.tracks.find((track) => track.id === 'track-screen')?.clips[0];
    if (!base) throw new Error('demo fixture missing');
    const clip = { ...base, id: 'inserted-clip', start: 30 };

    useProjectStore.getState().addClip('track-screen', clip);
    expect(useProjectStore.getState().past).toHaveLength(1);
    expect(findClip(useProjectStore.getState().project, 'inserted-clip')).toBeDefined();

    useProjectStore.getState().undo();
    expect(findClip(useProjectStore.getState().project, 'inserted-clip')).toBeUndefined();
    expect(useProjectStore.getState().past).toHaveLength(0);
  });

  it('does not record a rejected insertion', () => {
    const project = useProjectStore.getState().project;
    const base = project.tracks.find((track) => track.id === 'track-screen')?.clips[0];
    if (!base) throw new Error('demo fixture missing');
    useProjectStore.getState().addClip('track-mic', { ...base, id: 'wrong-track' });
    expect(useProjectStore.getState().project).toBe(project);
    expect(useProjectStore.getState().past).toHaveLength(0);
  });
});

describe('transactions', () => {
  beforeEach(() => {
    useProjectStore.getState().reset();
  });

  it('coalesces a continuous drag into one undo entry', () => {
    const store = useProjectStore.getState();
    store.beginTransaction();
    store.setClipVolume('clip-mic', 0.8);
    store.setClipVolume('clip-mic', 0.6);
    store.setClipTransform('clip-webcam', { opacity: 0.5 });

    expect(useProjectStore.getState().past).toHaveLength(0);
    expect(volumeOf()).toBe(0.6);

    store.commitTransaction();
    expect(useProjectStore.getState().past).toHaveLength(1);

    useProjectStore.getState().undo();
    expect(volumeOf()).toBe(1);
    expect(findClip(useProjectStore.getState().project, 'clip-webcam')?.transform.opacity).toBe(1);
  });

  it('only pushes history when the outermost transaction commits', () => {
    const store = useProjectStore.getState();
    store.beginTransaction();
    store.beginTransaction();
    store.setClipVolume('clip-mic', 0.3);

    store.commitTransaction();
    expect(useProjectStore.getState().past).toHaveLength(0);
    expect(useProjectStore.getState().transaction).not.toBeNull();

    store.commitTransaction();
    expect(useProjectStore.getState().past).toHaveLength(1);
    expect(useProjectStore.getState().transaction).toBeNull();
  });

  it('cancels back to the starting snapshot without touching history', () => {
    const store = useProjectStore.getState();
    store.beginTransaction();
    store.setClipVolume('clip-mic', 0.2);
    expect(volumeOf()).toBe(0.2);

    store.cancelTransaction();
    expect(volumeOf()).toBe(1);
    expect(useProjectStore.getState().past).toHaveLength(0);
    expect(useProjectStore.getState().transaction).toBeNull();
  });

  it('does not push an entry when nothing changed', () => {
    const store = useProjectStore.getState();
    store.beginTransaction();
    store.commitTransaction();
    expect(useProjectStore.getState().past).toHaveLength(0);
  });

  it('cancels the gesture on undo instead of unwinding older edits', () => {
    const store = useProjectStore.getState();
    store.setClipVolume('clip-mic', 0.5);
    store.beginTransaction();
    store.setClipVolume('clip-mic', 0.2);

    useProjectStore.getState().undo();
    expect(volumeOf()).toBe(0.5);
    expect(useProjectStore.getState().past).toHaveLength(1);
    expect(useProjectStore.getState().transaction).toBeNull();
  });
});

describe('document lifecycle', () => {
  beforeEach(() => {
    useProjectStore.getState().reset();
  });

  it('renames the project as an undoable edit', () => {
    useProjectStore.getState().renameProject('  Launch demo  ');
    expect(useProjectStore.getState().project.name).toBe('Launch demo');
    expect(useProjectStore.getState().past).toHaveLength(1);

    useProjectStore.getState().renameProject('   ');
    expect(useProjectStore.getState().project.name).toBe('Launch demo');
  });

  it('loads a project and resets history and selection', () => {
    const store = useProjectStore.getState();
    store.setClipVolume('clip-mic', 0.4);
    store.selectClip('clip-mic');

    const next = createDemoProject();
    useProjectStore.getState().loadProject(next);
    const state = useProjectStore.getState();
    expect(state.project).toBe(next);
    expect(state.past).toHaveLength(0);
    expect(state.future).toHaveLength(0);
    expect(state.selectedClipId).toBeNull();
    expect(state.transaction).toBeNull();
  });

  it('records a generated caption track as one undo entry', () => {
    const store = useProjectStore.getState();
    store.setProjectCaptions([
      { id: 'generated-1', start: 0.5, end: 2, text: 'Hello from Whisper', words: [] },
    ]);
    expect(useProjectStore.getState().project.captions).toHaveLength(1);
    expect(useProjectStore.getState().past).toHaveLength(1);

    useProjectStore.getState().undo();
    expect(useProjectStore.getState().project.captions).toHaveLength(0);
  });

  it('resets to the demo fixture', () => {
    useProjectStore.getState().setClipVolume('clip-mic', 0.4);
    useProjectStore.getState().reset();
    expect(volumeOf()).toBe(1);
    expect(useProjectStore.getState().past).toHaveLength(0);
  });

  it('starts and resets with no clip selected', () => {
    useProjectStore.getState().selectClip('clip-screen');
    useProjectStore.getState().reset();
    expect(useProjectStore.getState().selectedClipId).toBeNull();
  });
});
