import { Captions as CaptionsIcon, GitMerge, Plus, Scissors } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { Caption } from '@/state/schema';
import { transport } from '@/state/transport';
import { cn } from '@/ui/cn';
import { SegmentBlock } from './SegmentBlock';
import { clipIntersectsRange, LABEL_WIDTH, type TimeRange } from './timelineMath';

interface CaptionLaneProps {
  top: number;
  height: number;
  pixelsPerSecond: number;
  captions: Caption[];
  selectedId: string | null;
  visibleRange: TimeRange;
  onSelect: (id: string | null) => void;
  onAdd: (time: number) => void;
  onMove: (id: string, start: number) => void;
  onTrim: (id: string, edge: 'start' | 'end', time: number) => void;
  onUpdateText: (id: string, text: string) => void;
  onSplit: (id: string, time: number) => void;
  onMerge: (id: string) => void;
}

export function CaptionLane({
  top,
  height,
  pixelsPerSecond,
  captions,
  selectedId,
  visibleRange,
  onSelect,
  onAdd,
  onMove,
  onTrim,
  onUpdateText,
  onSplit,
  onMerge,
}: CaptionLaneProps) {
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draft, setDraft] = useState('');
  const editRef = useRef<HTMLTextAreaElement>(null);
  const skipCommitRef = useRef(false);
  const visible = captions.filter((caption) =>
    clipIntersectsRange(caption.start, caption.end - caption.start, visibleRange),
  );

  useEffect(() => {
    if (!editingId) return;
    const element = editRef.current;
    element?.focus();
    element?.select();
  }, [editingId]);

  const beginEdit = (caption: Caption) => {
    onSelect(caption.id);
    setEditingId(caption.id);
    setDraft(caption.text);
  };

  const commit = (id: string) => {
    onUpdateText(id, draft);
    setEditingId(null);
  };

  return (
    <div
      className="absolute left-0 right-0 z-10 flex border-t border-white/[0.04]"
      style={{ top, height }}
      data-caption-lane
    >
      <div
        className="sticky left-0 z-20 flex h-full shrink-0 items-center gap-1.5 border-r border-white/5 bg-[#080c12] px-2.5"
        style={{ width: LABEL_WIDTH }}
      >
        <CaptionsIcon className="size-3 text-sky-300/85" />
        <span className="text-[9px] font-semibold uppercase tracking-[0.18em] text-zinc-600">
          Captions
        </span>
        <div className="ml-auto flex items-center gap-0.5">
          <HeaderButton
            label="Split caption at current time"
            disabled={!selectedId}
            onClick={() => selectedId && onSplit(selectedId, transport.time)}
          >
            <Scissors className="size-3" />
          </HeaderButton>
          <HeaderButton
            label="Merge caption with the next one"
            disabled={!selectedId}
            onClick={() => selectedId && onMerge(selectedId)}
          >
            <GitMerge className="size-3" />
          </HeaderButton>
          <HeaderButton label="Add a caption at current time" onClick={() => onAdd(transport.time)}>
            <Plus className="size-3" />
          </HeaderButton>
        </div>
      </div>
      <div
        className="relative min-w-0 flex-1 bg-[#080b11]"
        style={{
          backgroundImage:
            'repeating-linear-gradient(to right, rgba(125,211,252,0.05) 0 1px, transparent 1px 56px)',
        }}
      >
        <button
          type="button"
          aria-label="Add a caption segment"
          className="absolute inset-0 z-0 cursor-crosshair"
          onPointerDown={() => {
            onSelect(null);
            setEditingId(null);
          }}
          onDoubleClick={(event) => {
            const rect = event.currentTarget.getBoundingClientRect();
            onAdd(Math.max(0, (event.clientX - rect.left) / pixelsPerSecond));
          }}
          onClick={(event) => {
            if (event.detail === 0) onAdd(transport.time);
          }}
        />
        {captions.length === 0 ? (
          <span className="pointer-events-none absolute inset-y-0 left-3 flex items-center text-[10px] text-zinc-600">
            Double-click to add a caption
          </span>
        ) : null}
        <div className="pointer-events-none absolute inset-0">
          {visible.map((caption) => (
            <SegmentBlock
              key={caption.id}
              testId={`caption-${caption.id}`}
              start={caption.start}
              end={caption.end}
              pixelsPerSecond={pixelsPerSecond}
              selected={caption.id === selectedId}
              minDuration={0.1}
              accent="sky"
              title={caption.text}
              onSelect={() => onSelect(caption.id)}
              onMove={(start) => onMove(caption.id, start)}
              onTrim={(edge, time) => onTrim(caption.id, edge, time)}
              onDoubleClick={() => beginEdit(caption)}
            >
              {editingId === caption.id ? (
                <textarea
                  ref={editRef}
                  value={draft}
                  onChange={(event) => setDraft(event.target.value)}
                  onPointerDown={(event) => event.stopPropagation()}
                  onDoubleClick={(event) => event.stopPropagation()}
                  onBlur={() => {
                    if (skipCommitRef.current) {
                      skipCommitRef.current = false;
                      return;
                    }
                    commit(caption.id);
                  }}
                  onKeyDown={(event) => {
                    event.stopPropagation();
                    if (event.key === 'Enter' && !event.shiftKey) {
                      event.preventDefault();
                      commit(caption.id);
                    }
                    if (event.key === 'Escape') {
                      event.preventDefault();
                      skipCommitRef.current = true;
                      setEditingId(null);
                    }
                  }}
                  className="pointer-events-auto h-full w-full resize-none rounded bg-black/50 px-1 py-0.5 text-[10px] text-sky-50 outline-none ring-1 ring-sky-300/60"
                />
              ) : (
                <>
                  <span className="shrink-0 rounded bg-sky-300/20 px-1 font-mono text-[9px] font-semibold text-sky-200">
                    CC
                  </span>
                  <span
                    className={cn(
                      'min-w-0 flex-1 truncate text-[10px]',
                      caption.text ? 'text-sky-50/90' : 'italic text-sky-100/40',
                    )}
                  >
                    {caption.text || 'Empty caption'}
                  </span>
                </>
              )}
            </SegmentBlock>
          ))}
        </div>
      </div>
    </div>
  );
}

function HeaderButton({
  label,
  disabled,
  onClick,
  children,
}: {
  label: string;
  disabled?: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      disabled={disabled}
      onClick={onClick}
      className="grid size-5 place-items-center rounded text-zinc-500 transition-colors hover:bg-white/[0.07] hover:text-zinc-100 disabled:pointer-events-none disabled:opacity-30"
    >
      {children}
    </button>
  );
}
