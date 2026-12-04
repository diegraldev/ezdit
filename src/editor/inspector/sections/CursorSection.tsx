import { MousePointer2 } from 'lucide-react';
import { useProjectStore } from '@/state/projectStore';
import type { Clip } from '@/state/schema';
import { Slider, Toggle } from '@/ui';
import { InspectorSection, SectionNote } from '../InspectorSection';

export function CursorSection({ clip }: { clip: Clip }) {
  const updateClip = useProjectStore((state) => state.updateClip);
  const effects = clip.effects;
  const defaultCursor = clip.kind === 'screen';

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
      <SectionNote badge="WS-7">
        Cursor theme, size, smoothing and click pulses arrive with auto-edit.
      </SectionNote>
    </InspectorSection>
  );
}
