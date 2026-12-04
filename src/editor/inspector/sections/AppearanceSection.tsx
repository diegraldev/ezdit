import { Palette } from 'lucide-react';
import { useProjectStore } from '@/state/projectStore';
import type { Clip } from '@/state/schema';
import { Slider } from '@/ui';
import { InspectorSection, SectionNote } from '../InspectorSection';

export function AppearanceSection({ clip }: { clip: Clip }) {
  const updateClip = useProjectStore((state) => state.updateClip);
  const shadow = clip.effects.shadow ?? 0;

  return (
    <InspectorSection title="Appearance" icon={Palette}>
      <Slider
        label="Corner radius"
        value={clip.transform.radius}
        min={0}
        max={160}
        step={1}
        suffix="px"
        onValueChange={(radius) =>
          updateClip(clip.id, { transform: { ...clip.transform, radius } })
        }
      />
      <Slider
        label="Layer shadow"
        value={Math.round(shadow * 100)}
        min={0}
        max={100}
        step={1}
        suffix="%"
        onValueChange={(value) =>
          updateClip(clip.id, { effects: { ...clip.effects, shadow: value / 100 } })
        }
      />
      <SectionNote>Canvas padding and frame shadow live under Project → Background.</SectionNote>
    </InspectorSection>
  );
}
