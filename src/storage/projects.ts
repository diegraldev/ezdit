import { type DBSchema, type IDBPDatabase, openDB } from 'idb';
import type { Project } from '@/state/schema';

interface EzditSchema extends DBSchema {
  projects: { key: string; value: Project };
  thumbnails: { key: string; value: Blob };
}

let database: Promise<IDBPDatabase<EzditSchema>> | null = null;

function db(): Promise<IDBPDatabase<EzditSchema>> {
  database ??= openDB<EzditSchema>('ezdit', 1, {
    upgrade(instance) {
      instance.createObjectStore('projects', { keyPath: 'id' });
      instance.createObjectStore('thumbnails');
    },
  });
  return database;
}

export async function saveProject(project: Project): Promise<void> {
  await (await db()).put('projects', { ...project, updatedAt: new Date().toISOString() });
}

export async function loadProject(id: string): Promise<Project | null> {
  return (await (await db()).get('projects', id)) ?? null;
}

export async function listProjects(): Promise<Array<Pick<Project, 'id' | 'name' | 'updatedAt'>>> {
  const projects = await (await db()).getAll('projects');
  return projects
    .map(({ id, name, updatedAt }) => ({ id, name, updatedAt }))
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

export async function deleteProject(id: string): Promise<void> {
  const instance = await db();
  await instance.delete('projects', id);
  await instance.delete('thumbnails', id);
}

export async function saveThumbnail(projectId: string, blob: Blob): Promise<void> {
  await (await db()).put('thumbnails', blob, projectId);
}

export async function loadThumbnail(projectId: string): Promise<Blob | null> {
  return (await (await db()).get('thumbnails', projectId)) ?? null;
}
