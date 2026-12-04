import {
  deleteProject as deleteProjectRecord,
  duplicateProject as duplicateProjectRecord,
  listProjects as listProjectRecords,
  loadProject as loadProjectRecord,
  type ProjectSummary,
  renameProject as renameProjectRecord,
  saveProject,
} from '@/storage/projects';
import { createEmptyProject } from './factory';
import { migrateProject, ProjectLoadError } from './migrations';
import { useProjectStore } from './projectStore';
import type { Project } from './schema';

export type { ProjectSummary };

/** Project list for the open/create surface, newest first. */
export async function listProjects(): Promise<ProjectSummary[]> {
  return listProjectRecords();
}

/** Create a blank project and open it. */
export async function createProject(name?: string): Promise<Project> {
  const project = createEmptyProject(name);
  await saveProject(project);
  useProjectStore.getState().loadProject(project);
  return project;
}

/** Read a stored project, run migrations, and open it in the editor. */
export async function openProject(id: string): Promise<Project> {
  const raw = await loadProjectRecord(id);
  if (!raw) {
    throw new ProjectLoadError('That project is no longer in this browser’s storage.');
  }
  const project = migrateProject(raw);
  useProjectStore.getState().loadProject(project);
  return project;
}

/**
 * Rename a project from the library. Renaming the open project updates the store and history
 * label without resetting undo.
 */
export async function renameProject(id: string, name: string): Promise<Project | null> {
  const current = useProjectStore.getState();
  if (current.project.id === id) {
    current.renameProject(name);
    const next = useProjectStore.getState().project;
    return saveProject(next);
  }
  return renameProjectRecord(id, name);
}

/** Copy a project (media is shared) without changing the open document. */
export async function duplicateProject(id: string, name?: string): Promise<Project | null> {
  return duplicateProjectRecord(id, name);
}

/**
 * Delete a project. If it was open, fall back to the newest remaining project or start a blank
 * one so the editor is never left pointing at a deleted document.
 */
export async function deleteProject(id: string): Promise<void> {
  await deleteProjectRecord(id);
  if (useProjectStore.getState().project.id !== id) return;
  const remaining = await listProjectRecords();
  const next = remaining[0];
  if (next) {
    const raw = await loadProjectRecord(next.id);
    if (raw) {
      useProjectStore.getState().loadProject(migrateProject(raw));
      return;
    }
  }
  await createProject();
}

/** Persist the current document immediately (autosave normally does this). */
export async function saveCurrentProject(): Promise<Project> {
  return saveProject(useProjectStore.getState().project);
}
