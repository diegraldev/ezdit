import { MousePointer2, ZoomIn } from 'lucide-react';
import { useEffect, useState } from 'react';
import { applyAutoZoomToProject } from '@/engine/autoedit/apply';
import type { TelemetryTrack } from '@/engine/telemetry/types';
import { useProjectStore } from '@/state/projectStore';
import type { Clip } from '@/state/schema';
import { Button, Slider, Toggle } from '@/ui';
import { toast } from '@/ui/toast';
import { InspectorSection, SectionNote } from '../InspectorSection';
import { findTelemetryForClip } from '../telemetryForClip';

type TelemetryState = 'checking' | 'ready' | 'missing';

export function CursorSection({ clip }: { clip: Clip }) {
  const updateClip = useProjectStore((state) => state.updateClip);
  const setProjectZooms = useProjectStore((state) => state.setProjectZooms);
  const [telemetry, setTelemetry] = useState<TelemetryTrack | null>(null);
  const [telemetryState, setTelemetryState] = useState<TelemetryState>('checking');
  const [applying, setApplying] = useState(false);
  const effects = clip.effects;
  const defaultCursor = clip.kind === 'screen';

  useEffect(() => {
    if (clip.kind !== 'screen') return;
    setTelemetry(null);
    if (!clip.mediaId) {
      setTelemetryState('missing');
      return;
    }
    let cancelled = false;
    setTelemetryState('checking');
    void findTelemetryForClip(useProjectStore.getState().project, clip.id)
      .then((track) => {
        if (cancelled) return;
        setTelemetry(track);
        setTelemetryState(track ? 'ready' : 'missing');
      })
      .catch(() => {
        if (cancelled) return;
        setTelemetry(null);
        setTelemetryState('missing');
      });
    return () => {
      cancelled = true;
    };
  }, [clip.id, clip.kind, clip.mediaId]);

  const applyFromRecording = async () => {
    setApplying(true);
    try {
      const project = useProjectStore.getState().project;
      const track = telemetry ?? (await findTelemetryForClip(project, clip.id));
      if (!track) {
        setTelemetry(null);
        setTelemetryState('missing');
        toast.error(
          'No telemetry for this clip',
          'Record with Cursor & clicks or the desktop companion to enable auto-zoom.',
        );
        return;
      }
      const applied = applyAutoZoomToProject(project, clip.id, track, {
        spotlight: false,
        replaceExisting: true,
      });
      if (applied.project !== project) setProjectZooms(applied.project.zooms ?? []);
      if (applied.added === 0) {
        toast.info(
          'No clicks detected — no auto-zoom added',
          'This recording has no clicks inside the clip window.',
        );
      } else {
        toast.success(
          `${applied.added} auto-zoom block${applied.added === 1 ? '' : 's'} added`,
          'Generated from the recording. Fine-tune them in the Effects lane.',
        );
      }
    } catch (cause) {
      toast.error(
        'Auto-zoom could not be added',
        cause instanceof Error ? cause.message : 'The telemetry could not be read.',
      );
    } finally {
      setApplying(false);
    }
  };

  return (
    <InspectorSection
      title="Cursor"
      icon={MousePointer2}
      dirty={effects.cursor !== defaultCursor || effects.motionBlur !== 0}
      onReset={() =>
        updateClip(clip.id, { effects: { ...effects, cursor: defaultCursor, motionBlur: 0 } })
      }
      resetLabel="Reset cursor effects"
    >
      <Toggle
        label="Styled cursor overlay"
        description="Redraw the pointer from telemetry instead of the captured pixels."
        checked={effects.cursor}
        onCheckedChange={(cursor) => updateClip(clip.id, { effects: { ...effects, cursor } })}
      />
      <Slider
        label="Motion blur"
        value={Math.round(effects.motionBlur * 100)}
        min={0}
        max={100}
        step={1}
        suffix="%"
        disabled={!effects.cursor}
        onValueChange={(value) =>
          updateClip(clip.id, { effects: { ...effects, motionBlur: value / 100 } })
        }
      />
      {clip.kind === 'screen' ? (
        <div className="space-y-1.5">
          <Button
            variant="secondary"
            size="sm"
            className="w-full"
            leading={<ZoomIn className="size-3.5" />}
            loading={applying}
            disabled={telemetryState !== 'ready'}
            title={
              telemetryState === 'missing'
                ? 'No telemetry file is stored for this clip.'
                : 'Generate zoom blocks from the clicks in this recording.'
            }
            onClick={() => void applyFromRecording()}
          >
            Auto-zoom from recording
          </Button>
          {telemetryState === 'checking' ? (
            <p className="text-[10.5px] leading-4 text-faint">Looking for this take's telemetry…</p>
          ) : null}
          {telemetryState === 'missing' ? (
            <p className="text-[10.5px] leading-4 text-faint">
              No stored telemetry for this clip. Record with Cursor &amp; clicks or the desktop
              companion to enable auto-zoom.
            </p>
          ) : null}
        </div>
      ) : null}
      <SectionNote badge="WS-7">
        Cursor theme, size, smoothing and click pulses arrive with auto-edit.
      </SectionNote>
    </InspectorSection>
  );
}
