import { useProjectStore } from '@/state/projectStore';
import type { Project } from '@/state/schema';

const HISTORY_LIMIT = 100;

/**
 * Commit a `pendingOps` result as a single undo entry.
 *
 * Multi-clip gestures (move, ripple delete, batch split) need one history
 * entry. When a store transaction is open this joins it; otherwise it mirrors
 * the store's commit and pushes the previous document once.
 */
export function commitTimelineProject(next: Project): void {
  const state = useProjectStore.getState();
  if (next === state.project) return;
  if (state.transaction) {
    useProjectStore.setState({ project: next, future: [] });
    return;
  }
  useProjectStore.setState({
    project: next,
    past: [...state.past, state.project].slice(-HISTORY_LIMIT),
    future: [],
  });
}
