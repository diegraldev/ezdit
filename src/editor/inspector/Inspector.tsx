import {
  AudioLines,
  Film,
  ImageIcon,
  type LucideIcon,
  Monitor,
  PanelRightClose,
  SlidersHorizontal,
  UserRound,
  X,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { timelineSelection, useTimelineSelection } from '@/editor/timeline';
import { useProjectStore } from '@/state/projectStore';
import { type ClipKind, findClip, findTrackOfClip } from '@/state/schema';
import { IconButton, Tabs } from '@/ui';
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

type ClipGroup = 'transform' | 'look' | 'camera' | 'keys' | 'audio';
type ProjectGroup = 'canvas' | 'look' | 'captions' | 'keys' | 'effects';

interface GroupItem<T extends string> {
  value: T;
  label: string;
}

const CLIP_GROUPS: Record<ClipKind, GroupItem<ClipGroup>[]> = {
  screen: [
    { value: 'transform', label: 'Transform' },
    { value: 'look', label: 'Look' },
    { value: 'camera', label: 'Camera' },
    { value: 'keys', label: 'Keys' },
    { value: 'audio', label: 'Audio' },
  ],
  webcam: [
    { value: 'transform', label: 'Transform' },
    { value: 'look', label: 'Look' },
    { value: 'camera', label: 'Camera' },
    { value: 'audio', label: 'Audio' },
  ],
  video: [
    { value: 'transform', label: 'Transform' },
    { value: 'look', label: 'Look' },
    { value: 'camera', label: 'Camera' },
    { value: 'audio', label: 'Audio' },
  ],
  image: [
    { value: 'transform', label: 'Transform' },
    { value: 'look', label: 'Look' },
    { value: 'camera', label: 'Camera' },
    { value: 'audio', label: 'Audio' },
  ],
  audio: [{ value: 'audio', label: 'Audio' }],
};

const PROJECT_GROUPS: GroupItem<ProjectGroup>[] = [
  { value: 'canvas', label: 'Canvas' },
  { value: 'look', label: 'Look' },
  { value: 'captions', label: 'Captions' },
  { value: 'keys', label: 'Keys' },
  { value: 'effects', label: 'Effects' },
];

function defaultClipGroup(kind: ClipKind): ClipGroup {
  return kind === 'audio' ? 'audio' : 'transform';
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
  const [clipGroup, setClipGroup] = useState<ClipGroup>('transform');
  const [projectGroup, setProjectGroup] = useState<ProjectGroup>('canvas');
  const scrollRef = useRef<HTMLDivElement>(null);

  const clip = selectedClipId ? findClip(project, selectedClipId) : undefined;
  const clipKind = clip?.kind;
  const track = clip ? findTrackOfClip(project, clip.id) : undefined;
  const KindIcon = clip ? KIND_ICON[clip.kind] : null;
  const timelineZoomId = selection?.type === 'zoom' ? selection.id : null;
  const timelineCaptionId = selection?.type === 'caption' ? selection.id : null;
  const timelineKeyId = selection?.type === 'keystroke' ? selection.id : null;
  const zoomId = selectedZoomId === undefined ? timelineZoomId : selectedZoomId;
  const captionId = selectedCaptionId === undefined ? timelineCaptionId : selectedCaptionId;
  const keystrokeId = selectedKeystrokeId === undefined ? timelineKeyId : selectedKeystrokeId;
  const segment = project.zooms?.find((candidate) => candidate.id === zoomId);
  const isVisual = Boolean(clip) && clip?.kind !== 'audio';

  const scrollToTop = (smooth = false) => {
    const node = scrollRef.current;
    if (!node) return;
    const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    node.scrollTo({ top: 0, behavior: smooth && !reduceMotion ? 'smooth' : 'auto' });
  };

  useEffect(() => {
    setTab(selectedClipId ? 'clip' : 'project');
    if (clipKind) setClipGroup(defaultClipGroup(clipKind));
    scrollRef.current?.scrollTo({ top: 0 });
  }, [selectedClipId, clipKind]);

  // A zoom block opens its editor in the project Effects group; a caption opens the caption
  // group. Both are timeline selections, so the clip tab is not the useful context there.
  useEffect(() => {
    if (!zoomId || selectedClipId) return;
    setTab('project');
    setProjectGroup('effects');
    scrollRef.current?.scrollTo({ top: 0 });
  }, [zoomId, selectedClipId]);

  useEffect(() => {
    if (!captionId) return;
    setTab('project');
    setProjectGroup('captions');
    const node = scrollRef.current;
    if (!node) return;
    const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const frame = requestAnimationFrame(() =>
      node.scrollTo({ top: node.scrollHeight, behavior: reduceMotion ? 'auto' : 'smooth' }),
    );
    return () => cancelAnimationFrame(frame);
  }, [captionId]);

  useEffect(() => {
    if (!selectedBlurId) return;
    setTab('project');
    setProjectGroup('effects');
  }, [selectedBlurId]);

  // A keystroke block is edited from the project Keys group (the clip tab is not the context).
  useEffect(() => {
    if (!keystrokeId) return;
    setTab('project');
    setProjectGroup('keys');
    scrollRef.current?.scrollTo({ top: 0 });
  }, [keystrokeId]);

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

  const activeTab = clip ? tab : 'project';
  const scope = clip ? clip.kind : segment ? 'zoom' : captionId ? 'caption' : 'canvas';
  const groups: GroupItem<string>[] =
    activeTab === 'clip' && clip ? CLIP_GROUPS[clip.kind] : PROJECT_GROUPS;
  const desiredGroup = activeTab === 'clip' && clip ? clipGroup : projectGroup;
  const activeGroup = groups.some((group) => group.value === desiredGroup)
    ? desiredGroup
    : (groups[0]?.value ?? 'project');

  const selectGroup = (value: string) => {
    if (activeTab === 'clip' && clip) setClipGroup(value as ClipGroup);
    else setProjectGroup(value as ProjectGroup);
    scrollToTop();
  };

  const renderClipGroup = () => {
    if (!clip) return null;
    if (clipGroup === 'transform') {
      return <TransformSection key={`${clip.id}-transform`} clip={clip} project={project} />;
    }
    if (clipGroup === 'look') {
      return (
        <>
          {clip.kind === 'webcam' ? (
            <>
              <WebcamSection
                key={`${clip.id}-webcam`}
                clip={clip}
                fps={project.canvas.fps}
                defaultOpen
              />
              <AppearanceSection
                key={`${clip.id}-appearance`}
                clip={clip}
                defaultOpen={false}
                showShadow={false}
              />
            </>
          ) : (
            <AppearanceSection key={`${clip.id}-appearance`} clip={clip} defaultOpen />
          )}
          {isVisual ? (
            <VideoSection key={`${clip.id}-fades`} clip={clip} defaultOpen={false} />
          ) : null}
        </>
      );
    }
    if (clipGroup === 'camera') {
      return (
        <>
          {segment ? <ZoomSegmentSection project={project} segment={segment} /> : null}
          {clip.kind === 'screen' || clip.kind === 'video' ? (
            <CursorSection key={`${clip.id}-cursor`} clip={clip} defaultOpen />
          ) : null}
          <ZoomSection
            key={`${clip.id}-zoom`}
            clip={clip}
            project={project}
            selectedZoomId={zoomId}
            onSelectZoom={selectZoom}
            defaultOpen={clip.kind !== 'screen' && clip.kind !== 'video'}
          />
        </>
      );
    }
    if (clipGroup === 'keys') {
      return (
        <KeysSection
          key={`${clip.id}-keys`}
          project={project}
          clip={clip}
          selectedKeystrokeId={keystrokeId}
          defaultOpen
        />
      );
    }
    return <AudioSection key={`${clip.id}-audio`} clip={clip} defaultOpen />;
  };

  const renderProjectGroup = () => {
    if (projectGroup === 'canvas') return <ProjectSection project={project} />;
    if (projectGroup === 'look') return <BackgroundSection project={project} />;
    if (projectGroup === 'captions') {
      return (
        <CaptionsSection
          project={project}
          selectedCaptionId={captionId}
          onSelectCaption={selectCaption}
          onGenerateCaptions={onGenerateCaptions}
        />
      );
    }
    if (projectGroup === 'keys') {
      return <KeysSection project={project} selectedKeystrokeId={keystrokeId} defaultOpen />;
    }
    return (
      <BlurSection
        project={project}
        selectedId={selectedBlurId}
        onSelect={onSelectBlur}
        defaultOpen
      />
    );
  };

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
        <div className="px-4 pb-2">
          <Tabs
            aria-label="Inspector section"
            variant="segmented"
            className="w-full overflow-x-auto [&>button]:flex-none [&>button]:px-1.5"
            value={activeGroup}
            onValueChange={selectGroup}
            items={groups}
          />
        </div>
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
            {renderClipGroup()}
          </>
        ) : (
          <>
            {segment ? <ZoomSegmentSection project={project} segment={segment} /> : null}
            {renderProjectGroup()}
          </>
        )}
      </div>
    </aside>
  );
}
