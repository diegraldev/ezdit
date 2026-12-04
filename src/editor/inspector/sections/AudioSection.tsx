import { Volume2 } from 'lucide-react';
import { useProjectStore } from '@/state/projectStore';
import type { Clip } from '@/state/schema';
import { NumberScrub, Slider, Toggle } from '@/ui';
import { InspectorSection } from '../InspectorSection';

export function AudioSection({ clip }: { clip: Clip }) {
  const updateClip = useProjectStore((state) => state.updateClip);
  const maxFade = Math.max(0.1, Math.min(5, clip.duration));
  const defaultFade = Math.min(0.15, clip.duration / 2);

  const reset = () => {
    updateClip(clip.id, { muted: false, volume: 1, fadeIn: defaultFade, fadeOut: defaultFade });
  };

  const dirty =
    clip.muted ||
    clip.volume !== 1 ||
    Math.abs(clip.fadeIn - defaultFade) > 1e-6 ||
    Math.abs(clip.fadeOut - defaultFade) > 1e-6;

  return (
    <InspectorSection
      title="Audio"
      icon={Volume2}
      dirty={dirty}
      onReset={reset}
      resetLabel="Reset audio"
    >
      <Toggle
        label="Mute clip"
        description={
          clip.kind === 'audio' ? 'Silences this audio clip.' : 'Silences captured audio.'
        }
        checked={clip.muted}
        onCheckedChange={(muted) => updateClip(clip.id, { muted })}
      />
      <Slider
        label="Volume"
        value={Math.round(clip.volume * 100)}
        min={0}
        max={150}
        step={1}
        suffix="%"
        disabled={clip.muted}
        onValueChange={(value) => updateClip(clip.id, { volume: value / 100 })}
      />
      <div className="grid grid-cols-2 gap-2">
        <NumberScrub
          label="Fade in"
          value={clip.fadeIn}
          min={0}
          max={maxFade}
          step={0.05}
          suffix="s"
          onValueChange={(fadeIn) => updateClip(clip.id, { fadeIn })}
        />
        <NumberScrub
          label="Fade out"
          value={clip.fadeOut}
          min={0}
          max={maxFade}
          step={0.05}
          suffix="s"
          onValueChange={(fadeOut) => updateClip(clip.id, { fadeOut })}
        />
      </div>
    </InspectorSection>
  );
}
