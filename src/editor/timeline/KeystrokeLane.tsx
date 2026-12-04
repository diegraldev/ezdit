import { Keyboard, Plus, Trash2 } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { visibleKeystrokes } from '@/editor/keys/lane';
import { displayKeystrokeText } from '@/engine/keystrokes';
import type { KeystrokeChip } from '@/state/schema';
import { transport } from '@/state/transport';
import { cn, IconButton } from '@/ui';
import { SegmentBlock } from './SegmentBlock';
import { LABEL_WIDTH, type TimeRange } from './timelineMath';

interface KeystrokeLaneProps {
  top: number;
  height: number;
  pixelsPerSecond: number;
  blocks: KeystrokeChip[];
  selectedId: string | null;
  visibleRange: TimeRange;
  onSelect: (id: string | null) => void;
  onAdd: (time: number) => void;
  onMove: (id: string, start: number) => void;
  onTrim: (id: string, edge: 'start' | 'end', time: number) => void;
  onUpdateText: (id: string, text: string) => void;
  onClear: () => void;
}

const KIND_LABEL: Record<KeystrokeChip['kind'], string> = {
  shortcut: 'Shortcut',
  typing: 'Typing',
  key: 'Key',
};

/**
 * Editable keystroke lane. Blocks show the pressed keys as clean chips and can
 * be moved, trimmed, retitled or deleted; the same data is burned into preview
 * and export by the compositor.
 */
export function KeystrokeLane({
  top,
  height,
  pixelsPerSecond,
  blocks,
  selectedId,
  visibleRange,
  onSelect,
  onAdd,
  onMove,
  onTrim,
  onUpdateText,
  onClear,
}: KeystrokeLaneProps) {
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draft, setDraft] = useState('');
  const editRef = useRef<HTMLTextAreaElement>(null);
  const skipCommitRef = useRef(false);
  const visible = visibleKeystrokes(blocks, visibleRange);

  useEffect(() => {
    if (!editingId) return;
    editRef.current?.focus();
    editRef.current?.select();
  }, [editingId]);

  const beginEdit = (block: KeystrokeChip) => {
    onSelect(block.id);
    setEditingId(block.id);
    setDraft(displayKeystrokeText(block.text));
  };

  const commit = (id: string) => {
    onUpdateText(id, draft.trim());
    setEditingId(null);
  };

  return (
    <div
      className="absolute left-0 right-0 z-10 flex border-t border-line"
      style={{ top, height }}
      data-keystroke-lane
    >
      <div
        className="sticky left-0 z-20 flex h-full shrink-0 items-center gap-1.5 border-r border-line bg-surface px-2"
        style={{ width: LABEL_WIDTH }}
      >
        <Keyboard className="size-3.5 shrink-0 text-muted" />
        <span className="font-mono text-[10px] font-semibold uppercase tracking-[0.08em] text-faint">
          Keys
        </span>
        <span className="font-mono text-[10px] tabular-nums text-ghost">{blocks.length}</span>
        <div className="ml-auto flex items-center gap-0.5">
          <IconButton
            label="Clear keystroke blocks"
            tooltip="Clear all keystroke blocks"
            size="xs"
            variant="ghost"
            disabled={blocks.length === 0}
            onClick={onClear}
            className="size-5 rounded-xs [&_svg]:size-3"
          >
            <Trash2 />
          </IconButton>
          <IconButton
            label="Add a keystroke block"
            tooltip="Add keystroke at playhead"
            size="xs"
            variant="ghost"
            onClick={() => onAdd(transport.time)}
            className="size-5 rounded-xs [&_svg]:size-3"
          >
            <Plus />
          </IconButton>
        </div>
      </div>
      <div className="relative min-w-0 flex-1 bg-surface">
        <button
          type="button"
          aria-label="Add a keystroke block"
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
        <div className="pointer-events-none absolute inset-0">
          {visible.map((block) => (
            <SegmentBlock
              key={block.id}
              testId={`keystroke-${block.id}`}
              start={block.start}
              end={block.end}
              pixelsPerSecond={pixelsPerSecond}
              selected={block.id === selectedId}
              minDuration={0.15}
              title={`${KIND_LABEL[block.kind]}: ${displayKeystrokeText(block.text)}`}
              onSelect={() => onSelect(block.id)}
              onMove={(start) => onMove(block.id, start)}
              onTrim={(edge, time) => onTrim(block.id, edge, time)}
              onDoubleClick={() => beginEdit(block)}
            >
              {editingId === block.id ? (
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
                    commit(block.id);
                  }}
                  onKeyDown={(event) => {
                    event.stopPropagation();
                    if (event.key === 'Enter' && !event.shiftKey) {
                      event.preventDefault();
                      commit(block.id);
                    }
                    if (event.key === 'Escape') {
                      event.preventDefault();
                      skipCommitRef.current = true;
                      setEditingId(null);
                    }
                  }}
                  className="pointer-events-auto h-full w-full resize-none rounded-xs bg-canvas/70 px-1 py-0.5 font-mono text-[10.5px] text-ink outline-none ring-1 ring-accent focus-visible:ring-2"
                />
              ) : (
                <>
                  <span
                    className={cn(
                      'shrink-0 rounded-xs px-1 font-mono text-[10px] font-semibold',
                      block.kind === 'shortcut'
                        ? 'bg-accent/15 text-accent'
                        : 'bg-white/8 text-muted',
                    )}
                  >
                    {block.kind === 'typing' ? 'TYPE' : 'KEY'}
                  </span>
                  <span className="min-w-0 flex-1 truncate font-mono text-[10.5px] text-ink-screen">
                    {displayKeystrokeText(block.text)}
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
