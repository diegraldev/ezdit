import { Crosshair, Trash2, ZoomIn } from 'lucide-react';
import { formatTimecode } from '@/editor/timeline/timecode';
import { useProjectStore } from '@/state/projectStore';
import type { Project, ZoomSegment } from '@/state/schema';
import { Button, IconButton, NumberScrub, Slider, Tabs, Toggle } from '@/ui';
import { InspectorLabel, InspectorSection, SectionNote } from '../InspectorSection';
import {
  DEFAULT_SPOTLIGHT,
  updateZoomSegment,
  ZOOM_EASES,
  ZOOM_MAX,
  ZOOM_MIN,
} from '../zoomSegments';

export interface FocusPointRequest {
  clipId: string;
  segmentId: string;
  /** Normalized 0..1 project coordinates. */
  point: { x: number; y: number };
  onPick: (point: { x: number; y: number }) => void;
}

interface ZoomSegmentSectionProps {
  project: Project;
  clipId: string;
  segment: ZoomSegment;
  onRequestFocusPoint?: (request: FocusPointRequest) => void;
}

export function ZoomSegmentSection({
  project,
  clipId,
  segment,
  onRequestFocusPoint,
}: ZoomSegmentSectionProps) {
  const setProjectZooms = useProjectStore((state) => state.setProjectZooms);
  const spotlight = segment.spotlight ?? DEFAULT_SPOTLIGHT;

  const patch = (next: Parameters<typeof updateZoomSegment>[2]) =>
    setProjectZooms(updateZoomSegment(project.zooms, segment.id, next));

  const remove = () =>
    setProjectZooms((project.zooms ?? []).filter((candidate) => candidate.id !== segment.id));

  return (
    <InspectorSection
      title="Zoom segment"
      icon={ZoomIn}
      badge={
        <span className="rounded-xs bg-accent-soft px-1.5 py-0.5 font-mono text-[10px] leading-none text-accent">
          ×{segment.scale.toFixed(2)}
        </span>
      }
      actions={
        <IconButton
          label="Delete zoom segment"
          tooltip="Delete segment"
          size="xs"
          className="text-ghost hover:text-danger-ink"
          onClick={remove}
        >
          <Trash2 />
        </IconButton>
      }
    >
      <div className="flex h-7 items-center justify-between rounded-sm border border-line bg-sunken px-2 text-[10.5px]">
        <span className="text-faint">Range</span>
        <span className="font-mono tabular-nums text-muted">
          {formatTimecode(segment.start, project.canvas.fps)} →{' '}
          {formatTimecode(segment.end, project.canvas.fps)}
        </span>
      </div>

      <Slider
        label="Zoom"
        value={Math.round(segment.scale * 100)}
        min={ZOOM_MIN * 100}
        max={ZOOM_MAX * 100}
        step={5}
        suffix="%"
        onValueChange={(value) => patch({ scale: value / 100 })}
      />

      <div className="space-y-1.5">
        <InspectorLabel>Focus</InspectorLabel>
        <Tabs
          aria-label="Zoom focus mode"
          value={segment.focus.mode}
          onValueChange={(value) =>
            patch({
              focus: {
                mode: value as ZoomSegment['focus']['mode'],
                x: segment.focus.x,
                y: segment.focus.y,
              },
            })
          }
          items={[
            { value: 'auto', label: 'Follow cursor' },
            { value: 'fixed', label: 'Fixed point' },
          ]}
        />
      </div>

      {segment.focus.mode === 'auto' ? (
        <SectionNote badge="WS-7">
          Follows pointer telemetry, smoothed with a distance-adaptive filter.
        </SectionNote>
      ) : (
        <div className="space-y-2">
          <div className="relative h-16 overflow-hidden rounded-sm border border-line bg-sunken">
            <span className="absolute inset-y-0 left-1/2 w-px bg-line" />
            <span className="absolute inset-x-0 top-1/2 h-px bg-line" />
            <span className="absolute inset-y-2 left-2 w-px bg-line" />
            <span className="absolute inset-y-2 right-2 w-px bg-line" />
            <span className="absolute inset-x-2 top-2 h-px bg-line" />
            <span className="absolute inset-x-2 bottom-2 h-px bg-line" />
            <span
              className="absolute size-3 -translate-x-1/2 -translate-y-1/2 rounded-full border border-accent bg-accent-soft"
              style={{
                left: `${segment.focus.x * 100}%`,
                top: `${segment.focus.y * 100}%`,
              }}
            />
          </div>
          <Button
            variant="subtle"
            size="sm"
            className="w-full"
            disabled={!onRequestFocusPoint}
            onClick={() =>
              onRequestFocusPoint?.({
                clipId,
                segmentId: segment.id,
                point: segment.focus,
                onPick: (point) => patch({ focus: { ...segment.focus, ...point } }),
              })
            }
            leading={<Crosshair className="size-3.5" />}
          >
            Pick point on preview
          </Button>
          <div className="grid grid-cols-2 gap-2">
            <NumberScrub
              label="Focus X"
              value={Math.round(segment.focus.x * 100)}
              min={0}
              max={100}
              step={1}
              suffix="%"
              onValueChange={(value) => patch({ focus: { ...segment.focus, x: value / 100 } })}
            />
            <NumberScrub
              label="Focus Y"
              value={Math.round(segment.focus.y * 100)}
              min={0}
              max={100}
              step={1}
              suffix="%"
              onValueChange={(value) => patch({ focus: { ...segment.focus, y: value / 100 } })}
            />
          </div>
          {!onRequestFocusPoint ? (
            <SectionNote badge="WS-6">
              The preview reticle is built by the interaction workstream. Numeric focus works now.
            </SectionNote>
          ) : null}
        </div>
      )}

      <div className="space-y-1.5">
        <InspectorLabel>Ease</InspectorLabel>
        <Tabs
          aria-label="Zoom easing"
          value={segment.ease ?? 'spring'}
          onValueChange={(value) => patch({ ease: value as ZoomSegment['ease'] })}
          items={ZOOM_EASES.map((ease) => ({ value: ease.id, label: ease.label }))}
        />
      </div>

      <div className="space-y-2.5 border-t border-line pt-3">
        <Toggle
          label="Spotlight"
          description="Dim the rest of the frame while zoomed."
          checked={spotlight.enabled}
          onCheckedChange={(enabled) => patch({ spotlight: { ...spotlight, enabled } })}
        />
        <Slider
          label="Dim"
          value={Math.round(spotlight.dim * 100)}
          min={0}
          max={100}
          step={1}
          suffix="%"
          disabled={!spotlight.enabled}
          onValueChange={(value) => patch({ spotlight: { ...spotlight, dim: value / 100 } })}
        />
        <Slider
          label="Radius"
          value={Math.round(spotlight.radius * 100)}
          min={5}
          max={90}
          step={1}
          suffix="%"
          disabled={!spotlight.enabled}
          onValueChange={(value) => patch({ spotlight: { ...spotlight, radius: value / 100 } })}
        />
        <Slider
          label="Feather"
          value={Math.round(spotlight.feather * 100)}
          min={0}
          max={100}
          step={1}
          suffix="%"
          disabled={!spotlight.enabled}
          onValueChange={(value) => patch({ spotlight: { ...spotlight, feather: value / 100 } })}
        />
      </div>
    </InspectorSection>
  );
}
