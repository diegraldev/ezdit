import { AppWindow, Ban, Laptop, Palette, Smartphone } from 'lucide-react';
import { useProjectStore } from '@/state/projectStore';
import type { Clip, DeviceFrameKind } from '@/state/schema';
import { Slider } from '@/ui';
import { cn } from '@/ui/cn';
import { DEFAULT_LAYER_RADIUS } from '../defaults';
import { InspectorLabel, InspectorSection } from '../InspectorSection';

type FrameOption = DeviceFrameKind | 'none';

const DEVICE_FRAMES: Array<{ id: FrameOption; label: string; icon: typeof Ban }> = [
  { id: 'none', label: 'No frame', icon: Ban },
  { id: 'browser', label: 'Browser', icon: AppWindow },
  { id: 'laptop', label: 'Laptop', icon: Laptop },
  { id: 'phone', label: 'Phone', icon: Smartphone },
];

export function AppearanceSection({
  clip,
  defaultOpen = true,
  showShadow = true,
}: {
  clip: Clip;
  defaultOpen?: boolean;
  /** Webcam clips already own a shadow control in the Webcam section. */
  showShadow?: boolean;
}) {
  const updateClip = useProjectStore((state) => state.updateClip);
  const shadow = clip.shadow?.opacity ?? 0.35;
  const deviceFrame = clip.frame?.type ?? 'none';

  const reset = () => {
    updateClip(clip.id, {
      transform: { ...clip.transform, radius: DEFAULT_LAYER_RADIUS },
      ...(showShadow ? { shadow: undefined } : {}),
      frame: undefined,
    });
  };

  const dirty =
    clip.transform.radius !== DEFAULT_LAYER_RADIUS ||
    (showShadow && clip.shadow !== undefined) ||
    clip.frame !== undefined;

  return (
    <InspectorSection
      title="Appearance"
      icon={Palette}
      defaultOpen={defaultOpen}
      dirty={dirty}
      onReset={reset}
      resetLabel="Reset appearance"
    >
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
      {showShadow ? (
        <Slider
          label="Layer shadow"
          value={Math.round(shadow * 100)}
          min={0}
          max={100}
          step={1}
          suffix="%"
          onValueChange={(value) =>
            updateClip(clip.id, { shadow: { ...clip.shadow, opacity: value / 100 } })
          }
        />
      ) : null}

      <div className="space-y-1.5">
        <InspectorLabel>Frame</InspectorLabel>
        <div className="grid grid-cols-4 gap-1.5">
          {DEVICE_FRAMES.map((option) => {
            const Icon = option.icon;
            const selected = deviceFrame === option.id;
            return (
              <button
                key={option.id}
                type="button"
                aria-label={option.label}
                title={option.label}
                aria-pressed={selected}
                onClick={() =>
                  updateClip(clip.id, {
                    frame:
                      option.id === 'none'
                        ? undefined
                        : { type: option.id, color: clip.frame?.color },
                  })
                }
                className={cn(
                  'flex h-9 items-center justify-center rounded-sm border outline-none transition-colors duration-[140ms] focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2 focus-visible:ring-offset-panel',
                  selected
                    ? 'border-accent/50 bg-accent-soft text-ink'
                    : 'border-line bg-sunken text-faint hover:border-line-strong hover:text-muted',
                )}
              >
                <Icon className="size-4" />
              </button>
            );
          })}
        </div>
      </div>
    </InspectorSection>
  );
}
