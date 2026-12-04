import { useEffect } from 'react';
import { useProjectStore } from '@/state/projectStore';
import { transport } from '@/state/transport';

/** Global editor shortcuts. Ignore keystrokes that belong to form controls. */
export function useShortcuts(): void {
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (target?.closest('input, textarea, select, [contenteditable="true"]')) return;

      const meta = event.metaKey || event.ctrlKey;
      const store = useProjectStore.getState();

      if (event.code === 'Space') {
        event.preventDefault();
        transport.toggle();
        return;
      }

      if (meta && event.key.toLowerCase() === 'z') {
        event.preventDefault();
        if (event.shiftKey) store.redo();
        else store.undo();
        return;
      }

      if (!meta && event.key.toLowerCase() === 'b' && store.selectedClipId) {
        event.preventDefault();
        store.splitClip(store.selectedClipId, transport.time);
        return;
      }

      if ((event.key === 'Backspace' || event.key === 'Delete') && store.selectedClipId) {
        event.preventDefault();
        store.removeClip(store.selectedClipId);
        return;
      }

      if (event.key === 'Escape') {
        store.selectClip(null);
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);
}
