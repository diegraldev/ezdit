import { Trash2, UserRoundCheck } from 'lucide-react';
import { formatTimecode } from '@/editor/timeline/timecode';
import { useProjectStore } from '@/state/projectStore';
import type { Clip, MaskShape, MaskStyle } from '@/state/schema';
import { transport } from '@/state/transport';
import { ColorPicker, IconButton, Slider, Toggle } from '@/ui';
import { cn } from '@/ui/cn';
import { DEFAULT_MASK_BORDER } from '../defaults';
import { InspectorLabel, InspectorSection, SectionNote } from '../InspectorSection';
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
  { id: 'circle', label: 'Circle', preview: 'size-6 rounded-full' },
  { id: 'rounded', label: 'Rounded', preview: 'size-6 rounded-sm' },
  { id: 'square', label: 'Square', preview: 'size-6 rounded-[2px]' },
  { id: 'rectangle', label: 'Rectangle', preview: 'h-5 w-7 rounded-[2px]' },
  { id: 'full', label: 'Full', preview: 'size-7 rounded-[1px]' },
];

function shapeLabel(shape: MaskShape): string {
  return SHAPES.find((option) => option.id === shape)?.label ?? shape;
}

export function WebcamSection({ clip, fps = 60 }: { clip: Clip; fps?: number }) {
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

  const reset = () => {
    updateClip(clip.id, {
      mask: undefined,
      shadow: undefined,
      effects: { ...effects, matte: undefined, matteSoftness: undefined },
    });
  };

  const dirty =
    mask !== undefined ||
    clip.shadow !== undefined ||
    effects.matte !== undefined ||
    (effects.matteSoftness !== undefined && effects.matteSoftness !== 0.35);

  return (
    <InspectorSection
      title="Webcam"
      icon={UserRoundCheck}
      dirty={dirty}
      onReset={reset}
      resetLabel="Reset webcam style"
    >
      <div className="space-y-1.5">
        <InspectorLabel>Shape</InspectorLabel>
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
                  'flex h-14 flex-col items-center justify-center gap-1.5 rounded-sm border outline-none transition-colors duration-[140ms] focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2 focus-visible:ring-offset-panel',
                  selected
                    ? 'border-accent/50 bg-accent-soft text-ink'
                    : 'border-line bg-sunken text-faint hover:border-line-strong hover:text-muted',
                )}
              >
                <span className="grid h-7 place-items-center">
                  <span
                    className={cn(
                      'border',
                      option.preview,
                      selected ? 'border-accent bg-accent-soft' : 'border-line-strong bg-raised',
                    )}
                  />
                </span>
                <span className="text-[10px] leading-3">{option.label}</span>
              </button>
            );
          })}
        </div>
      </div>

      <div className="space-y-2.5 border-t border-line pt-3">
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
                className="flex h-7 items-center gap-1.5 rounded-sm border border-line bg-sunken pl-2 pr-0.5"
              >
                <button
                  type="button"
                  onClick={() => transport.seek(transition.time)}
                  title="Seek to transition"
                  className="shrink-0 rounded-xs font-mono text-[10px] tabular-nums text-muted outline-none transition-colors hover:text-accent focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-1 focus-visible:ring-offset-sunken"
                >
                  {formatTimecode(transition.time, fps)}
                </button>
                <span className="ml-auto truncate text-[10px] text-faint">
                  {shapeLabel(transition.shape)}
                </span>
                <IconButton
                  label="Delete shape transition"
                  tooltip={false}
                  size="xs"
                  variant="ghost"
                  className="size-7 text-ghost hover:text-danger-ink"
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
          <p className="text-[10.5px] leading-4 text-faint">
            Turn on animation, then pick a shape to morph at the playhead over{' '}
            {(DEFAULT_MASK_TRANSITION * 1000).toFixed(0)} ms.
          </p>
        )}
      </div>

      <div className="grid grid-cols-2 gap-2 border-t border-line pt-3">
        <Slider
          label="Border"
          value={borderWidth}
          min={0}
          max={24}
          step={1}
          suffix="px"
          onValueChange={(value) => patchMask({ borderWidth: value })}
        />
        <div className="space-y-1">
          <InspectorLabel>Border colour</InspectorLabel>
          <ColorPicker
            label="Webcam border colour"
            value={mask?.borderColor ?? DEFAULT_MASK_BORDER}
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

      <div className="space-y-2.5 border-t border-line pt-3">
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

      <SectionNote>
        The matte runs on-device at up to 24 fps. Until the first mask lands, the compositor keeps
        drawing the unmasked frame.
      </SectionNote>
    </InspectorSection>
  );
}
