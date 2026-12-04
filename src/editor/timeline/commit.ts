import { useProjectStore } from '@/state/projectStore';
import type { Project } from '@/state/schema';

const HISTORY_LIMIT = 100;

/**
 * Commit a `pendingOps` result as a single undo entry.
 *
 * This mirrors `projectStore`'s private `commit`. WS-1 will expose an
 * `applyOp`/`commitProject` action; until then the timeline needs a way to
 * apply multi-clip transactions (move, ripple delete, batch split) atomically.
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
