import { useSyncExternalStore } from 'react';

export type ToastTone = 'info' | 'success' | 'error';

export interface ToastInput {
  title: string;
  description?: string;
  tone?: ToastTone;
  duration?: number;
  /** Reuse an id to replace an existing toast instead of stacking duplicates. */
  id?: string;
}

export interface ToastItem extends Required<Pick<ToastInput, 'title' | 'tone' | 'id'>> {
  description?: string;
  duration: number;
}

const MAX_TOASTS = 4;
const listeners = new Set<() => void>();
const timers = new Map<string, number>();
let items: ToastItem[] = [];
let sequence = 0;

function emit(): void {
  for (const listener of listeners) listener();
}

function clearTimer(id: string): void {
  const timer = timers.get(id);
  if (timer !== undefined) window.clearTimeout(timer);
  timers.delete(id);
}

function scheduleDismiss(id: string, duration: number): void {
  clearTimer(id);
  if (duration <= 0) return;
  const timer = window.setTimeout(() => dismissToast(id), duration);
  timers.set(id, timer);
}

export function dismissToast(id: string): void {
  clearTimer(id);
  const next = items.filter((item) => item.id !== id);
  if (next.length === items.length) return;
  items = next;
  emit();
}

export function showToast(input: ToastInput): string {
  const id = input.id ?? `toast-${Date.now().toString(36)}-${sequence++}`;
  const defaults = input.tone === 'error' ? 8000 : 4800;
  const item: ToastItem = {
    id,
    title: input.title,
    description: input.description,
    tone: input.tone ?? 'info',
    duration: input.duration ?? defaults,
  };

  const existing = items.findIndex((candidate) => candidate.id === id);
  if (existing === -1) {
    items = [...items, item];
    if (items.length > MAX_TOASTS) {
      const overflow = items.slice(0, items.length - MAX_TOASTS);
      for (const dropped of overflow) clearTimer(dropped.id);
      items = items.slice(-MAX_TOASTS);
    }
  } else {
    items = items.map((candidate) => (candidate.id === id ? item : candidate));
  }

  scheduleDismiss(id, item.duration);
  emit();
  return id;
}

export const toast = {
  show: showToast,
  info: (title: string, description?: string) => showToast({ title, description, tone: 'info' }),
  success: (title: string, description?: string) =>
    showToast({ title, description, tone: 'success' }),
  error: (title: string, description?: string) => showToast({ title, description, tone: 'error' }),
  dismiss: dismissToast,
};

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function getSnapshot(): ToastItem[] {
  return items;
}

function getServerSnapshot(): ToastItem[] {
  return [];
}

export function useToasts(): ToastItem[] {
  return useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
}

/** Test-only reset so specs do not leak state between cases. */
export function resetToasts(): void {
  for (const id of timers.keys()) clearTimer(id);
  items = [];
  emit();
}
