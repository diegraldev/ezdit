import { useEffect, useState } from 'react';
import { createProject, listProjects, openProject, saveCurrentProject } from '@/state/library';
import { flushProjectAutosave, useProjectStore } from '@/state/projectStore';
import { toast } from '@/ui/toast';
import { orderProjectsForBoot, readLastProjectId, rememberProject } from './boot';

export type ProjectBootStatus = 'loading' | 'ready';

function describe(cause: unknown): string {
  if (cause instanceof Error && cause.message) return cause.message;
  return 'Local storage did not answer. Your projects are still on this device.';
}

/**
 * Reopen the last document on boot: the last one visited, otherwise the most
 * recent one in the library. On a fresh install the sample project is saved so
 * "Recent projects" starts with something real. If no stored project can be
 * opened, the editor falls back to a blank one instead of blocking the shell.
 */
async function restoreProject(): Promise<void> {
  const projects = await listProjects();
  if (projects.length === 0) {
    await saveCurrentProject();
    // Match the restored state: no clip selected, the canvas inspector visible.
    useProjectStore.getState().selectClip(null);
    rememberProject(useProjectStore.getState().project.id);
    return;
  }
  for (const project of orderProjectsForBoot(projects, readLastProjectId())) {
    try {
      await openProject(project.id);
      rememberProject(project.id);
      return;
    } catch {
      // A damaged or deleted document should not hide the rest of the library.
    }
  }
  toast.error(
    'Could not open your last project',
    'Starting a blank project instead. Other projects are still on this device.',
  );
  const blank = await createProject();
  rememberProject(blank.id);
}

let bootTask: Promise<void> | null = null;

/** One shared restore attempt so React Strict Mode does not open twice. */
function bootOnce(): Promise<void> {
  bootTask ??= restoreProject();
  return bootTask;
}

export function useProjectBoot(): ProjectBootStatus {
  const [status, setStatus] = useState<ProjectBootStatus>('loading');

  useEffect(() => {
    let cancelled = false;
    void bootOnce()
      .catch((cause: unknown) => {
        if (!cancelled) toast.error('Could not restore your projects', describe(cause));
      })
      .finally(() => {
        if (!cancelled) setStatus('ready');
      });
    return () => {
      cancelled = true;
    };
  }, []);

  // Any change of document (open, new, duplicate, delete fallback) is remembered.
  useEffect(
    () =>
      useProjectStore.subscribe((state, previous) => {
        if (state.project.id !== previous.project.id) rememberProject(state.project.id);
      }),
    [],
  );

  // The 600ms debounce must not lose the last edit when the tab is closed.
  useEffect(() => {
    const flush = () => {
      void flushProjectAutosave();
    };
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') flush();
    };
    window.addEventListener('pagehide', flush);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.removeEventListener('pagehide', flush);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, []);

  return status;
}
