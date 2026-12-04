import { Film } from 'lucide-react';
import { useProjectStore } from '@/state/projectStore';
import type { Clip } from '@/state/schema';
import { NumberScrub } from '@/ui';
import { InspectorSection } from '../InspectorSection';

export function VideoSection({ clip, defaultOpen = true }: { clip: Clip; defaultOpen?: boolean }) {
  const updateClip = useProjectStore((state) => state.updateClip);

  return (
    <InspectorSection
      title="Fades"
      icon={Film}
      defaultOpen={defaultOpen}
      dirty={clip.videoFadeIn !== 0 || clip.videoFadeOut !== 0}
      onReset={() => updateClip(clip.id, { videoFadeIn: 0, videoFadeOut: 0 })}
      resetLabel="Reset fades"
    >
      <div className="grid grid-cols-2 gap-2">
        <NumberScrub
          label="Fade from black"
          value={clip.videoFadeIn}
          min={0}
          max={5}
          step={0.05}
          suffix="s"
          onValueChange={(videoFadeIn) => updateClip(clip.id, { videoFadeIn })}
        />
        <NumberScrub
          label="Fade to black"
          value={clip.videoFadeOut}
          min={0}
          max={5}
          step={0.05}
          suffix="s"
          onValueChange={(videoFadeOut) => updateClip(clip.id, { videoFadeOut })}
        />
      </div>
    </InspectorSection>
  );
}
