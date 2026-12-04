import { Volume2 } from 'lucide-react';
import { useProjectStore } from '@/state/projectStore';
import type { Clip } from '@/state/schema';
import { Slider, Toggle } from '@/ui';
import { InspectorSection } from '../InspectorSection';

export function AudioSection({ clip }: { clip: Clip }) {
  const updateClip = useProjectStore((state) => state.updateClip);
  const maxFade = Math.max(0.1, Math.min(5, clip.duration));

  return (
    <InspectorSection title="Audio" icon={Volume2}>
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
        <Slider
          label="Fade in"
          value={clip.fadeIn}
          min={0}
          max={maxFade}
          step={0.05}
          suffix="s"
          onValueChange={(fadeIn) => updateClip(clip.id, { fadeIn })}
        />
        <Slider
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
