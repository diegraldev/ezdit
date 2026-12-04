import { useEffect, useState } from 'react';
import { Inspector } from '@/editor/inspector/Inspector';
import { Timeline } from '@/editor/timeline/Timeline';
import { useProjectStore } from '@/state/projectStore';
import { projectDuration } from '@/state/schema';
import { ResizablePanel } from '@/ui';
import { CheatsheetDialog } from './CheatsheetDialog';
import { ExportDialog } from './export/ExportDialog';
import { Header } from './Header';
import { MediaBin } from './MediaBin';
import { useMediaLibrary } from './media/MediaLibrary';
import { PreviewPane } from './PreviewPane';
import { StatusBar } from './StatusBar';
import { useMediaQuery } from './useMediaQuery';
import { useShortcuts } from './useShortcuts';

/**
 * The editor shell: header, media bin, preview, inspector, resizable timeline.
 * Panels collapse into drawers below their breakpoints; the timeline spans the bottom.
 */
export function EditorShell() {
  const project = useProjectStore((state) => state.project);
  const { openPicker } = useMediaLibrary();
  const [exportOpen, setExportOpen] = useState(false);
  const [cheatsheetOpen, setCheatsheetOpen] = useState(false);
  const [mediaOpen, setMediaOpen] = useState(false);
  const [inspectorOpen, setInspectorOpen] = useState(false);

  const desktopMedia = useMediaQuery('(min-width: 1024px)');
  const desktopInspector = useMediaQuery('(min-width: 1280px)');
  const shortViewport = useMediaQuery('(max-height: 760px)');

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
            defaultSize={268}
            min={224}
            max={380}
            storageKey="ezdit.panel.media"
            label="media panel"
            className="border-r border-line"
          >
            <MediaBin className="border-r-0" />
          </ResizablePanel>
        ) : null}

        <PreviewPane
          onImport={() => openPicker()}
          onOpenShortcuts={() => setCheatsheetOpen(true)}
        />

        {desktopInspector ? (
          <ResizablePanel
            side="right"
            defaultSize={296}
            min={252}
            max={430}
            storageKey="ezdit.panel.inspector"
            label="inspector"
            className="border-l border-line"
          >
            <Inspector className="border-l-0" />
          </ResizablePanel>
        ) : null}
      </div>

      <ResizablePanel
        side="bottom"
        defaultSize={shortViewport ? 232 : 288}
        min={164}
        max={560}
        storageKey="ezdit.panel.timeline"
        label="timeline"
        className="border-t border-line"
      >
        <Timeline />
      </ResizablePanel>

      <div className="hidden sm:block">
        <StatusBar onOpenCheatsheet={() => setCheatsheetOpen(true)} />
      </div>

      {!desktopMedia && mediaOpen ? (
        <div className="fixed inset-x-0 bottom-0 top-12 z-40 flex">
          <button
            type="button"
            aria-label="Close media panel"
            onClick={() => setMediaOpen(false)}
            className="absolute inset-0 animate-fade-in bg-black/55 backdrop-blur-sm"
          />
          <div className="relative h-full w-[min(86vw,300px)] animate-rise-in border-r border-line bg-surface shadow-[24px_0_60px_-30px_rgba(0,0,0,0.9)]">
            <MediaBin onClose={() => setMediaOpen(false)} />
          </div>
        </div>
      ) : null}

      {!desktopInspector && inspectorOpen ? (
        <div className="fixed inset-x-0 bottom-0 top-12 z-40 flex justify-end">
          <button
            type="button"
            aria-label="Close inspector"
            onClick={() => setInspectorOpen(false)}
            className="absolute inset-0 animate-fade-in bg-black/55 backdrop-blur-sm"
          />
          <div className="relative h-full w-[min(88vw,340px)] animate-rise-in border-l border-line bg-panel shadow-[-24px_0_60px_-30px_rgba(0,0,0,0.9)]">
            <Inspector onClose={() => setInspectorOpen(false)} />
          </div>
        </div>
      ) : null}

      <ExportDialog
        open={exportOpen}
        onOpenChange={setExportOpen}
        project={project}
        duration={projectDuration(project)}
      />
      <CheatsheetDialog open={cheatsheetOpen} onOpenChange={setCheatsheetOpen} />
    </div>
  );
}
