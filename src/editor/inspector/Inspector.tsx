import {
  AudioLines,
  Film,
  ImageIcon,
  type LucideIcon,
  Monitor,
  SlidersHorizontal,
  UserRound,
  X,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { timelineSelection, useTimelineSelection } from '@/editor/timeline';
import { formatTimecode } from '@/editor/timeline/timecode';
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
import { ProjectSection } from './sections/ProjectSection';
import { TransformSection } from './sections/TransformSection';
import { VideoSection } from './sections/VideoSection';
import { WebcamSection } from './sections/WebcamSection';
import { ZoomSection } from './sections/ZoomSection';
import { type FocusPointRequest, ZoomSegmentSection } from './sections/ZoomSegmentSection';

const KIND_ICON: Record<ClipKind, LucideIcon> = {
  screen: Monitor,
  webcam: UserRound,
  video: Film,
  image: ImageIcon,
  audio: AudioLines,
};

export interface InspectorProps {
  className?: string;
  onClose?: () => void;
  /** Selected zoom block in the timeline Effects lane (WS-5). */
  selectedZoomId?: string | null;
  onSelectZoom?: (id: string | null) => void;
  /** Selected caption (WS-8 / timeline caption lane). */
  selectedCaptionId?: string | null;
  onSelectCaption?: (id: string | null) => void;
  onGenerateCaptions?: () => void;
  /** Selected blur/redaction block in the Inspector section. */
  selectedBlurId?: string | null;
  onSelectBlur?: (id: string | null) => void;
  /** WS-6 hooks the preview reticle picker into this callback. */
  onRequestFocusPoint?: (request: FocusPointRequest) => void;
}

export function Inspector({
  className,
  onClose,
  selectedZoomId,
  onSelectZoom,
  selectedCaptionId,
  onSelectCaption,
  onGenerateCaptions,
  selectedBlurId,
  onSelectBlur,
  onRequestFocusPoint,
}: InspectorProps) {
  const project = useProjectStore((state) => state.project);
  const selectedClipId = useProjectStore((state) => state.selectedClipId);
  const selection = useTimelineSelection();
  const [tab, setTab] = useState<'clip' | 'project'>('clip');
  const scrollRef = useRef<HTMLDivElement>(null);

  const clip = selectedClipId ? findClip(project, selectedClipId) : undefined;
  const track = clip ? findTrackOfClip(project, clip.id) : undefined;
  const kindIcon = clip ? KIND_ICON[clip.kind] : null;
  const KindIcon = kindIcon;
  const timelineZoomId = selection?.type === 'zoom' ? selection.id : null;
  const timelineCaptionId = selection?.type === 'caption' ? selection.id : null;
  const zoomId = selectedZoomId === undefined ? timelineZoomId : selectedZoomId;
  const captionId = selectedCaptionId === undefined ? timelineCaptionId : selectedCaptionId;
  const segment = project.zooms?.find((candidate) => candidate.id === zoomId);

  useEffect(() => {
    setTab(selectedClipId ? 'clip' : 'project');
    scrollRef.current?.scrollTo({ top: 0 });
  }, [selectedClipId]);

  const selectZoom = (id: string | null) => {
    onSelectZoom?.(id);
    if (selectedZoomId === undefined) {
      timelineSelection.set(id ? { type: 'zoom', id } : null);
    }
    if (id) scrollRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const selectCaption = (id: string | null) => {
    onSelectCaption?.(id);
    if (selectedCaptionId === undefined) {
      timelineSelection.set(id ? { type: 'caption', id } : null);
    }
  };

  const isAudio = clip?.kind === 'audio';
  const isVisual = Boolean(clip) && !isAudio;
  const hasFades = clip?.kind === 'screen' || clip?.kind === 'webcam' || clip?.kind === 'video';
  const hasCursor = clip?.kind === 'screen' || clip?.kind === 'video';
  const hasAudio = Boolean(clip) && clip?.kind !== 'image';

  const activeTab = clip ? tab : 'project';

  return (
    <aside
      className={cn(
        'flex h-full min-h-0 w-full flex-col border-l border-line bg-surface/60',
        className,
      )}
      data-testid="inspector"
    >
      <header className="shrink-0 border-b border-line">
        <div className="flex h-11 items-center gap-2 px-4">
          <SlidersHorizontal className="size-3.5 text-ghost" />
          <h2 className="text-[11px] font-semibold uppercase tracking-[0.16em] text-muted">
            Inspector
          </h2>
          <span className="ml-auto rounded bg-white/[0.04] px-1.5 py-0.5 font-mono text-[9px] uppercase tracking-wider text-faint">
            {clip ? clip.kind : 'canvas'}
          </span>
          {onClose ? (
            <IconButton label="Close inspector" size="xs" onClick={onClose}>
              <X />
            </IconButton>
          ) : null}
        </div>
        {clip ? (
          <div className="px-3 pb-2">
            <Tabs
              aria-label="Inspector scope"
              value={activeTab}
              onValueChange={(value) => {
                setTab(value as 'clip' | 'project');
                scrollRef.current?.scrollTo({ top: 0 });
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
            <div className="flex items-center gap-2 border-b border-line/70 px-4 py-2.5">
              <span className="grid size-7 shrink-0 place-items-center rounded-md border border-line bg-black/30 text-muted">
                {KindIcon ? <KindIcon className="size-3.5" /> : null}
              </span>
              <div className="min-w-0 flex-1">
                <p className="truncate text-[11.5px] font-medium text-zinc-200">{clip.name}</p>
                <p className="truncate text-[9.5px] text-faint">
                  {track?.name ?? 'Track'} · {clip.duration.toFixed(2)}s
                </p>
              </div>
              <span className="shrink-0 font-mono text-[9.5px] tabular-nums text-faint">
                {formatTimecode(clip.start, true)}
              </span>
            </div>

            {segment ? (
              <ZoomSegmentSection
                project={project}
                clipId={clip.id}
                segment={segment}
                onRequestFocusPoint={onRequestFocusPoint}
              />
            ) : null}
            {isVisual ? <TransformSection clip={clip} project={project} /> : null}
            {isVisual ? <AppearanceSection clip={clip} /> : null}
            {isVisual ? (
              <ZoomSection
                clip={clip}
                project={project}
                selectedZoomId={zoomId}
                onSelectZoom={selectZoom}
              />
            ) : null}
            {hasCursor && clip ? <CursorSection clip={clip} /> : null}
            {clip.kind === 'webcam' ? <WebcamSection clip={clip} /> : null}
            {hasFades ? <VideoSection clip={clip} /> : null}
            {hasAudio ? <AudioSection clip={clip} /> : null}
          </>
        ) : (
          <>
            {segment ? (
              <ZoomSegmentSection
                project={project}
                clipId={clip?.id ?? ''}
                segment={segment}
                onRequestFocusPoint={onRequestFocusPoint}
              />
            ) : null}
            <ProjectSection project={project} />
            <BackgroundSection project={project} />
            <BlurSection project={project} selectedId={selectedBlurId} onSelect={onSelectBlur} />
            <CaptionsSection
              project={project}
              selectedCaptionId={captionId}
              onSelectCaption={selectCaption}
              onGenerateCaptions={onGenerateCaptions}
            />
          </>
        )}

        <p className="px-4 py-3 text-[9.5px] leading-relaxed text-ghost">
          {activeTab === 'clip' && clip
            ? 'Edits are undoable. Drag any numeric value to scrub it.'
            : 'Media stays on this device. Nothing is uploaded, ever.'}
        </p>
      </div>
    </aside>
  );
}
