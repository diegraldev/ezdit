import { Crosshair, Trash2, ZoomIn } from 'lucide-react';
import { formatTimecode } from '@/editor/timeline/timecode';
import { useProjectStore } from '@/state/projectStore';
import type { Clip, ZoomSegment } from '@/state/schema';
import { Button, IconButton, NumberScrub, Slider, Tabs, Toggle } from '@/ui';
import { InspectorSection, SectionNote } from '../InspectorSection';
import { updateZoomSegment, ZOOM_EASES, ZOOM_MAX, ZOOM_MIN } from '../zoomSegments';

export interface FocusPointRequest {
  clipId: string;
  segmentId: string;
  /** Normalized 0..1 project coordinates. */
  point: { x: number; y: number };
  onPick: (point: { x: number; y: number }) => void;
}

interface ZoomSegmentSectionProps {
  clip: Clip;
  segment: ZoomSegment;
  onRequestFocusPoint?: (request: FocusPointRequest) => void;
}

export function ZoomSegmentSection({
  clip,
  segment,
  onRequestFocusPoint,
}: ZoomSegmentSectionProps) {
  const updateClip = useProjectStore((state) => state.updateClip);

  const patch = (next: Partial<ZoomSegment>) =>
    updateClip(clip.id, {
      zoomSegments: updateZoomSegment(clip.zoomSegments, segment.id, next),
    });

  const remove = () =>
    updateClip(clip.id, {
      zoomSegments: (clip.zoomSegments ?? []).filter((candidate) => candidate.id !== segment.id),
    });

  return (
    <InspectorSection
      title="Zoom segment"
      icon={ZoomIn}
      badge={
        <span className="rounded bg-accent-soft px-1.5 py-0.5 font-mono text-[9px] text-accent">
          ×{segment.scale.toFixed(2)}
        </span>
      }
      actions={
        <IconButton label="Delete zoom segment" tooltip="Delete segment" size="xs" onClick={remove}>
          <Trash2 className="text-ghost hover:text-danger" />
        </IconButton>
      }
    >
      <div className="flex items-center justify-between rounded-md border border-line bg-black/20 px-2 py-1.5 text-[10px]">
        <span className="text-faint">Range</span>
        <span className="font-mono tabular-nums text-muted">
          {formatTimecode(segment.start, true)} → {formatTimecode(segment.end, true)}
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

      <div>
        <span className="mb-1.5 block text-[11px] text-muted">Focus</span>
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
            { value: 'cursor', label: 'Follow cursor' },
            { value: 'point', label: 'Fixed point' },
          ]}
        />
      </div>

      {segment.focus.mode === 'cursor' ? (
        <SectionNote badge="WS-7">
          Follows pointer telemetry, smoothed with a distance-adaptive filter.
        </SectionNote>
      ) : (
        <div className="space-y-2">
          <div className="relative h-16 overflow-hidden rounded-lg border border-line bg-gradient-to-br from-[#122028] to-black/50">
            <div className="absolute inset-0 bg-[linear-gradient(rgba(255,255,255,0.05)_1px,transparent_1px),linear-gradient(90deg,rgba(255,255,255,0.05)_1px,transparent_1px)] bg-[size:16px_16px]" />
            <span
              className="absolute size-3 -translate-x-1/2 -translate-y-1/2 rounded-full border border-accent-bright bg-accent/70 shadow-[0_0_0_4px_rgba(52,211,153,0.18)]"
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
                clipId: clip.id,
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

      <div>
        <span className="mb-1.5 block text-[11px] text-muted">Ease</span>
        <Tabs
          aria-label="Zoom easing"
          value={segment.ease}
          onValueChange={(value) => patch({ ease: value as ZoomSegment['ease'] })}
          items={ZOOM_EASES.map((ease) => ({ value: ease.id, label: ease.label }))}
        />
      </div>

      <div className="border-t border-line/70 pt-3">
        <Toggle
          label="Spotlight"
          description="Dim the rest of the frame while zoomed."
          checked={segment.spotlight.enabled}
          onCheckedChange={(enabled) => patch({ spotlight: { ...segment.spotlight, enabled } })}
        />
        <Slider
          label="Dim"
          value={Math.round(segment.spotlight.dim * 100)}
          min={0}
          max={100}
          step={1}
          suffix="%"
          disabled={!segment.spotlight.enabled}
          onValueChange={(value) =>
            patch({ spotlight: { ...segment.spotlight, dim: value / 100 } })
          }
        />
        <Slider
          label="Radius"
          value={Math.round(segment.spotlight.radius * 100)}
          min={5}
          max={90}
          step={1}
          suffix="%"
          disabled={!segment.spotlight.enabled}
          onValueChange={(value) =>
            patch({ spotlight: { ...segment.spotlight, radius: value / 100 } })
          }
        />
        <Slider
          label="Feather"
          value={Math.round(segment.spotlight.feather * 100)}
          min={0}
          max={100}
          step={1}
          suffix="%"
          disabled={!segment.spotlight.enabled}
          onValueChange={(value) =>
            patch({ spotlight: { ...segment.spotlight, feather: value / 100 } })
          }
        />
      </div>
    </InspectorSection>
  );
}
