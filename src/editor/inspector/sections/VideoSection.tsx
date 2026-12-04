import { Film } from 'lucide-react';
import { useProjectStore } from '@/state/projectStore';
import type { Clip } from '@/state/schema';
import { Slider } from '@/ui';
import { InspectorSection } from '../InspectorSection';

export function VideoSection({ clip }: { clip: Clip }) {
  const updateClip = useProjectStore((state) => state.updateClip);

  return (
    <InspectorSection title="Fades" icon={Film}>
      <Slider
        label="Fade from black"
        value={clip.videoFadeIn}
        min={0}
        max={5}
        step={0.05}
        suffix="s"
        onValueChange={(videoFadeIn) => updateClip(clip.id, { videoFadeIn })}
      />
      <Slider
        label="Fade to black"
        value={clip.videoFadeOut}
        min={0}
        max={5}
        step={0.05}
        suffix="s"
        onValueChange={(videoFadeOut) => updateClip(clip.id, { videoFadeOut })}
      />
    </InspectorSection>
  );
}
