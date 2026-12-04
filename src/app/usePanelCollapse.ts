import { useCallback, useState } from 'react';

const PREFIX = 'ezdit.panel.';

type Collapsed = 'collapsed' | 'expanded';

function readCollapsed(key: string): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return window.localStorage.getItem(`${PREFIX}${key}`) === 'collapsed';
  } catch {
    return false;
  }
}

/**
 * Remembers whether a shell panel is collapsed. Storage is a nicety: if the
 * browser blocks it, the panel still toggles for this session.
 */
export function usePanelCollapse(key: string): [boolean, (next: boolean) => void] {
  const [collapsed, setCollapsed] = useState(() => readCollapsed(key));

  const update = useCallback(
    (next: boolean) => {
      setCollapsed(next);
      const value: Collapsed = next ? 'collapsed' : 'expanded';
      try {
        window.localStorage.setItem(`${PREFIX}${key}`, value);
      } catch {
        // Private mode or a full quota: keep the in-memory state only.
      }
    },
    [key],
  );

  return [collapsed, update];
}
