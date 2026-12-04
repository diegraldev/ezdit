import { useEffect, useRef } from 'react';
import { timelineSelection } from '@/editor/timeline/selection';
import { useProjectStore } from '@/state/projectStore';
import { findClip } from '@/state/schema';
import { transport } from '@/state/transport';

export interface ShortcutHandlers {
  onOpenCheatsheet?: () => void;
  onOpenExport?: () => void;
  onImportMedia?: () => void;
}

function isTypingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable) return true;
  if (target.closest('input, textarea, select, [contenteditable="true"]')) return true;
  return false;
}

function isActivatable(target: EventTarget | null): boolean {
  return (
    target instanceof HTMLElement && Boolean(target.closest('button, a, summary, [role="button"]'))
  );
}

/** Global editor shortcuts. Inert while typing, inside a dialog or on a focused control. */
export function useShortcuts(handlers: ShortcutHandlers = {}): void {
  const handlersRef = useRef(handlers);
  useEffect(() => {
    handlersRef.current = handlers;
  }, [handlers]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target;
      if (isTypingTarget(target)) return;
      if (document.querySelector('dialog[open]')) return;

      const store = useProjectStore.getState();
      const mod = event.metaKey || event.ctrlKey;
      const key = event.key;
      const lower = key.toLowerCase();

      if (mod) {
        if (lower === 'z') {
          event.preventDefault();
          if (event.shiftKey) store.redo();
          else store.undo();
          return;
        }
        if (lower === 'y') {
          event.preventDefault();
          store.redo();
          return;
        }
        if (lower === 'e') {
          event.preventDefault();
          handlersRef.current.onOpenExport?.();
          return;
        }
        return;
      }

      if (event.altKey) return;

      if (key === ' ' || key === 'Spacebar') {
        if (isActivatable(target)) return;
        event.preventDefault();
        if (!event.repeat) transport.toggle();
        return;
      }

      if (key === '?') {
        event.preventDefault();
        handlersRef.current.onOpenCheatsheet?.();
        return;
      }

      if (lower === 'j') {
        event.preventDefault();
        transport.seek(transport.time - 1);
        return;
      }
      if (lower === 'k') {
        event.preventDefault();
        transport.pause();
        return;
      }
      if (lower === 'l') {
        event.preventDefault();
        transport.play();
        return;
      }

      if (lower === 's') {
        if (store.selectedClipId) {
          event.preventDefault();
          store.splitClip(store.selectedClipId, transport.time);
        }
        return;
      }

      if (lower === 'i') {
        event.preventDefault();
        handlersRef.current.onImportMedia?.();
        return;
      }

      if (lower === 'm' && !event.shiftKey && store.selectedClipId) {
        const clip = findClip(store.project, store.selectedClipId);
        if (clip) {
          event.preventDefault();
          store.updateClip(clip.id, { muted: !clip.muted });
        }
        return;
      }

      if (key === 'Delete' || key === 'Backspace') {
        if (store.selectedClipId) {
          event.preventDefault();
          store.removeClip(store.selectedClipId);
        }
        return;
      }

      if (key === 'Escape') {
        store.selectClip(null);
        timelineSelection.set(null);
        return;
      }

      if (key === 'ArrowLeft' || key === 'ArrowRight') {
        event.preventDefault();
        const fps = store.project.canvas.fps || 30;
        const step = event.shiftKey ? 1 : 1 / fps;
        const direction = key === 'ArrowLeft' ? -1 : 1;
        transport.seek(transport.time + direction * step);
        return;
      }

      if (key === 'Home') {
        event.preventDefault();
        transport.seek(0);
        return;
      }
      if (key === 'End') {
        event.preventDefault();
        transport.seek(transport.duration);
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);
}
