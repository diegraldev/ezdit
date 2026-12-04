import { Captions as CaptionsIcon, GitMerge, Plus, Scissors, Sparkles } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { Caption } from '@/state/schema';
import { transport } from '@/state/transport';
import { cn, IconButton } from '@/ui';
import { SegmentBlock } from './SegmentBlock';
import { clipIntersectsRange, LABEL_WIDTH, type TimeRange } from './timelineMath';

interface CaptionLaneProps {
  top: number;
  height: number;
  pixelsPerSecond: number;
  captions: Caption[];
  selectedId: string | null;
  visibleRange: TimeRange;
  /** Empty lane: render the 24px add strip instead of the full lane. */
  collapsed?: boolean;
  onSelect: (id: string | null) => void;
  onAdd: (time: number) => void;
  onMove: (id: string, start: number) => void;
  onTrim: (id: string, edge: 'start' | 'end', time: number) => void;
  onUpdateText: (id: string, text: string) => void;
  onSplit: (id: string, time: number) => void;
  onMerge: (id: string) => void;
  onGenerate?: () => void;
}

export function CaptionLane({
  top,
  height,
  pixelsPerSecond,
  captions,
  selectedId,
  visibleRange,
  collapsed = false,
  onSelect,
  onAdd,
  onMove,
  onTrim,
  onUpdateText,
  onSplit,
  onMerge,
  onGenerate,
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
      className="absolute left-0 right-0 z-10 flex border-t border-line"
      style={{ top, height }}
      data-caption-lane
    >
      <div
        className="sticky left-0 z-20 flex h-full shrink-0 items-center gap-1.5 border-r border-line bg-surface px-2"
        style={{ width: LABEL_WIDTH }}
      >
        <CaptionsIcon className="size-3.5 shrink-0 text-muted" />
        <span className="font-mono text-[10px] font-semibold uppercase tracking-[0.08em] text-faint">
          Captions
        </span>
        <div className="ml-auto flex items-center gap-0.5">
          {onGenerate ? (
            <HeaderButton label="Generate captions from audio" onClick={onGenerate}>
              <Sparkles />
            </HeaderButton>
          ) : null}
          <HeaderButton
            label="Split caption at current time"
            disabled={!selectedId}
            onClick={() => selectedId && onSplit(selectedId, transport.time)}
          >
            <Scissors />
          </HeaderButton>
          <HeaderButton
            label="Merge caption with the next one"
            disabled={!selectedId}
            onClick={() => selectedId && onMerge(selectedId)}
          >
            <GitMerge />
          </HeaderButton>
          <HeaderButton label="Add a caption at current time" onClick={() => onAdd(transport.time)}>
            <Plus />
          </HeaderButton>
        </div>
      </div>
      <div className="relative min-w-0 flex-1 bg-surface">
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
        {collapsed ? null : (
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
                    className="pointer-events-auto h-full w-full resize-none rounded-xs bg-canvas/70 px-1 py-0.5 text-[10.5px] text-ink outline-none ring-1 ring-accent focus-visible:ring-2"
                  />
                ) : (
                  <>
                    <span className="shrink-0 rounded-xs bg-accent/15 px-1 font-mono text-[10px] font-semibold text-accent">
                      CC
                    </span>
                    <span
                      className={cn(
                        'min-w-0 flex-1 truncate text-[10.5px]',
                        caption.text ? 'text-ink-screen' : 'italic text-faint',
                      )}
                    >
                      {caption.text || 'Empty caption'}
                    </span>
                  </>
                )}
              </SegmentBlock>
            ))}
          </div>
        )}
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
    <IconButton
      label={label}
      tooltip={label}
      size="xs"
      variant="ghost"
      disabled={disabled}
      onClick={onClick}
      className="size-5 rounded-xs [&_svg]:size-3"
    >
      {children}
    </IconButton>
  );
}
