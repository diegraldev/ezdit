import { AppWindow, Ban, Laptop, Palette, Smartphone } from 'lucide-react';
import { useProjectStore } from '@/state/projectStore';
import type { Clip, DeviceFrame } from '@/state/schema';
import { Slider } from '@/ui';
import { cn } from '@/ui/cn';
import { InspectorSection, SectionNote } from '../InspectorSection';

const DEVICE_FRAMES: Array<{ id: DeviceFrame; label: string; icon: typeof Ban }> = [
  { id: 'none', label: 'None', icon: Ban },
  { id: 'browser', label: 'Browser', icon: AppWindow },
  { id: 'laptop', label: 'Laptop', icon: Laptop },
  { id: 'phone', label: 'Phone', icon: Smartphone },
];

export function AppearanceSection({ clip }: { clip: Clip }) {
  const updateClip = useProjectStore((state) => state.updateClip);
  const shadow = clip.transform.shadow ?? 0;
  const deviceFrame = clip.effects.deviceFrame ?? 'none';

  return (
    <InspectorSection title="Appearance" icon={Palette}>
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
          updateClip(clip.id, {
            transform: { ...clip.transform, shadow: value / 100 },
          })
        }
      />

      <div>
        <span className="mb-1.5 block text-[11px] text-muted">Device frame</span>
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
                    effects: { ...clip.effects, deviceFrame: option.id },
                  })
                }
                className={cn(
                  'flex flex-col items-center gap-1 rounded-lg border px-1 py-1.5 transition-colors',
                  selected
                    ? 'border-accent/60 bg-accent-soft text-accent'
                    : 'border-line bg-black/20 text-faint hover:border-line-strong hover:text-muted',
                )}
              >
                <Icon className="size-4" />
                <span className="text-[9px]">{option.label}</span>
              </button>
            );
          })}
        </div>
      </div>

      <SectionNote badge="WS-3">
        Device chrome is composition-only; the renderer draws it around screen recordings. Canvas
        padding and frame shadow live under Project → Background.
      </SectionNote>
    </InspectorSection>
  );
}
