import { AppWindow, Ban, Laptop, Palette, Smartphone } from 'lucide-react';
import { useProjectStore } from '@/state/projectStore';
import type { Clip, DeviceFrameKind } from '@/state/schema';
import { Slider } from '@/ui';
import { cn } from '@/ui/cn';
import { DEFAULT_LAYER_RADIUS } from '../defaults';
import { InspectorLabel, InspectorSection, SectionNote } from '../InspectorSection';

type FrameOption = DeviceFrameKind | 'none';

const DEVICE_FRAMES: Array<{ id: FrameOption; label: string; icon: typeof Ban }> = [
  { id: 'none', label: 'None', icon: Ban },
  { id: 'browser', label: 'Browser', icon: AppWindow },
  { id: 'laptop', label: 'Laptop', icon: Laptop },
  { id: 'phone', label: 'Phone', icon: Smartphone },
];

export function AppearanceSection({ clip }: { clip: Clip }) {
  const updateClip = useProjectStore((state) => state.updateClip);
  const shadow = clip.shadow?.opacity ?? 0.35;
  const deviceFrame = clip.frame?.type ?? 'none';

  const reset = () => {
    updateClip(clip.id, {
      transform: { ...clip.transform, radius: DEFAULT_LAYER_RADIUS },
      shadow: undefined,
      frame: undefined,
    });
  };

  const dirty =
    clip.transform.radius !== DEFAULT_LAYER_RADIUS ||
    clip.shadow !== undefined ||
    clip.frame !== undefined;

  return (
    <InspectorSection
      title="Appearance"
      icon={Palette}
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

      <div className="space-y-1.5">
        <InspectorLabel>Device frame</InspectorLabel>
        <div className="grid grid-cols-4 gap-1.5">
          {DEVICE_FRAMES.map((option) => {
            const Icon = option.icon;
            const selected = deviceFrame === option.id;
            return (
              <button
                key={option.id}
                type="button"
                aria-label={`${option.label} device frame`}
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
                  'flex h-[52px] flex-col items-center justify-center gap-1 rounded-sm border outline-none transition-colors duration-[140ms] focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2 focus-visible:ring-offset-panel',
                  selected
                    ? 'border-accent/50 bg-accent-soft text-ink'
                    : 'border-line bg-sunken text-faint hover:border-line-strong hover:text-muted',
                )}
              >
                <Icon className="size-4" />
                <span className="text-[10.5px] leading-3">{option.label}</span>
              </button>
            );
          })}
        </div>
      </div>

      <SectionNote>
        Device chrome is drawn around screen recordings. Canvas padding lives under Project →
        Background.
      </SectionNote>
    </InspectorSection>
  );
}
