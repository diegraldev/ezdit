import {
  AudioLines,
  FileVideo2,
  GripVertical,
  ImageIcon,
  Loader2,
  Mic,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { type DragEvent, useRef, useState } from 'react';
import { Button, cn, EmptyState, IconButton, Kbd, Skeleton, Tabs } from '@/ui';
import { toast } from '@/ui/toast';
import { filterMediaAssets, type MediaFilter, mediaCounts } from './media/counts';
import { useMediaLibrary } from './media/MediaLibrary';
import {
  assetSubtitle,
  formatDuration,
  MEDIA_ASSET_DRAG_TYPE,
  type MediaAsset,
  type VoiceoverTake,
} from './media/types';
import { VoiceoverDialog } from './media/VoiceoverDialog';

export interface MediaBinProps {
  onInsertAsset?: (asset: MediaAsset) => void;
  onVoiceoverRecorded?: (take: VoiceoverTake, asset: MediaAsset) => void;
  onClose?: () => void;
  className?: string;
}

const FILTERS: Array<{ value: MediaFilter; label: string }> = [
  { value: 'all', label: 'All' },
  { value: 'video', label: 'Video' },
  { value: 'image', label: 'Image' },
  { value: 'audio', label: 'Audio' },
];

const KIND_ICON = {
  video: FileVideo2,
  image: ImageIcon,
  audio: AudioLines,
} as const;

const KIND_LABEL = {
  video: 'Video',
  image: 'Image',
  audio: 'Audio',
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
  const duration = formatDuration(asset.duration);
  return (
    <article className="group min-w-0" data-testid={`asset-${asset.id}`}>
      <div
        className={cn(
          'relative aspect-video overflow-hidden rounded-sm border bg-panel transition-[border-color,transform] duration-[140ms] ease-[var(--ease-out)]',
          selected
            ? 'border-accent ring-2 ring-accent-soft'
            : 'border-line group-hover:border-line-strong motion-safe:group-hover:-translate-y-px',
        )}
      >
        {asset.thumbnailUrl ? (
          <img
            src={asset.thumbnailUrl}
            alt=""
            draggable={false}
            className="size-full object-cover opacity-90 transition-opacity duration-[140ms] group-hover:opacity-100"
          />
        ) : (
          <div className="grid size-full place-items-center bg-surface text-faint">
            <Icon className="size-5" />
          </div>
        )}

        <button
          type="button"
          draggable
          title="Drag to timeline"
          aria-label={`${asset.name}, ${asset.kind}`}
          onClick={onSelect}
          onDoubleClick={onInsert}
          onDragStart={(event) => {
            event.dataTransfer.setData(MEDIA_ASSET_DRAG_TYPE, asset.id);
            event.dataTransfer.setData('text/plain', asset.name);
            event.dataTransfer.effectAllowed = 'copy';
          }}
          className="absolute inset-0 z-10 rounded-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
        />

        <span className="pointer-events-none absolute inset-x-1.5 top-1.5 z-20 flex items-start justify-between gap-1">
          <span className="rounded-xs bg-scrim/75 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-[0.08em] text-muted">
            {asset.source === 'voiceover' ? 'VO' : KIND_LABEL[asset.kind]}
          </span>
          <GripVertical
            className="size-3 text-faint opacity-0 transition-opacity duration-[140ms] group-hover:opacity-100 group-focus-within:opacity-100"
            aria-hidden
          />
        </span>

        {duration ? (
          <span className="pointer-events-none absolute bottom-1.5 right-1.5 z-20 rounded-xs bg-scrim/75 px-1 py-0.5 font-mono text-[10px] tabular-nums text-muted">
            {duration}
          </span>
        ) : null}

        <button
          type="button"
          aria-label={`Remove ${asset.name}`}
          onClick={(event) => {
            event.stopPropagation();
            onRemove();
          }}
          className="absolute bottom-1.5 left-1.5 z-20 grid size-7 place-items-center rounded-sm border border-line-strong bg-panel text-faint opacity-0 transition-[opacity,color] duration-[140ms] hover:text-danger-ink focus-visible:opacity-100 group-hover:opacity-100 group-focus-within:opacity-100"
        >
          <X className="size-3" />
        </button>
      </div>
      <p className="mt-1.5 truncate px-0.5 text-[11.5px] font-medium text-ink" title={asset.name}>
        {asset.name}
      </p>
      <p className="truncate px-0.5 text-[10.5px] text-faint">{assetSubtitle(asset)}</p>
    </article>
  );
}

const SKELETON_IDS = ['one', 'two', 'three', 'four'] as const;

function AssetSkeleton() {
  return (
    <div className="min-w-0" aria-hidden>
      <Skeleton height="auto" radius="sm" className="aspect-video w-full" />
      <div className="mt-2 space-y-1 px-0.5">
        <Skeleton height={8} width="72%" radius="xs" />
        <Skeleton height={7} width="44%" radius="xs" />
      </div>
    </div>
  );
}

/** First-run panel: one obvious target, the formats that work, and the shortcut. */
function MediaDropZone({ onImport }: { onImport: () => void }) {
  return (
    <div className="flex h-full min-h-[248px] flex-col items-center justify-center px-1 py-6">
      <div className="w-full rounded-md border border-dashed border-line-strong bg-surface/60 px-3 py-7 text-center">
        <span className="mx-auto grid size-9 place-items-center rounded-sm border border-line-strong bg-panel-raised text-muted">
          <Upload className="size-4" aria-hidden />
        </span>
        <p className="mt-3 text-[12px] font-medium text-ink">Drop a recording</p>
        <p className="mt-1 text-[10.5px] leading-4 text-faint">
          MP4, WebM, MOV, PNG, JPG, MP3 or WAV. It stays on this device.
        </p>
        <Button
          variant="primary"
          size="sm"
          className="mt-3"
          onClick={onImport}
          leading={<Upload className="size-3.5" />}
        >
          Import media
        </Button>
        <p className="mt-2 flex items-center justify-center gap-1 text-[10px] text-faint">
          or press <Kbd>I</Kbd>
        </p>
      </div>
      <p className="mt-3 text-center text-[10px] leading-4 text-faint">
        Recording a demo? Use <span className="font-medium text-muted">REC</span> in the header.
      </p>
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
    status,
    selectedId,
    selectAsset,
    importFiles,
    openPicker,
    removeAsset,
    addVoiceover,
  } = useMediaLibrary();
  const [filter, setFilter] = useState<MediaFilter>('all');
  const [dragging, setDragging] = useState(false);
  const [voiceoverOpen, setVoiceoverOpen] = useState(false);
  const dragDepth = useRef(0);

  const counts = mediaCounts(assets);
  const visible = filterMediaAssets(assets, filter);
  const selected = assets.find((asset) => asset.id === selectedId) ?? null;
  const showSkeletons = status === 'restoring' || status === 'importing';
  const skeletonCount = status === 'restoring' ? 4 : 2;

  const insert = (asset: MediaAsset) => {
    if (onInsertAsset) {
      onInsertAsset(asset);
      return;
    }
    toast.error('Could not add to the timeline', 'Open a project and try again.');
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
        'relative flex h-full min-h-0 flex-col border-r border-line bg-panel',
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
        <h2 className="text-[10px] font-semibold uppercase tracking-[0.08em] text-faint">Media</h2>
        <span className="rounded-xs border border-line bg-surface px-1.5 py-0.5 font-mono text-[10px] tabular-nums text-faint">
          {assets.length}
        </span>
        {status === 'importing' ? (
          <span className="flex items-center gap-1 text-[10.5px] text-muted" aria-live="polite">
            <Loader2 className="size-3 animate-spin" aria-hidden />
            Importing
          </span>
        ) : null}
        <div className="ml-auto flex items-center gap-0.5">
          <IconButton
            label="Record voiceover"
            tooltip="Record voiceover"
            size="xs"
            onClick={() => setVoiceoverOpen(true)}
          >
            <Mic />
          </IconButton>
          <IconButton
            label="Import media"
            tooltip="Import media (I)"
            size="xs"
            onClick={() => openPicker()}
          >
            <Upload />
          </IconButton>
          {onClose ? (
            <IconButton label="Close media panel" size="xs" onClick={onClose}>
              <X />
            </IconButton>
          ) : null}
        </div>
      </header>

      {assets.length > 0 ? (
        <div className="shrink-0 space-y-2 border-b border-line px-2 py-2">
          <div className="flex items-center gap-1.5">
            <Button
              variant="secondary"
              size="xs"
              className="min-w-0 flex-1"
              onClick={() => openPicker()}
              leading={<Upload className="size-3" />}
            >
              Import
            </Button>
            <Button
              variant="ghost"
              size="xs"
              className="min-w-0 flex-1"
              onClick={() => setVoiceoverOpen(true)}
              leading={<Mic className="size-3" />}
            >
              Voiceover
            </Button>
          </div>
          <Tabs
            aria-label="Filter media"
            value={filter}
            onValueChange={(value) => setFilter(value as MediaFilter)}
            className="[&_[role=tab]]:gap-1 [&_[role=tab]]:px-1"
            items={FILTERS.map((item) => ({
              value: item.value,
              label: item.label,
              badge: (
                <span className="font-mono text-[10px] tabular-nums text-faint">
                  {counts[item.value]}
                </span>
              ),
            }))}
          />
        </div>
      ) : null}

      <div
        className="min-h-0 flex-1 overflow-y-auto px-2.5 pb-3"
        aria-busy={showSkeletons || undefined}
      >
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
        ) : null}

        {showSkeletons ? (
          <div className={cn('grid grid-cols-2 gap-x-2.5 gap-y-3', visible.length > 0 && 'mt-3')}>
            {SKELETON_IDS.slice(0, skeletonCount).map((id) => (
              <AssetSkeleton key={id} />
            ))}
          </div>
        ) : null}

        {!showSkeletons && visible.length === 0 ? (
          assets.length === 0 ? (
            <MediaDropZone onImport={() => openPicker()} />
          ) : (
            <div className="grid h-full min-h-[220px] place-items-center">
              <EmptyState
                icon={<Upload />}
                title="Nothing in this filter"
                description="Switch filters or import another file."
                action={
                  <Button variant="ghost" size="sm" onClick={() => setFilter('all')}>
                    Show all media
                  </Button>
                }
              />
            </div>
          )
        ) : null}
      </div>

      {selected ? (
        <footer className="shrink-0 border-t border-line bg-panel px-3 py-2.5">
          <div className="flex items-center gap-2">
            <span className="grid size-7 shrink-0 place-items-center rounded-sm border border-line bg-surface text-muted">
              {(() => {
                const Icon = KIND_ICON[selected.kind];
                return <Icon className="size-3.5" />;
              })()}
            </span>
            <div className="min-w-0 flex-1">
              <p className="truncate text-[11.5px] font-medium text-ink">{selected.name}</p>
              <p className="truncate text-[10px] text-faint">{assetSubtitle(selected)}</p>
            </div>
          </div>
          <div className="mt-2 flex items-center gap-1.5">
            <Button
              variant="secondary"
              size="sm"
              className="min-w-0 flex-1"
              onClick={() => insert(selected)}
            >
              Insert at playhead
            </Button>
            <IconButton
              label={`Remove ${selected.name}`}
              tooltip={false}
              size="sm"
              onClick={() => removeAsset(selected.id)}
            >
              <Trash2 />
            </IconButton>
          </div>
        </footer>
      ) : null}

      {dragging ? (
        <div className="pointer-events-none absolute inset-0 z-50 grid place-items-center bg-scrim/80 p-4">
          <div className="flex w-full flex-col items-center gap-2 rounded-md border border-dashed border-accent/60 bg-accent-soft px-4 py-8 text-center">
            <Upload className="size-5 text-accent" aria-hidden />
            <p className="text-xs font-medium text-ink">Drop to import</p>
            <p className="max-w-[24ch] text-[10.5px] leading-4 text-muted">
              Video, image or audio · stays on this device
            </p>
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
