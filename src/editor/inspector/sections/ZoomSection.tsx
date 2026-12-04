import { Layers, Plus, Sparkles, Trash2, ZoomIn } from 'lucide-react';
import { useEffect, useRef } from 'react';
import { formatTimecode } from '@/editor/timeline/timecode';
import { useProjectStore } from '@/state/projectStore';
import type { Clip, Keyframe, Project } from '@/state/schema';
import { transport } from '@/state/transport';
import { Button, IconButton, NumberScrub } from '@/ui';
import { cn } from '@/ui/cn';
import { EmptyHint, InspectorLabel, InspectorSection, SectionNote } from '../InspectorSection';
import { createZoomSegment } from '../zoomSegments';

function PlayheadTime({ fps }: { fps: number }) {
  const ref = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const update = () => {
      if (ref.current) ref.current.textContent = formatTimecode(transport.time, fps);
    };
    update();
    return transport.subscribe(update);
  }, [fps]);
  return (
    <span ref={ref} className="font-mono text-[10.5px] tabular-nums text-faint">
      00:00:00:00
    </span>
  );
}

interface ZoomSectionProps {
  clip: Clip;
  project: Project;
  selectedZoomId: string | null;
  onSelectZoom: (id: string | null) => void;
}

export function ZoomSection({ clip, project, selectedZoomId, onSelectZoom }: ZoomSectionProps) {
  const updateClip = useProjectStore((state) => state.updateClip);
  const setProjectZooms = useProjectStore((state) => state.setProjectZooms);
  const keyframes = [...(clip.keyframes.scale ?? [])].sort((a, b) => a.time - b.time);
  const segments = project.zooms ?? [];

  const write = (next: Keyframe[]) =>
    updateClip(clip.id, {
      keyframes: { ...clip.keyframes, scale: [...next].sort((a, b) => a.time - b.time) },
    });

  const addKeyframe = () => {
    const time = Math.round(transport.time * 100) / 100;
    const value = clip.transform.scale > 1 ? clip.transform.scale : 1.5;
    write([
      ...keyframes.filter((frame) => Math.abs(frame.time - time) > 0.05),
      { time, value, easing: 'easeInOut' },
    ]);
  };

  const updateValue = (time: number, value: number) => {
    write(
      keyframes.map((frame) =>
        frame.time === time ? { ...frame, value, easing: 'easeInOut' } : frame,
      ),
    );
  };

  const addSegment = () => {
    const segment = createZoomSegment(transport.time, 2.5, 1.5);
    setProjectZooms([...segments, segment]);
    onSelectZoom(segment.id);
  };

  return (
    <InspectorSection
      title="Zoom"
      icon={ZoomIn}
      badge={
        keyframes.length + segments.length > 0 ? (
          <span className="rounded-xs bg-accent-soft px-1.5 py-0.5 font-mono text-[10px] leading-none text-accent">
            {keyframes.length + segments.length}
          </span>
        ) : null
      }
      actions={
        <IconButton
          label="Add zoom keyframe"
          tooltip="Add keyframe at playhead"
          size="xs"
          onClick={addKeyframe}
        >
          <Plus />
        </IconButton>
      }
    >
      <div className="flex h-7 items-center justify-between text-[10.5px] text-faint">
        <span>Playhead</span>
        <PlayheadTime fps={project.canvas.fps} />
      </div>

      <div className="space-y-1.5">
        <div className="flex items-center gap-1.5">
          <Layers className="size-3.5 text-ghost" />
          <InspectorLabel>Segments</InspectorLabel>
          <span className="ml-auto font-mono text-[10px] text-faint">{segments.length}</span>
        </div>
        {segments.length === 0 ? (
          <EmptyHint>
            Zoom blocks live in the timeline Effects lane. Add one here to start.
          </EmptyHint>
        ) : (
          <div className="space-y-1">
            {segments.map((segment) => (
              <button
                key={segment.id}
                type="button"
                aria-pressed={segment.id === selectedZoomId}
                onClick={() => onSelectZoom(segment.id === selectedZoomId ? null : segment.id)}
                className={cn(
                  'flex h-7 w-full items-center gap-2 rounded-sm border px-2 text-left outline-none transition-colors duration-[140ms] focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2 focus-visible:ring-offset-panel',
                  segment.id === selectedZoomId
                    ? 'border-accent/50 bg-accent-soft'
                    : 'border-line bg-sunken hover:border-line-strong',
                )}
              >
                <span className="font-mono text-[10px] tabular-nums text-faint">
                  {formatTimecode(segment.start, project.canvas.fps)}
                </span>
                <span className="ml-auto font-mono text-[10.5px] text-accent">
                  ×{segment.scale.toFixed(2)}
                </span>
              </button>
            ))}
          </div>
        )}
        <Button
          variant="subtle"
          size="sm"
          className="w-full"
          onClick={addSegment}
          leading={<Plus className="size-3.5" />}
        >
          Add segment here
        </Button>
      </div>

      <div className="space-y-1.5 border-t border-line pt-3">
        <div className="flex items-center">
          <InspectorLabel>Keyframes</InspectorLabel>
          <span className="ml-auto font-mono text-[10px] text-faint">{keyframes.length}</span>
        </div>
        {keyframes.length === 0 ? (
          <EmptyHint>Optional fine-grained scale keys while editing.</EmptyHint>
        ) : (
          <div className="max-h-40 space-y-1 overflow-y-auto pr-0.5">
            {keyframes.map((frame) => (
              <div
                key={frame.time}
                className="flex h-7 items-center gap-1.5 rounded-sm border border-line bg-sunken pl-2 pr-0.5"
              >
                <button
                  type="button"
                  onClick={() => transport.seek(frame.time)}
                  className="shrink-0 rounded-xs font-mono text-[10px] tabular-nums text-muted outline-none transition-colors hover:text-accent focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-1 focus-visible:ring-offset-sunken"
                  title="Seek to keyframe"
                >
                  {formatTimecode(frame.time, project.canvas.fps)}
                </button>
                <div className="ml-auto w-[64px] shrink-0">
                  <NumberScrub
                    value={Math.round(frame.value * 100)}
                    min={100}
                    max={500}
                    step={5}
                    suffix="%"
                    aria-label={`Zoom at ${formatTimecode(frame.time, project.canvas.fps)}`}
                    onValueChange={(value) => updateValue(frame.time, value / 100)}
                  />
                </div>
                <IconButton
                  label="Delete keyframe"
                  tooltip={false}
                  size="xs"
                  variant="ghost"
                  className="size-7 text-ghost hover:text-danger-ink"
                  onClick={() =>
                    write(keyframes.filter((candidate) => candidate.time !== frame.time))
                  }
                >
                  <Trash2 />
                </IconButton>
              </div>
            ))}
          </div>
        )}
        <Button
          variant="ghost"
          size="sm"
          className="w-full"
          onClick={addKeyframe}
          leading={<Plus className="size-3.5" />}
        >
          Add keyframe here
        </Button>
      </div>

      <Button
        variant="ghost"
        size="sm"
        className="w-full"
        disabled
        leading={<Sparkles className="size-3.5" />}
        trailing={
          <span className="ml-auto rounded-xs border border-line-strong px-1 py-0.5 font-mono text-[10px] uppercase tracking-[0.08em] text-faint">
            WS-7
          </span>
        }
      >
        Auto-zoom from clicks
      </Button>
      <SectionNote>
        Segments carry focus and spotlight; keyframes are a fine-tuning layer. Auto-zoom reads the
        recorder's pointer telemetry once that workflow lands.
      </SectionNote>
    </InspectorSection>
  );
}
