import { timelineSelection } from '@/editor/timeline/selection';
import { useProjectStore } from '@/state/projectStore';
import type { Project } from '@/state/schema';

/**
 * Commit a placement result as exactly one undo entry.
 *
 * Placement builds the whole next document (possibly adding tracks and several clips), so the
 * shell applies it inside one store transaction and selects the first inserted clip.
 */
export function commitPlacement(project: Project, selectClipId?: string): boolean {
  const store = useProjectStore.getState();
  if (project === store.project) return false;
  store.beginTransaction();
  useProjectStore.setState({ project });
  store.commitTransaction();
  if (selectClipId) {
    store.selectClip(selectClipId);
    timelineSelection.set({ type: 'clip', id: selectClipId });
  }
  return true;
}
