import { MousePointer2, Sparkles, ZoomIn } from 'lucide-react';
import { useEffect, useState } from 'react';
import { applyAutoZoomToProject } from '@/engine/autoedit/apply';
import { DEFAULT_CURSOR_IDLE_HIDE, DEFAULT_CURSOR_SIZE } from '@/engine/autoedit/clipCursor';
import { type CursorStyle, DEFAULT_CURSOR_STYLE } from '@/engine/autoedit/types';
import type { TelemetryTrack } from '@/engine/telemetry/types';
import { useProjectStore } from '@/state/projectStore';
import type { Clip } from '@/state/schema';
import { Button, Select, Slider, Toggle } from '@/ui';
import { toast } from '@/ui/toast';
import { InspectorLabel, InspectorSection } from '../InspectorSection';
import { findTelemetryForClip } from '../telemetryForClip';

type TelemetryState = 'checking' | 'ready' | 'missing';

const CURSOR_STYLE_OPTIONS: Array<{ value: CursorStyle; label: string }> = [
  { value: 'precise', label: 'Precise' },
  { value: 'soft', label: 'Soft dot' },
  { value: 'outline', label: 'Outline' },
];

export function CursorSection({ clip, defaultOpen = true }: { clip: Clip; defaultOpen?: boolean }) {
  const updateClip = useProjectStore((state) => state.updateClip);
  const setProjectZooms = useProjectStore((state) => state.setProjectZooms);
  const [telemetry, setTelemetry] = useState<TelemetryTrack | null>(null);
  const [telemetryState, setTelemetryState] = useState<TelemetryState>('checking');
  const [applying, setApplying] = useState(false);
  const effects = clip.effects;
  const isScreen = clip.kind === 'screen';
  const hasTelemetry = telemetryState === 'ready';
  const style = effects.cursorStyle ?? DEFAULT_CURSOR_STYLE;
  const size = effects.cursorSize ?? DEFAULT_CURSOR_SIZE;
  const idleHide = effects.cursorIdleHide ?? DEFAULT_CURSOR_IDLE_HIDE;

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

  const reset = () => {
    updateClip(clip.id, {
      effects: {
        ...effects,
        motionBlur: 0,
        cursorStyle: undefined,
        cursorSize: undefined,
        cursorIdleHide: undefined,
      },
    });
  };

  const dirty =
    effects.motionBlur !== 0 ||
    effects.cursorStyle !== undefined ||
    effects.cursorSize !== undefined ||
    effects.cursorIdleHide !== undefined;

  return (
    <InspectorSection
      title="Cursor"
      icon={MousePointer2}
      defaultOpen={defaultOpen}
      dirty={dirty}
      onReset={reset}
      resetLabel="Reset cursor"
    >
      <Slider
        label="Motion blur"
        value={Math.round(effects.motionBlur * 100)}
        min={0}
        max={100}
        step={1}
        suffix="%"
        onValueChange={(value) =>
          updateClip(clip.id, { effects: { ...effects, motionBlur: value / 100 } })
        }
      />
      {isScreen ? (
        <>
          <Toggle
            label="Synthetic cursor"
            description={
              hasTelemetry
                ? 'Burn the recorded pointer into the frame.'
                : 'Waiting for a recording with telemetry.'
            }
            checked={effects.cursor}
            disabled={!hasTelemetry}
            onCheckedChange={(checked) =>
              updateClip(clip.id, { effects: { ...effects, cursor: checked } })
            }
          />
          {telemetryState === 'checking' ? (
            <p className="text-[10.5px] leading-4 text-faint">Looking for telemetry…</p>
          ) : null}
          {telemetryState === 'missing' ? (
            <p
              data-testid="cursor-telemetry-missing"
              className="rounded-sm border border-line bg-sunken px-2.5 py-2 text-[10.5px] leading-4 text-faint"
            >
              No recording telemetry. The synthetic cursor stays off for this clip.
            </p>
          ) : null}
          <div className="space-y-1.5">
            <InspectorLabel>Style</InspectorLabel>
            <Select
              aria-label="Cursor style"
              value={style}
              disabled={!hasTelemetry}
              options={CURSOR_STYLE_OPTIONS}
              onValueChange={(value) =>
                updateClip(clip.id, {
                  effects: { ...effects, cursorStyle: value as CursorStyle },
                })
              }
            />
          </div>
          <Slider
            label="Cursor size"
            value={Math.round(size * 100)}
            min={20}
            max={400}
            step={5}
            suffix="%"
            disabled={!hasTelemetry}
            onValueChange={(value) =>
              updateClip(clip.id, { effects: { ...effects, cursorSize: value / 100 } })
            }
          />
          <Slider
            label="Idle hide"
            value={idleHide}
            min={0.1}
            max={5}
            step={0.1}
            suffix="s"
            disabled={!hasTelemetry}
            onValueChange={(value) =>
              updateClip(clip.id, { effects: { ...effects, cursorIdleHide: value } })
            }
          />
          <div className="space-y-1.5">
            <Button
              variant="secondary"
              size="sm"
              className="w-full"
              leading={<ZoomIn className="size-3.5" />}
              loading={applying}
              disabled={!hasTelemetry}
              title={
                telemetryState === 'missing'
                  ? 'No telemetry file is stored for this clip.'
                  : 'Generate zoom blocks from the clicks in this recording.'
              }
              onClick={() => void applyFromRecording()}
            >
              Auto-zoom from recording
            </Button>
            <p className="flex items-start gap-1.5 text-[10.5px] leading-4 text-faint">
              <Sparkles className="mt-0.5 size-3 shrink-0 text-ghost" aria-hidden />
              Styles, size and idle hide apply to preview and export. Auto-zoom seeds zoom blocks
              from recorded clicks.
            </p>
          </div>
        </>
      ) : (
        <p className="rounded-sm border border-line bg-sunken px-2.5 py-2 text-[10.5px] leading-4 text-faint">
          The synthetic cursor only applies to screen recordings.
        </p>
      )}
    </InspectorSection>
  );
}
