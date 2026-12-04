import { type PointerEvent as ReactPointerEvent, useRef, useState } from 'react';
import { useProjectStore } from '@/state/projectStore';
import type { Clip, Transform } from '@/state/schema';
import type { Viewport } from './viewport';

interface SelectionOverlayProps {
  clip: Clip;
  viewport: Viewport;
}

type DragMode = 'move' | 'nw' | 'ne' | 'sw' | 'se';

interface DragState {
  mode: DragMode;
  pointerX: number;
  pointerY: number;
  original: Transform;
}

const HANDLES: Array<{ mode: DragMode; className: string }> = [
  { mode: 'nw', className: '-left-1.5 -top-1.5 cursor-nwse-resize' },
  { mode: 'ne', className: '-right-1.5 -top-1.5 cursor-nesw-resize' },
  { mode: 'sw', className: '-bottom-1.5 -left-1.5 cursor-nesw-resize' },
  { mode: 'se', className: '-bottom-1.5 -right-1.5 cursor-nwse-resize' },
];

/** Direct manipulation handles in the preview. Commits one history entry per gesture. */
export function SelectionOverlay({ clip, viewport }: SelectionOverlayProps) {
  const [draft, setDraft] = useState<Transform | null>(null);
  const drag = useRef<DragState | null>(null);
  const transform = draft ?? clip.transform;
  const { offsetX, offsetY, scale } = viewport;

  const begin = (mode: DragMode) => (event: ReactPointerEvent<HTMLElement>) => {
    event.stopPropagation();
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = {
      mode,
      pointerX: event.clientX,
      pointerY: event.clientY,
      original: clip.transform,
    };
  };

  const move = (event: ReactPointerEvent<HTMLElement>) => {
    const state = drag.current;
    if (!state) return;
    const dx = (event.clientX - state.pointerX) / scale;
    const dy = (event.clientY - state.pointerY) / scale;
    const next = { ...state.original };

    if (state.mode === 'move') {
      next.x = Math.round(state.original.x + dx);
      next.y = Math.round(state.original.y + dy);
    } else {
      if (state.mode === 'nw' || state.mode === 'sw') {
        next.x = Math.round(state.original.x + dx);
        next.width = Math.round(state.original.width - dx);
      } else {
        next.width = Math.round(state.original.width + dx);
      }
      if (state.mode === 'nw' || state.mode === 'ne') {
        next.y = Math.round(state.original.y + dy);
        next.height = Math.round(state.original.height - dy);
      } else {
        next.height = Math.round(state.original.height + dy);
      }
      next.width = Math.max(64, next.width);
      next.height = Math.max(64, next.height);
    }
    setDraft(next);
  };

  const end = () => {
    if (draft) useProjectStore.getState().updateClip(clip.id, { transform: draft });
    drag.current = null;
    setDraft(null);
  };

  return (
    <div className="pointer-events-none absolute inset-0">
      <div
        className="pointer-events-auto absolute cursor-move outline outline-2 outline-emerald-400/90"
        style={{
          left: offsetX + transform.x * scale,
          top: offsetY + transform.y * scale,
          width: transform.width * scale,
          height: transform.height * scale,
          borderRadius: transform.radius * scale,
          touchAction: 'none',
        }}
        onPointerDown={begin('move')}
        onPointerMove={move}
        onPointerUp={end}
        onPointerCancel={end}
      >
        <span className="absolute -top-7 left-0 rounded bg-emerald-400 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-950">
          {clip.name}
        </span>
        {HANDLES.map((handle) => (
          <span
            key={handle.mode}
            className={`absolute size-3 rounded-sm border border-emerald-950 bg-emerald-400 ${handle.className}`}
            onPointerDown={begin(handle.mode)}
            onPointerMove={move}
            onPointerUp={end}
            onPointerCancel={end}
          />
        ))}
      </div>
    </div>
  );
}
