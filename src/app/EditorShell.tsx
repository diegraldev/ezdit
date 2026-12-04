import { FolderOpen, PanelRight, Rows3 } from 'lucide-react';
import { lazy, Suspense, useCallback, useEffect, useState } from 'react';
import { Inspector } from '@/editor/inspector/Inspector';
import { timelineSelection } from '@/editor/timeline';
import { Timeline } from '@/editor/timeline/Timeline';
import {
  defaultTimelinePanelHeight,
  TIMELINE_PANEL_MAX,
  TIMELINE_PANEL_MIN,
  timelineDensity,
} from '@/editor/timeline/timelineMath';
import { useProjectStore } from '@/state/projectStore';
import { type Caption, projectDuration } from '@/state/schema';
import { transport } from '@/state/transport';
import { ResizablePanel } from '@/ui';
import { toast } from '@/ui/toast';
import { CheatsheetDialog } from './CheatsheetDialog';
import { ExportDialog } from './export/ExportDialog';
import { Header } from './Header';
import { MediaBin } from './MediaBin';
import { commitPlacement } from './media/insert';
import { useMediaLibrary } from './media/MediaLibrary';
import { insertMediaAsset } from './media/placement';
import type { MediaAsset } from './media/types';
import { PanelRail } from './PanelRail';
import { PreviewPane } from './PreviewPane';
import { StatusBar } from './StatusBar';
import {
  INSPECTOR_PANEL_BREAKPOINT,
  MEDIA_PANEL_BREAKPOINT,
  useMediaQuery,
  useViewportHeight,
} from './useMediaQuery';
import { usePanelCollapse } from './usePanelCollapse';
import { usePreviewAudio } from './usePreviewAudio';
import { useShortcuts } from './useShortcuts';

/** Whisper and its model registry stay out of the entry chunk until the user asks for captions. */
const GenerateCaptionsDialog = lazy(() =>
  import('./captions/GenerateCaptionsDialog').then((module) => ({
    default: module.GenerateCaptionsDialog,
  })),
);

/**
 * The editor shell: 48px header, media rail, stage, inspector and timeline.
 * Panels collapse into opaque drawers below 1024/1360; the timeline spans the bottom.
 */
