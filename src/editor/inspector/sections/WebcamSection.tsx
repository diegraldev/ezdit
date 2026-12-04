import { UserRoundCheck } from 'lucide-react';
import { useProjectStore } from '@/state/projectStore';
import type { Clip, WebcamShape } from '@/state/schema';
import { Slider, Toggle } from '@/ui';
import { cn } from '@/ui/cn';
import { InspectorSection, SectionNote } from '../InspectorSection';

const SHAPES: Array<{ id: WebcamShape; label: string; preview: string }> = [
  { id: 'circle', label: 'Circle', preview: 'size-7 rounded-full' },
  { id: 'rounded', label: 'Rounded', preview: 'size-7 rounded-lg' },
  { id: 'rectangle', label: 'Rectangle', preview: 'h-6 w-8 rounded-[3px]' },
  { id: 'full', label: 'Full', preview: 'size-8 rounded-[2px]' },
];

export function WebcamSection({ clip }: { clip: Clip }) {
  const updateClip = useProjectStore((state) => state.updateClip);
  const effects = clip.effects;
  const shape = effects.webcamShape ?? 'rounded';
  const matte = effects.matte ?? false;
  const softness = effects.matteSoftness ?? 0.35;

  return (
    <InspectorSection title="Webcam" icon={UserRoundCheck}>
      <div>
        <span className="mb-1.5 block text-[11px] text-muted">Shape</span>
        <div className="grid grid-cols-4 gap-1.5">
          {SHAPES.map((option) => {
            const selected = shape === option.id;
            return (
              <button
                key={option.id}
                type="button"
                aria-label={option.label}
                aria-pressed={selected}
                title={option.label}
                onClick={() =>
                  updateClip(clip.id, { effects: { ...effects, webcamShape: option.id } })
                }
                className={cn(
                  'flex flex-col items-center gap-1 rounded-lg border px-1 py-1.5 transition-colors',
                  selected
                    ? 'border-accent/60 bg-accent-soft'
                    : 'border-line bg-black/20 hover:border-line-strong',
                )}
              >
                <span className="grid h-8 place-items-center">
                  <span
                    className={cn(
                      'border border-white/20 bg-gradient-to-br from-emerald-400/25 to-sky-500/10',
                      option.preview,
                    )}
                  />
                </span>
                <span className={cn('text-[9px]', selected ? 'text-accent' : 'text-faint')}>
                  {option.label}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      <Slider
        label="Border"
        value={effects.webcamBorder ?? 0}
        min={0}
        max={24}
        step={1}
        suffix="px"
        onValueChange={(webcamBorder) =>
          updateClip(clip.id, { effects: { ...effects, webcamBorder } })
        }
      />
      <Slider
        label="Shadow"
        value={Math.round((effects.webcamShadow ?? 0) * 100)}
        min={0}
        max={100}
        step={1}
        suffix="%"
        onValueChange={(value) =>
          updateClip(clip.id, { effects: { ...effects, webcamShadow: value / 100 } })
        }
      />

      <div className="border-t border-line/70 pt-3">
        <Toggle
          label="Remove background"
          description="On-device person segmentation; nothing is uploaded."
          checked={matte}
          onCheckedChange={(next) => updateClip(clip.id, { effects: { ...effects, matte: next } })}
        />
        <Slider
          label="Edge softness"
          value={Math.round(softness * 100)}
          min={0}
          max={100}
          step={1}
          suffix="%"
          disabled={!matte}
          onValueChange={(value) =>
            updateClip(clip.id, { effects: { ...effects, matteSoftness: value / 100 } })
          }
        />
      </div>

      <SectionNote badge="WS-8">
        The segmentation model and spill suppression ship with the ML workstream. These controls
        persist the intent so the renderer can pick it up without another pass.
      </SectionNote>
    </InspectorSection>
  );
}
