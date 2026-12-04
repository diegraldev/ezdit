import { AudioLines, FileVideo2, ImageIcon, Mic, Plus, Sparkles, Upload, X } from 'lucide-react';
import { type DragEvent, useRef, useState } from 'react';
import { Button, cn, IconButton, Tabs } from '@/ui';
import { toast } from '@/ui/toast';
import { useMediaLibrary } from './media/MediaLibrary';
import {
  assetSubtitle,
  MEDIA_ASSET_DRAG_TYPE,
  type MediaAsset,
  type MediaKind,
  type VoiceoverTake,
} from './media/types';
import { VoiceoverDialog } from './media/VoiceoverDialog';

export interface MediaBinProps {
  onInsertAsset?: (asset: MediaAsset) => void;
  onVoiceoverRecorded?: (take: VoiceoverTake, asset: MediaAsset) => void;
  onClose?: () => void;
  className?: string;
}

type Filter = 'all' | MediaKind;

const FILTERS: Array<{ value: Filter; label: string }> = [
  { value: 'all', label: 'All' },
  { value: 'video', label: 'Video' },
  { value: 'image', label: 'Images' },
  { value: 'audio', label: 'Audio' },
];

const KIND_ICON = {
  video: FileVideo2,
  image: ImageIcon,
  audio: AudioLines,
} as const;

const KIND_TINT = {
  video: 'from-emerald-500/25 to-emerald-900/10 text-emerald-300',
  image: 'from-fuchsia-500/25 to-fuchsia-900/10 text-fuchsia-300',
  audio: 'from-violet-500/25 to-violet-900/10 text-violet-300',
} as const;

function AssetCard({
  asset,
  selected,
  onSelect,
  onInsert,
  onRemove,
}: {
  asset: MediaAsset;
  selected: boolean;
  onSelect: () => void;
  onInsert: () => void;
  onRemove: () => void;
}) {
  const Icon = KIND_ICON[asset.kind];
  return (
    <div className="group min-w-0">
      <div
        className={cn(
          'relative aspect-video overflow-hidden rounded-lg border bg-panel transition-[border-color,box-shadow] duration-150',
          selected
            ? 'border-accent/70 shadow-[0_0_0_1px_rgba(52,211,153,0.35)]'
            : 'border-line hover:border-line-strong',
        )}
      >
        {asset.thumbnailUrl ? (
          <img
            src={asset.thumbnailUrl}
            alt=""
            draggable={false}
            className="size-full object-cover opacity-90 transition-opacity group-hover:opacity-100"
          />
        ) : (
          <div
            className={cn(
              'grid size-full place-items-center bg-gradient-to-br',
              KIND_TINT[asset.kind],
            )}
          >
            <Icon className="size-5 opacity-80" />
          </div>
        )}

        <button
          type="button"
          draggable
          aria-label={`${asset.name}, ${asset.kind}`}
          onClick={onSelect}
          onDoubleClick={onInsert}
          onDragStart={(event) => {
            event.dataTransfer.setData(MEDIA_ASSET_DRAG_TYPE, asset.id);
            event.dataTransfer.setData('text/plain', asset.name);
            event.dataTransfer.effectAllowed = 'copy';
          }}
          className="absolute inset-0 z-10 rounded-lg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
        />

        <span className="pointer-events-none absolute inset-x-1 top-1 z-20 flex items-center justify-between">
          <span className="rounded bg-black/55 px-1.5 py-0.5 text-[9px] font-medium uppercase tracking-wider text-zinc-300 backdrop-blur">
            {asset.source === 'voiceover' ? 'VO' : asset.kind}
          </span>
          {asset.duration !== undefined ? (
            <span className="rounded bg-black/55 px-1 py-0.5 font-mono text-[9px] tabular-nums text-zinc-300 backdrop-blur">
              {asset.duration.toFixed(1)}s
            </span>
          ) : null}
        </span>

        <button
          type="button"
          aria-label={`Remove ${asset.name}`}
          onClick={(event) => {
            event.stopPropagation();
            onRemove();
          }}
          className="absolute bottom-1 right-1 z-20 grid size-5 place-items-center rounded bg-black/60 text-zinc-400 opacity-0 backdrop-blur transition-opacity hover:text-danger group-hover:opacity-100 focus-visible:opacity-100"
        >
          <X className="size-2.5" />
        </button>
      </div>
      <div className="mt-1 min-w-0 px-0.5">
        <p className="truncate text-[10.5px] font-medium text-zinc-300" title={asset.name}>
          {asset.name}
        </p>
        <p className="truncate text-[9.5px] text-faint">{assetSubtitle(asset)}</p>
      </div>
    </div>
  );
}

