import {
  AudioLines,
  ChevronRight,
  Film,
  ImageIcon,
  type LucideIcon,
  Monitor,
  PanelRightClose,
  SlidersHorizontal,
  UserRound,
  X,
} from 'lucide-react';
import { type ReactNode, useEffect, useId, useRef, useState } from 'react';
import { timelineSelection, useTimelineSelection } from '@/editor/timeline';
import { useProjectStore } from '@/state/projectStore';
import { type ClipKind, findClip, findTrackOfClip } from '@/state/schema';
import { Collapse, IconButton, Tabs } from '@/ui';
import { cn } from '@/ui/cn';
import { AppearanceSection } from './sections/AppearanceSection';
import { AudioSection } from './sections/AudioSection';
import { BackgroundSection } from './sections/BackgroundSection';
import { BlurSection } from './sections/BlurSection';
import { CaptionsSection } from './sections/CaptionsSection';
import { CursorSection } from './sections/CursorSection';
import { KeysSection } from './sections/KeysSection';
import { ProjectSection } from './sections/ProjectSection';
import { TransformSection } from './sections/TransformSection';
import { VideoSection } from './sections/VideoSection';
import { WebcamSection } from './sections/WebcamSection';
import { ZoomSection } from './sections/ZoomSection';
import { ZoomSegmentSection } from './sections/ZoomSegmentSection';

const KIND_ICON: Record<ClipKind, LucideIcon> = {
  screen: Monitor,
  webcam: UserRound,
  video: Film,
  image: ImageIcon,
  audio: AudioLines,
};

/** One disclosure for the controls a clip kind rarely needs. */
function AdvancedGroup({ children, count }: { children: ReactNode; count: number }) {
  const [open, setOpen] = useState(false);
  const id = useId();

  return (
    <section className="[contain:layout_paint]">
      <div className="border-b border-line">
        <button
          type="button"
          aria-expanded={open}
          aria-controls={id}
          onClick={() => setOpen((value) => !value)}
          className="group flex h-9 w-full items-center gap-2 px-4 text-left outline-none transition-colors hover:bg-white/[0.025] focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-inset"
        >
          <ChevronRight
            className={cn(
              'size-3 shrink-0 text-ghost transition-transform duration-200 ease-[var(--ease-out)] group-hover:text-muted motion-reduce:transition-none',
              open && 'rotate-90',
            )}
          />
          <span className="truncate text-[10px] font-semibold uppercase leading-3 tracking-[0.08em] text-faint transition-colors group-hover:text-muted">
            Advanced
          </span>
          <span className="ml-auto rounded-xs bg-white/5 px-1 font-mono text-[10px] tabular-nums leading-4 text-faint">
            {count}
          </span>
        </button>
      </div>
      <Collapse open={open} id={id}>
        {children}
      </Collapse>
    </section>
  );
}

export interface InspectorProps {
  className?: string;
  onClose?: () => void;
  onCollapse?: () => void;
  /** Selected zoom block in the timeline Effects lane. */
  selectedZoomId?: string | null;
  onSelectZoom?: (id: string | null) => void;
  /** Selected caption in the timeline caption lane. */
  selectedCaptionId?: string | null;
  onSelectCaption?: (id: string | null) => void;
  onGenerateCaptions?: () => void;
  /** Selected blur/redaction block in the Inspector section. */
  selectedBlurId?: string | null;
  onSelectBlur?: (id: string | null) => void;
  /** Selected keystroke block in the timeline Keys lane. */
  selectedKeystrokeId?: string | null;
}