export function EditorShell() {
  const project = useProjectStore((state) => state.project);
  const { openPicker, assets } = useMediaLibrary();
  const [exportOpen, setExportOpen] = useState(false);
  const [cheatsheetOpen, setCheatsheetOpen] = useState(false);
  const [captionsOpen, setCaptionsOpen] = useState(false);
  const [mediaOpen, setMediaOpen] = useState(false);
  const [inspectorOpen, setInspectorOpen] = useState(false);
  const [mediaCollapsed, setMediaCollapsed] = usePanelCollapse('media.collapsed');
  const [inspectorCollapsed, setInspectorCollapsed] = usePanelCollapse('inspector.collapsed');
  const [timelineCollapsed, setTimelineCollapsed] = usePanelCollapse('timeline.collapsed');

  const insertAsset = useCallback((asset: MediaAsset, trackId?: string, at = transport.time) => {
    const current = useProjectStore.getState().project;
    const placed = insertMediaAsset(
      current,
      {
        id: asset.id,
        name: asset.name,
        kind: asset.kind,
        ...(asset.duration !== undefined ? { duration: asset.duration } : {}),
        ...(asset.width !== undefined ? { width: asset.width } : {}),
        ...(asset.height !== undefined ? { height: asset.height } : {}),
      },
      { at, canvas: current.canvas, ...(trackId ? { trackId } : {}) },
    );
    if (!placed) {
      toast.error('Could not add this asset to the timeline', 'The track may be locked.');
      return;
    }
    commitPlacement(placed.project, placed.clipId);
  }, []);

  const insertAssetById = useCallback(
    (assetId: string, trackId: string | null, at: number) => {
      const asset = assets.find((candidate) => candidate.id === assetId);
      if (!asset) {
        toast.error('Could not find that media asset', 'Import it again and retry.');
        return;
      }
      insertAsset(asset, trackId ?? undefined, at);
    },
    [assets, insertAsset],
  );

  const adoptCaptions = useCallback((captions: Caption[]) => {
    const store = useProjectStore.getState();
    store.setProjectCaptions(captions);
    store.selectClip(null);
    const first = captions[0];
    if (first) {
      transport.pause();
      transport.seek(first.start);
      timelineSelection.set({ type: 'caption', id: first.id });
    }
  }, []);

  usePreviewAudio(project, {
    onWarning: (message) => toast.info('Preview audio', message),
  });

  const desktopMedia = useMediaQuery(`(min-width: ${MEDIA_PANEL_BREAKPOINT}px)`);
  const desktopInspector = useMediaQuery(`(min-width: ${INSPECTOR_PANEL_BREAKPOINT}px)`);
  const viewportHeight = useViewportHeight();
  const timelineHeight = defaultTimelinePanelHeight(
    project.tracks,
    timelineDensity(viewportHeight),
    {
      effects: (project.zooms?.length ?? 0) > 0,
      captions: project.captions.length > 0,
    },
    viewportHeight,
  );

  useEffect(() => {
    if (desktopMedia) setMediaOpen(false);
  }, [desktopMedia]);
  useEffect(() => {
    if (desktopInspector) setInspectorOpen(false);
  }, [desktopInspector]);

  useShortcuts({
    onOpenCheatsheet: () => setCheatsheetOpen(true),
    onOpenExport: () => setExportOpen(true),
    onImportMedia: () => openPicker(),
  });

  const toggleMedia = () => {
    setMediaOpen((open) => !open);
    setInspectorOpen(false);
  };
  const toggleInspector = () => {
    setInspectorOpen((open) => !open);
    setMediaOpen(false);
  };

  return (
    <div className="flex h-dvh flex-col overflow-hidden bg-canvas text-ink">
      <Header
        onOpenExport={() => setExportOpen(true)}
        onOpenCheatsheet={() => setCheatsheetOpen(true)}
        onToggleMedia={toggleMedia}
        onToggleInspector={toggleInspector}
        mediaOpen={mediaOpen}
        inspectorOpen={inspectorOpen}
      />

      <div className="flex min-h-0 flex-1">
        {desktopMedia ? (
          <ResizablePanel
            side="left"
            defaultSize={248}
            min={224}
            max={320}
            storageKey="ezdit.panel.media"
            label="media panel"
            className="border-r border-line"
            collapsed={mediaCollapsed}
            railWidth={40}
            rail={
              <PanelRail
                side="left"
                label="Media"
                icon={FolderOpen}
                onExpand={() => setMediaCollapsed(false)}
              />
            }
          >
            <MediaBin
              className="border-r-0"
              onCollapse={mediaCollapsed ? undefined : () => setMediaCollapsed(true)}
              onInsertAsset={(asset) => insertAsset(asset)}
              onVoiceoverRecorded={(_take, asset) => insertAsset(asset)}
            />
          </ResizablePanel>
        ) : null}

        <PreviewPane
          onImport={() => openPicker()}
          onOpenShortcuts={() => setCheatsheetOpen(true)}
        />

        {desktopInspector ? (
          <ResizablePanel
            side="right"
            defaultSize={288}
            min={264}
            max={360}
            storageKey="ezdit.panel.inspector"
            label="inspector"
            className="border-l border-line"
            collapsed={inspectorCollapsed}
            railWidth={40}
            rail={
              <PanelRail
                side="right"
                label="Inspector"
                icon={PanelRight}
                onExpand={() => setInspectorCollapsed(false)}
              />
            }
          >
            <Inspector
              className="border-l-0"
              onCollapse={inspectorCollapsed ? undefined : () => setInspectorCollapsed(true)}
              onGenerateCaptions={() => setCaptionsOpen(true)}
            />
          </ResizablePanel>
        ) : null}
      </div>

      <ResizablePanel
        key={project.id}
        side="bottom"
        defaultSize={timelineHeight}
        min={TIMELINE_PANEL_MIN}
        max={TIMELINE_PANEL_MAX}
        storageKey={`ezdit.panel.timeline.v2.${project.id}`}
        label="timeline"
        className="border-t border-line"
        collapsed={timelineCollapsed}
        railWidth={32}
        rail={
          <PanelRail
            side="bottom"
            label="Timeline"
            icon={Rows3}
            onExpand={() => setTimelineCollapsed(false)}
          />
        }
      >
        <Timeline
          onCollapse={timelineCollapsed ? undefined : () => setTimelineCollapsed(true)}
          onMediaDrop={insertAssetById}
          onGenerateCaptions={() => setCaptionsOpen(true)}
        />
      </ResizablePanel>

      <StatusBar onOpenCheatsheet={() => setCheatsheetOpen(true)} />

      {!desktopMedia && mediaOpen ? (
        <div className="fixed inset-x-0 bottom-0 top-12 z-40 flex">
          <button
            type="button"
            aria-label="Close media panel"
            onClick={() => setMediaOpen(false)}
            className="absolute inset-0 animate-fade-in bg-scrim/70 backdrop-blur-sm"
          />
          <div className="relative h-full w-[min(86vw,320px)] animate-dialog-in border-r border-line-strong bg-panel shadow-dialog">
            <MediaBin
              onClose={() => setMediaOpen(false)}
              onInsertAsset={(asset) => insertAsset(asset)}
              onVoiceoverRecorded={(_take, asset) => insertAsset(asset)}
            />
          </div>
        </div>
      ) : null}

      {!desktopInspector && inspectorOpen ? (
        <div className="fixed inset-x-0 bottom-0 top-12 z-40 flex justify-end">
          <button
            type="button"
            aria-label="Close inspector"
            onClick={() => setInspectorOpen(false)}
            className="absolute inset-0 animate-fade-in bg-scrim/70 backdrop-blur-sm"
          />
          <div className="relative h-full w-[min(88vw,360px)] animate-dialog-in border-l border-line-strong bg-panel shadow-dialog">
            <Inspector
              onClose={() => setInspectorOpen(false)}
              onGenerateCaptions={() => setCaptionsOpen(true)}
            />
          </div>
        </div>
      ) : null}

      <ExportDialog
        open={exportOpen}
        onOpenChange={setExportOpen}
        project={project}
        duration={projectDuration(project)}
      />
      {captionsOpen ? (
        <Suspense fallback={null}>
          <GenerateCaptionsDialog
            open={captionsOpen}
            onOpenChange={setCaptionsOpen}
            project={project}
            onGenerated={adoptCaptions}
          />
        </Suspense>
      ) : null}
      <CheatsheetDialog open={cheatsheetOpen} onOpenChange={setCheatsheetOpen} />
    </div>
  );
}