/** Left rail: import, voiceover capture and the local asset grid. */
export function MediaBin({
  onInsertAsset,
  onVoiceoverRecorded,
  onClose,
  className,
}: MediaBinProps) {
  const {
    assets,
    importing,
    selectedId,
    selectAsset,
    importFiles,
    openPicker,
    removeAsset,
    addVoiceover,
  } = useMediaLibrary();
  const [filter, setFilter] = useState<Filter>('all');
  const [dragging, setDragging] = useState(false);
  const [voiceoverOpen, setVoiceoverOpen] = useState(false);
  const dragDepth = useRef(0);

  const visible = filter === 'all' ? assets : assets.filter((asset) => asset.kind === filter);
  const selected = assets.find((asset) => asset.id === selectedId) ?? null;

  const insert = (asset: MediaAsset) => {
    if (onInsertAsset) {
      onInsertAsset(asset);
      return;
    }
    toast.info(
      'Timeline placement is coming',
      'The media bin is wired; dragging assets onto tracks lands with the timeline workstream.',
    );
  };

  const handleDrop = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    dragDepth.current = 0;
    setDragging(false);
    if (event.dataTransfer.files.length > 0) void importFiles(event.dataTransfer.files);
  };

  return (
    <aside
      className={cn(
        'relative flex h-full min-h-0 flex-col border-r border-line bg-surface/60',
        className,
      )}
      data-testid="media-bin"
      onDragEnter={(event) => {
        if (!event.dataTransfer.types.includes('Files')) return;
        event.preventDefault();
        dragDepth.current += 1;
        setDragging(true);
      }}
      onDragOver={(event) => {
        if (!event.dataTransfer.types.includes('Files')) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = 'copy';
      }}
      onDragLeave={(event) => {
        if (!event.dataTransfer.types.includes('Files')) return;
        dragDepth.current = Math.max(0, dragDepth.current - 1);
        if (dragDepth.current === 0) setDragging(false);
      }}
      onDrop={handleDrop}
    >
      <header className="flex h-11 shrink-0 items-center gap-2 border-b border-line px-3">
        <h2 className="text-[11px] font-semibold uppercase tracking-[0.16em] text-muted">Media</h2>
        <span className="rounded bg-white/[0.05] px-1.5 py-0.5 font-mono text-[9.5px] tabular-nums text-faint">
          {assets.length}
        </span>
        {importing ? (
          <span className="ml-1 flex items-center gap-1 text-[9.5px] text-faint">
            <span className="size-1.5 animate-pulse rounded-full bg-accent" />
            reading
          </span>
        ) : null}
        <div className="ml-auto flex items-center gap-0.5">
          {onClose ? (
            <IconButton label="Close media panel" size="xs" onClick={onClose}>
              <X />
            </IconButton>
          ) : null}
        </div>
      </header>

      <div className="shrink-0 space-y-2 border-b border-line px-3 py-2.5">
        <div className="flex items-center gap-1.5">
          <Button
            variant="subtle"
            size="sm"
            className="min-w-0 flex-1"
            onClick={() => openPicker()}
            leading={<Upload className="size-3.5" />}
          >
            Import
          </Button>
          <Button
            variant="subtle"
            size="sm"
            className="min-w-0 flex-1"
            onClick={() => setVoiceoverOpen(true)}
            leading={<Mic className="size-3.5 text-accent" />}
          >
            Voiceover
          </Button>
        </div>
        <p className="text-[9.5px] leading-relaxed text-ghost">
          Drop video, images or audio anywhere in this panel.
        </p>
      </div>

      {assets.length > 0 ? (
        <div className="shrink-0 px-3 py-2">
          <Tabs
            aria-label="Filter media"
            value={filter}
            onValueChange={(value) => setFilter(value as Filter)}
            items={FILTERS.map((item) => ({
              ...item,
              label:
                item.value === 'all'
                  ? 'All'
                  : `${item.label} ${assets.filter((asset) => asset.kind === item.value).length}`,
            }))}
          />
        </div>
      ) : null}

      <div className="min-h-0 flex-1 overflow-y-auto px-3 pb-3">
        {visible.length > 0 ? (
          <div className="grid grid-cols-2 gap-x-2.5 gap-y-3" data-testid="media-grid">
            {visible.map((asset) => (
              <AssetCard
                key={asset.id}
                asset={asset}
                selected={asset.id === selectedId}
                onSelect={() => selectAsset(asset.id)}
                onInsert={() => insert(asset)}
                onRemove={() => removeAsset(asset.id)}
              />
            ))}
          </div>
        ) : (
          <div className="flex h-full min-h-[180px] flex-col items-center justify-center px-4 text-center">
            <div className="relative mb-3 grid size-12 place-items-center rounded-xl border border-line bg-panel-raised text-faint">
              <Sparkles className="size-5" />
              <span className="absolute -right-1 -top-1 size-2 rounded-full bg-accent/70" />
            </div>
            <p className="text-[11.5px] font-medium text-zinc-300">
              {assets.length === 0 ? 'Your media bin is empty' : 'Nothing in this filter'}
            </p>
            <p className="mt-1 max-w-[190px] text-[10px] leading-relaxed text-faint">
              {assets.length === 0
                ? 'Import a screen recording, an image for the background, or record a voiceover.'
                : 'Switch filters or import another file.'}
            </p>
            {assets.length === 0 ? (
              <div className="mt-3 flex items-center gap-1.5">
                <Button
                  size="xs"
                  variant="secondary"
                  onClick={() => openPicker()}
                  leading={<Plus className="size-3" />}
                >
                  Import
                </Button>
                <Button
                  size="xs"
                  variant="ghost"
                  onClick={() => setVoiceoverOpen(true)}
                  leading={<Mic className="size-3" />}
                >
                  Voiceover
                </Button>
              </div>
            ) : null}
          </div>
        )}
      </div>

      {selected ? (
        <footer className="shrink-0 space-y-2 border-t border-line bg-panel/60 px-3 py-2.5">
          <div className="flex items-center gap-2">
            <span className="grid size-6 place-items-center rounded-md border border-line bg-black/30 text-muted">
              {(() => {
                const Icon = KIND_ICON[selected.kind];
                return <Icon className="size-3" />;
              })()}
            </span>
            <span className="min-w-0 flex-1 truncate text-[10.5px] text-zinc-300">
              {selected.name}
            </span>
            <span className="shrink-0 font-mono text-[9.5px] text-faint">
              {assetSubtitle(selected)}
            </span>
          </div>
          <Button variant="secondary" size="sm" className="w-full" onClick={() => insert(selected)}>
            Add at playhead
          </Button>
        </footer>
      ) : null}

      {dragging ? (
        <div className="pointer-events-none absolute inset-0 z-50 flex items-center justify-center bg-canvas/80 p-4 backdrop-blur-sm">
          <div className="flex w-full flex-col items-center gap-2 rounded-xl border border-dashed border-accent/60 bg-accent-soft px-4 py-8 text-center">
            <Upload className="size-6 text-accent" />
            <p className="text-[12px] font-medium text-ink">Drop to import</p>
            <p className="text-[10px] text-muted">Video, image or audio · stays on this device</p>
          </div>
        </div>
      ) : null}

      <VoiceoverDialog
        open={voiceoverOpen}
        onOpenChange={setVoiceoverOpen}
        onRecorded={(take) => {
          const asset = addVoiceover(take);
          onVoiceoverRecorded?.(take, asset);
        }}
      />
    </aside>
  );
}
