import type { Project } from '@/state/schema';
import { getDatabase } from './db';
import { toStorageError } from './errors';

export type ProjectSummary = Pick<Project, 'id' | 'name' | 'createdAt' | 'updatedAt'>;

/** Persist one project snapshot. Callers own debouncing (see `createAutosave`). */
export async function saveProject(project: Project): Promise<Project> {
  try {
    await (await getDatabase()).put('projects', project);
    return project;
  } catch (error) {
    throw toStorageError(error, 'Could not save this project locally.');
  }
}

export async function loadProject(id: string): Promise<Project | null> {
  try {
    return (await (await getDatabase()).get('projects', id)) ?? null;
  } catch (error) {
    throw toStorageError(error, 'Could not open this project from local storage.');
  }
}

export async function listProjects(): Promise<ProjectSummary[]> {
  try {
    const projects = await (await getDatabase()).getAll('projects');
    return projects
      .map(({ id, name, createdAt, updatedAt }) => ({ id, name, createdAt, updatedAt }))
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  } catch (error) {
    throw toStorageError(error, 'Could not read the project list.');
  }
}

export async function renameProject(id: string, name: string): Promise<Project | null> {
  const project = await loadProject(id);
  if (!project) return null;
  const trimmed = name.trim() || project.name;
  if (trimmed === project.name) return project;
  return saveProject({ ...project, name: trimmed, updatedAt: new Date().toISOString() });
}

/**
 * Copy a project under a new id. Clips, tracks and `mediaId` references are reused, so media
 * bytes are shared with the source project (delete one project without losing the other).
 */
export async function duplicateProject(id: string, name?: string): Promise<Project | null> {
  const source = await loadProject(id);
  if (!source) return null;
  const now = new Date().toISOString();
  const copy: Project = {
    ...structuredClone(source),
    id: crypto.randomUUID(),
    name: name?.trim() || `${source.name} copy`,
    createdAt: now,
    updatedAt: now,
  };
  return saveProject(copy);
}

export async function deleteProject(id: string): Promise<void> {
  try {
    const database = await getDatabase();
    await database.delete('projects', id);
    await database.delete('thumbnails', id);
  } catch (error) {
    throw toStorageError(error, 'Could not delete this project.');
  }
}

export async function saveThumbnail(projectId: string, blob: Blob): Promise<void> {
  try {
    await (await getDatabase()).put('thumbnails', blob, projectId);
  } catch (error) {
    throw toStorageError(error, 'Could not save the project thumbnail.');
  }
}

export async function loadThumbnail(projectId: string): Promise<Blob | null> {
  try {
    return (await (await getDatabase()).get('thumbnails', projectId)) ?? null;
  } catch {
    return null;
  }
}
