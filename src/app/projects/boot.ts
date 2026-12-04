/** Where the shell remembers the document the user had open. */
export const LAST_PROJECT_KEY = 'ezdit.project.last';

export interface ProjectRef {
  id: string;
}

/**
 * Projects to try when the editor boots, last-opened first and everything else
 * in the library's order (newest first). A stale id simply falls back to the list.
 */
export function orderProjectsForBoot<T extends ProjectRef>(
  projects: readonly T[],
  lastId: string | null,
): T[] {
  if (!lastId) return [...projects];
  const preferred = projects.find((project) => project.id === lastId);
  if (!preferred) return [...projects];
  return [preferred, ...projects.filter((project) => project.id !== lastId)];
}

function storage(): Storage | null {
  if (typeof window === 'undefined') return null;
  try {
    return window.localStorage;
  } catch {
    // Storage can be disabled entirely (private modes, enterprise policy).
    return null;
  }
}

export function readLastProjectId(): string | null {
  try {
    return storage()?.getItem(LAST_PROJECT_KEY) || null;
  } catch {
    return null;
  }
}

export function rememberProject(id: string | null): void {
  try {
    if (id) storage()?.setItem(LAST_PROJECT_KEY, id);
    else storage()?.removeItem(LAST_PROJECT_KEY);
  } catch {
    // A missing hint only costs one extra "newest project" lookup on boot.
  }
}
