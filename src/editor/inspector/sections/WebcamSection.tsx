import { Trash2, UserRoundCheck } from 'lucide-react';
import { formatTimecode } from '@/editor/timeline/timecode';
import { useProjectStore } from '@/state/projectStore';
import type { Clip, MaskShape, MaskStyle } from '@/state/schema';
import { transport } from '@/state/transport';
import { ColorPicker, IconButton, Slider, Toggle } from '@/ui';
import { cn } from '@/ui/cn';
import { InspectorSection, SectionNote } from '../InspectorSection';
import {
  addMaskTransition,
  clearMaskTransitions,
  DEFAULT_MASK_TRANSITION,
  MAX_MASK_TRANSITION,
  MIN_MASK_TRANSITION,
  maskTransitionDuration,
  maskTransitions,
  removeMaskTransition,
  setMaskTransitionDuration,
  withMaskShape,
} from '../maskTransitions';

const SHAPES: Array<{ id: MaskShape; label: string; preview: string }> = [
  { id: 'circle', label: 'Circle', preview: 'size-7 rounded-full' },
  { id: 'rounded', label: 'Rounded', preview: 'size-7 rounded-lg' },
  { id: 'square', label: 'Square', preview: 'size-7 rounded-[3px]' },
  { id: 'rectangle', label: 'Rectangle', preview: 'h-6 w-8 rounded-[2px]' },
  { id: 'full', label: 'Full', preview: 'size-8 rounded-[1px]' },
];

function shapeLabel(shape: MaskShape): string {
  return SHAPES.find((option) => option.id === shape)?.label ?? shape;
}

export function WebcamSection({ clip }: { clip: Clip }) {
  const updateClip = useProjectStore((state) => state.updateClip);
  const effects = clip.effects;
  const mask = clip.mask;
  const transitions = maskTransitions(mask);
  const animated = transitions.length > 0;
  const shape = transitions.at(-1)?.shape ?? mask?.shape ?? 'rounded';
  const duration = maskTransitionDuration(mask);
  const borderWidth = mask?.borderWidth ?? 0;
  const shadow = clip.shadow?.opacity ?? 0.35;
  const matte = effects.matte ?? false;
  const softness = effects.matteSoftness ?? 0.35;

  const patchMask = (patch: Partial<MaskStyle>) =>
    updateClip(clip.id, { mask: { ...(mask ?? { shape }), ...patch } });

  const setShape = (next: MaskShape) => {
    updateClip(clip.id, {
      mask: withMaskShape(mask, next, transport.time, animated, duration),
    });
  };

  const toggleAnimated = (next: boolean) => {
    updateClip(clip.id, {
      mask: next
        ? addMaskTransition(mask, transport.time, shape, duration)
        : clearMaskTransitions(mask, transport.time),
    });
  };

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
                onClick={() => setShape(option.id)}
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

      <div className="border-t border-line/70 pt-3">
        <Toggle
          label="Animate shape changes"
          description="Morph to the next shape instead of cutting."
          checked={animated}
          onCheckedChange={toggleAnimated}
        />
        <Slider
          label="Transition"
          value={Math.round(duration * 1000)}
          min={MIN_MASK_TRANSITION * 1000}
          max={MAX_MASK_TRANSITION * 1000}
          step={50}
          suffix="ms"
          disabled={!animated}
          onValueChange={(value) =>
            updateClip(clip.id, { mask: setMaskTransitionDuration(mask, value / 1000) })
          }
        />
        {transitions.length > 0 ? (
          <div className="max-h-24 space-y-1 overflow-y-auto pr-0.5">
            {transitions.map((transition) => (
              <div
                key={transition.time}
                className="flex items-center gap-1.5 rounded-md border border-line bg-black/20 py-1 pl-1.5 pr-1"
              >
                <button
                  type="button"
                  onClick={() => transport.seek(transition.time)}
                  title="Seek to transition"
                  className="shrink-0 font-mono text-[9.5px] tabular-nums text-muted transition-colors hover:text-accent"
                >
                  {formatTimecode(transition.time, true)}
                </button>
                <span className="ml-auto truncate text-[9.5px] text-faint">
                  {shapeLabel(transition.shape)}
                </span>
                <IconButton
                  label="Delete shape transition"
                  tooltip={false}
                  size="xs"
                  variant="ghost"
                  className="size-5 text-ghost hover:text-danger"
                  onClick={() =>
                    updateClip(clip.id, { mask: removeMaskTransition(mask, transition.time) })
                  }
                >
                  <Trash2 />
                </IconButton>
              </div>
            ))}
          </div>
        ) : (
          <p className="text-[9.5px] leading-relaxed text-ghost">
            Turn on animation, then pick a shape to morph at the playhead over{' '}
            {(DEFAULT_MASK_TRANSITION * 1000).toFixed(0)} ms.
          </p>
        )}
      </div>

      <div className="grid grid-cols-2 gap-2 border-t border-line/70 pt-3">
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
