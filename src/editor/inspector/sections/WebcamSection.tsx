import { UserRoundCheck } from 'lucide-react';
import { useProjectStore } from '@/state/projectStore';
import type { Clip, MaskShape, MaskStyle } from '@/state/schema';
import { ColorPicker, Slider, Toggle } from '@/ui';
import { cn } from '@/ui/cn';
import { InspectorSection, SectionNote } from '../InspectorSection';

const SHAPES: Array<{ id: MaskShape; label: string; preview: string }> = [
  { id: 'circle', label: 'Circle', preview: 'size-7 rounded-full' },
  { id: 'rounded', label: 'Rounded', preview: 'size-7 rounded-lg' },
  { id: 'square', label: 'Square', preview: 'size-7 rounded-[3px]' },
  { id: 'rectangle', label: 'Rectangle', preview: 'h-6 w-8 rounded-[2px]' },
  { id: 'full', label: 'Full', preview: 'size-8 rounded-[1px]' },
];

export function WebcamSection({ clip }: { clip: Clip }) {
  const updateClip = useProjectStore((state) => state.updateClip);
  const effects = clip.effects;
  const mask = clip.mask;
  const shape = mask?.shape ?? 'rounded';
  const borderWidth = mask?.borderWidth ?? 0;
  const shadow = clip.shadow?.opacity ?? 0.35;
  const matte = effects.matte ?? false;
  const softness = effects.matteSoftness ?? 0.35;

  const patchMask = (patch: Partial<MaskStyle>) =>
    updateClip(clip.id, { mask: { shape, ...mask, ...patch } });

  return (
    <InspectorSection title="Webcam" icon={UserRoundCheck}>
      <div>
        <span className="mb-1.5 block text-[11px] text-muted">Shape</span>
        <div className="grid grid-cols-5 gap-1">
          {SHAPES.map((option) => {
            const selected = shape === option.id;
            return (
              <button
                key={option.id}
                type="button"
                aria-label={option.label}
                aria-pressed={selected}
                title={option.label}
                onClick={() => patchMask({ shape: option.id })}
                className={cn(
                  'flex flex-col items-center gap-1 rounded-lg border px-0.5 py-1.5 transition-colors',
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
                <span
                  className={cn(
                    'text-[8px] leading-tight',
                    selected ? 'text-accent' : 'text-faint',
                  )}
                >
                  {option.label}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      <div className="grid grid-cols-2 gap-2">
        <Slider
          label="Border"
          value={borderWidth}
          min={0}
          max={24}
          step={1}
          suffix="px"
          onValueChange={(value) => patchMask({ borderWidth: value })}
        />
        <div>
          <span className="mb-1.5 block text-[11px] text-muted">Border colour</span>
          <ColorPicker
            label="Webcam border colour"
            value={mask?.borderColor ?? '#ffffff'}
            onValueChange={(borderColor) => patchMask({ borderColor })}
          />
        </div>
      </div>
      <Slider
        label="Shadow"
        value={Math.round(shadow * 100)}
        min={0}
        max={100}
        step={1}
        suffix="%"
        onValueChange={(value) =>
          updateClip(clip.id, { shadow: { ...clip.shadow, opacity: value / 100 } })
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
