import type { SaveStatus } from '@/state/autosave';

export type SaveStatusTone = 'faint' | 'muted' | 'success' | 'danger';

export interface SaveStatusCopy {
  label: string;
  tone: SaveStatusTone;
}

/**
 * One word per autosave state. The header renders it next to an icon so the
 * status is never color-only, and screen readers get the same sentence.
 */
export function saveStatusCopy(status: SaveStatus): SaveStatusCopy {
  switch (status) {
    case 'saving':
      return { label: 'Saving', tone: 'muted' };
    case 'saved':
      return { label: 'Saved', tone: 'success' };
    case 'error':
      return { label: 'Save failed', tone: 'danger' };
    case 'idle':
      return { label: 'Local', tone: 'faint' };
  }
}
