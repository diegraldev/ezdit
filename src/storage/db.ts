import { type DBSchema, type IDBPDatabase, openDB } from 'idb';
import type { Project } from '@/state/schema';
import type { MediaAsset } from './mediaTypes';

export interface EzditDatabase extends DBSchema {
  projects: { key: string; value: Project };
  thumbnails: { key: string; value: Blob };
  media: { key: string; value: MediaAsset; indexes: { 'by-createdAt': string } };
}

export const DATABASE_NAME = 'ezdit';
export const DATABASE_VERSION = 2;

let connection: Promise<IDBPDatabase<EzditDatabase>> | null = null;

/**
 * Single connection shared by project and media metadata. Version 2 adds the media registry;
 * migrations are additive so older installations upgrade in place.
 */
export function getDatabase(): Promise<IDBPDatabase<EzditDatabase>> {
  connection ??= openDB<EzditDatabase>(DATABASE_NAME, DATABASE_VERSION, {
    upgrade(instance, oldVersion) {
      if (oldVersion < 1) {
        instance.createObjectStore('projects', { keyPath: 'id' });
        instance.createObjectStore('thumbnails');
      }
      if (oldVersion < 2) {
        const media = instance.createObjectStore('media', { keyPath: 'id' });
        media.createIndex('by-createdAt', 'createdAt');
      }
    },
  });
  return connection;
}