export function Inspector({
  className,
  onClose,
  onCollapse,
  selectedZoomId,
  onSelectZoom,
  selectedCaptionId,
  onSelectCaption,
  onGenerateCaptions,
  selectedBlurId,
  onSelectBlur,
  selectedKeystrokeId,
}: InspectorProps) {
  const project = useProjectStore((state) => state.project);
  const selectedClipId = useProjectStore((state) => state.selectedClipId);
  const selection = useTimelineSelection();
  const [tab, setTab] = useState<'clip' | 'project'>('clip');
  const scrollRef = useRef<HTMLDivElement>(null);

  const clip = selectedClipId ? findClip(project, selectedClipId) : undefined;
  const track = clip ? findTrackOfClip(project, clip.id) : undefined;
  const KindIcon = clip ? KIND_ICON[clip.kind] : null;
  const timelineZoomId = selection?.type === 'zoom' ? selection.id : null;
  const timelineCaptionId = selection?.type === 'caption' ? selection.id : null;
  const timelineKeyId = selection?.type === 'keystroke' ? selection.id : null;
  const zoomId = selectedZoomId === undefined ? timelineZoomId : selectedZoomId;
  const captionId = selectedCaptionId === undefined ? timelineCaptionId : selectedCaptionId;
  const keystrokeId = selectedKeystrokeId === undefined ? timelineKeyId : selectedKeystrokeId;
  const segment = project.zooms?.find((candidate) => candidate.id === zoomId);

  const scrollToTop = (smooth = false) => {
    const node = scrollRef.current;
    if (!node) return;
    const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    node.scrollTo({ top: 0, behavior: smooth && !reduceMotion ? 'smooth' : 'auto' });
  };

  useEffect(() => {
    setTab(selectedClipId ? 'clip' : 'project');
    scrollRef.current?.scrollTo({ top: 0 });
  }, [selectedClipId]);

  // A zoom block opens at the top; captions live at the bottom of the project
  // tab, so bring the section into view when either is selected in a lane.
  useEffect(() => {
    if (zoomId) scrollRef.current?.scrollTo({ top: 0 });
  }, [zoomId]);

  useEffect(() => {
    if (!captionId) return;
    const node = scrollRef.current;
    if (!node) return;
    const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const frame = requestAnimationFrame(() =>
      node.scrollTo({ top: node.scrollHeight, behavior: reduceMotion ? 'auto' : 'smooth' }),
    );
    return () => cancelAnimationFrame(frame);
  }, [captionId]);

  const selectZoom = (id: string | null) => {
    onSelectZoom?.(id);
    if (selectedZoomId === undefined) {
      timelineSelection.set(id ? { type: 'zoom', id } : null);
    }
    if (id) scrollToTop(true);
  };

  const selectCaption = (id: string | null) => {
    onSelectCaption?.(id);
    if (selectedCaptionId === undefined) {
      timelineSelection.set(id ? { type: 'caption', id } : null);
    }
  };

  const isVisual = Boolean(clip) && clip?.kind !== 'audio';
  const activeTab = clip ? tab : 'project';
  const scope = clip ? clip.kind : segment ? 'zoom' : captionId ? 'caption' : 'canvas';

  const primarySection =
    clip?.kind === 'screen' ? (
      <CursorSection key={`${clip.id}-cursor`} clip={clip} />
    ) : clip?.kind === 'webcam' ? (
      <WebcamSection key={`${clip.id}-webcam`} clip={clip} fps={project.canvas.fps} />
    ) : clip?.kind === 'video' ? (
      <VideoSection key={`${clip.id}-fades`} clip={clip} />
    ) : clip?.kind === 'image' ? (
      <AppearanceSection key={`${clip.id}-appearance`} clip={clip} />
    ) : clip?.kind === 'audio' ? (
      <AudioSection key={`${clip.id}-audio`} clip={clip} />
    ) : null;

  const advancedSections: ReactNode[] = [];
  if (clip) {
    if (clip.kind === 'screen') {
      advancedSections.push(
        <AppearanceSection key={`${clip.id}-appearance`} clip={clip} defaultOpen={false} />,
        <ZoomSection
          key={`${clip.id}-zoom`}
          clip={clip}
          project={project}
          selectedZoomId={zoomId}
          onSelectZoom={selectZoom}
          defaultOpen={false}
        />,
        <VideoSection key={`${clip.id}-fades`} clip={clip} defaultOpen={false} />,
        <AudioSection key={`${clip.id}-audio`} clip={clip} defaultOpen={false} />,
      );
    } else if (clip.kind === 'webcam') {
      advancedSections.push(
        <AppearanceSection key={`${clip.id}-appearance`} clip={clip} defaultOpen={false} />,
        <ZoomSection
          key={`${clip.id}-zoom`}
          clip={clip}
          project={project}
          selectedZoomId={zoomId}
          onSelectZoom={selectZoom}
          defaultOpen={false}
        />,
        <VideoSection key={`${clip.id}-fades`} clip={clip} defaultOpen={false} />,
        <AudioSection key={`${clip.id}-audio`} clip={clip} defaultOpen={false} />,
      );
    } else if (clip.kind === 'video') {
      advancedSections.push(
        <AppearanceSection key={`${clip.id}-appearance`} clip={clip} defaultOpen={false} />,
        <CursorSection key={`${clip.id}-cursor`} clip={clip} defaultOpen={false} />,
        <ZoomSection
          key={`${clip.id}-zoom`}
          clip={clip}
          project={project}
          selectedZoomId={zoomId}
          onSelectZoom={selectZoom}
          defaultOpen={false}
        />,
        <AudioSection key={`${clip.id}-audio`} clip={clip} defaultOpen={false} />,
      );
    } else if (clip.kind === 'image') {
      advancedSections.push(
        <ZoomSection
          key={`${clip.id}-zoom`}
          clip={clip}
          project={project}
          selectedZoomId={zoomId}
          onSelectZoom={selectZoom}
          defaultOpen={false}
        />,
      );
    }
  }

  return (
    <aside
      className={cn('flex h-full min-h-0 w-full flex-col border-l border-line bg-panel', className)}
      data-testid="inspector"
    >
      <header className="shrink-0 border-b border-line">
        <div className="flex h-11 items-center gap-2 px-4">
          <SlidersHorizontal className="size-3.5 shrink-0 text-ghost" />
          <h2 className="text-[10px] font-semibold uppercase leading-3 tracking-[0.08em] text-faint">
            Inspector
          </h2>
          <div className="ml-auto flex min-w-0 items-center gap-1">
            <span className="inline-flex max-w-[96px] shrink-0 items-center truncate rounded-xs border border-line-strong px-1.5 font-mono text-[10px] uppercase tracking-[0.08em] text-faint">
              {scope}
            </span>
            {onCollapse ? (
              <IconButton
                label="Collapse inspector"
                tooltip="Collapse inspector"
                size="xs"
                className="-mr-2 text-faint hover:text-ink"
                onClick={onCollapse}
              >
                <PanelRightClose />
              </IconButton>
            ) : null}
            {onClose ? (
              <IconButton
                label="Close inspector"
                size="xs"
                className="-mr-2 text-faint hover:text-ink"
                onClick={onClose}
              >
                <X />
              </IconButton>
            ) : null}
          </div>
        </div>
        {clip ? (
          <div className="px-4 pb-2">
            <Tabs
              aria-label="Inspector scope"
              variant="underline"
              className="w-full [&>button]:flex-1 [&>button]:justify-center"
              value={activeTab}
              onValueChange={(value) => {
                setTab(value as 'clip' | 'project');
                scrollToTop();
              }}
              items={[
                { value: 'clip', label: 'Clip' },
                { value: 'project', label: 'Project' },
              ]}
            />
          </div>
        ) : null}
      </header>

      <div ref={scrollRef} className="min-h-0 flex-1 overflow-y-auto">
        {activeTab === 'clip' && clip ? (
          <>
            <div className="flex items-center gap-2.5 border-b border-line px-4 py-2.5">
              <span className="grid size-8 shrink-0 place-items-center rounded-sm border border-line-strong bg-panel-raised text-muted [&_svg]:size-4">
                {KindIcon ? <KindIcon /> : null}
              </span>
              <div className="min-w-0 flex-1">
                <p className="truncate text-xs font-medium leading-4 text-ink">{clip.name}</p>
                <p className="truncate text-[10.5px] leading-4 text-faint">
                  {track?.name ?? 'Track'} · {clip.duration.toFixed(2)}s
                </p>
              </div>
            </div>

            {segment ? <ZoomSegmentSection project={project} segment={segment} /> : null}
            {isVisual ? (
              <TransformSection key={`${clip.id}-transform`} clip={clip} project={project} />
            ) : null}
            {primarySection}
            {clip && clip.kind === 'screen' && clip.mediaId ? (
              <KeysSection
                key={`${clip.id}-keys`}
                project={project}
                clip={clip}
                selectedKeystrokeId={keystrokeId}
                defaultOpen
              />
            ) : null}
            {advancedSections.length > 0 ? (
              <AdvancedGroup key={`${clip.id}-advanced`} count={advancedSections.length}>
                {advancedSections}
              </AdvancedGroup>
            ) : null}
          </>
        ) : (
          <>
            {segment ? <ZoomSegmentSection project={project} segment={segment} /> : null}
            <ProjectSection project={project} />
            <KeysSection
              project={project}
              selectedKeystrokeId={keystrokeId}
              defaultOpen={Boolean(keystrokeId)}
            />
            <BackgroundSection project={project} defaultOpen={false} />
            <AdvancedGroup key="project-advanced" count={captionId ? 1 : 2}>
              <BlurSection
                project={project}
                selectedId={selectedBlurId}
                onSelect={onSelectBlur}
                defaultOpen={false}
              />
              {captionId ? null : (
                <CaptionsSection
                  project={project}
                  selectedCaptionId={captionId}
                  onSelectCaption={selectCaption}
                  onGenerateCaptions={onGenerateCaptions}
                  defaultOpen={false}
                />
              )}
            </AdvancedGroup>
            {captionId ? (
              <CaptionsSection
                project={project}
                selectedCaptionId={captionId}
                onSelectCaption={selectCaption}
                onGenerateCaptions={onGenerateCaptions}
              />
            ) : null}
          </>
        )}
      </div>
    </aside>
  );
}
