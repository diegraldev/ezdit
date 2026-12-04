import { ImagePlus, Palette, Sparkles, Trash2, Video } from 'lucide-react';
import { useEffect, useRef } from 'react';
import { useProjectStore } from '@/state/projectStore';
import type { Background, GradientPreset, Project } from '@/state/schema';
import { Button, ColorPicker, NumberScrub, Select, Tabs, Toggle } from '@/ui';
import { cn } from '@/ui/cn';
import { BACKGROUND_PRESETS, type BackgroundPreset } from '../backgroundPresets';
import { InspectorLabel, InspectorSection, SectionNote } from '../InspectorSection';

const MOTION_OPTIONS: Array<{ value: GradientPreset | 'none'; label: string }> = [
  { value: 'none', label: 'None (static)' },
  { value: 'aurora', label: 'Aurora' },
  { value: 'mesh', label: 'Mesh' },
  { value: 'waves', label: 'Waves' },
  { value: 'plasma', label: 'Plasma' },
  { value: 'sunset', label: 'Sunset' },
  { value: 'silk', label: 'Silk' },
];

const TYPE_TABS = [
  { value: 'gradient', label: 'Gradient' },
  { value: 'color', label: 'Solid' },
  { value: 'image', label: 'Image' },
  { value: 'video', label: 'Video' },
];

function isActivePreset(background: Background, preset: BackgroundPreset): boolean {
  return (
    background.type === 'gradient' &&
    background.from.toLowerCase() === preset.from.toLowerCase() &&
    background.to.toLowerCase() === preset.to.toLowerCase()
  );
}

export function BackgroundSection({ project }: { project: Project }) {
  const updateBackground = useProjectStore((state) => state.updateBackground);
  const background = project.background;
  const inputRef = useRef<HTMLInputElement>(null);
  const createdUrlRef = useRef<string | null>(null);

  useEffect(() => {
    return () => {
      if (createdUrlRef.current) URL.revokeObjectURL(createdUrlRef.current);
    };
  }, []);

  const chooseFile = (file: File | undefined) => {
    if (!file) return;
    if (createdUrlRef.current) URL.revokeObjectURL(createdUrlRef.current);
    const url = URL.createObjectURL(file);
    createdUrlRef.current = url;
    updateBackground({
      type: background.type === 'video' ? 'video' : 'image',
      url,
    });
  };

  const clearFile = () => {
    if (createdUrlRef.current) {
      URL.revokeObjectURL(createdUrlRef.current);
      createdUrlRef.current = null;
    }
    updateBackground({ type: 'gradient', url: undefined });
  };

  return (
    <InspectorSection title="Background" icon={Palette} defaultOpen>
      <div
        className="h-16 w-full overflow-hidden rounded-sm border border-line"
        style={
          background.type === 'image' || background.type === 'video'
            ? undefined
            : {
                background:
                  background.type === 'color'
                    ? background.from
                    : `linear-gradient(${background.angle}deg, ${background.from}, ${background.to})`,
              }
        }
        aria-hidden
      >
        {background.type === 'image' && background.url ? (
          <img src={background.url} alt="" className="size-full object-cover" />
        ) : null}
        {background.type === 'video' && background.url ? (
          <video
            src={background.url}
            className="size-full object-cover"
            autoPlay
            loop
            muted
            playsInline
          />
        ) : null}
      </div>

      <Tabs
        aria-label="Background type"
        value={background.type}
        className="[&_[role=tab]]:px-1.5"
        onValueChange={(value) => {
          const next = value as Background['type'];
          if ((next === 'image' || next === 'video') && !background.url) {
            updateBackground({ type: next });
            inputRef.current?.click();
            return;
          }
          updateBackground({ type: next });
        }}
        items={TYPE_TABS}
      />

      {background.type === 'gradient' ? (
        <>
          <div className="grid grid-cols-4 gap-1.5">
            {BACKGROUND_PRESETS.map((preset) => {
              const active = isActivePreset(background, preset);
              return (
                <button
                  key={preset.name}
                  type="button"
                  aria-label={`${preset.name} background`}
                  aria-pressed={active}
                  title={preset.name}
                  onClick={() =>
                    updateBackground({
                      type: 'gradient',
                      from: preset.from,
                      to: preset.to,
                      angle: preset.angle,
                      preset: preset.motion,
                    })
                  }
                  className={cn(
                    'group relative aspect-[4/3] overflow-hidden rounded-sm border outline-none transition-[border-color,transform] duration-[140ms] ease-[var(--ease-out)] motion-safe:hover:scale-[1.02] focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2 focus-visible:ring-offset-panel',
                    active ? 'border-accent' : 'border-line hover:border-line-strong',
                  )}
                  style={{
                    background: `linear-gradient(${preset.angle}deg, ${preset.from}, ${preset.to})`,
                  }}
                >
                  {preset.motion ? (
                    <Sparkles className="absolute top-1 right-1 size-2.5 text-bone/70" />
                  ) : null}
                </button>
              );
            })}
          </div>

          <div className="grid grid-cols-2 gap-2">
            <ColorPicker
              label="Gradient start"
              value={background.from}
              onValueChange={(from) => updateBackground({ type: 'gradient', from })}
            />
            <ColorPicker
              label="Gradient end"
              value={background.to}
              onValueChange={(to) => updateBackground({ type: 'gradient', to })}
            />
          </div>

          <div className="grid grid-cols-[88px_1fr] items-end gap-2">
            <NumberScrub
              label="Angle"
              value={background.angle}
              min={0}
              max={360}
              step={1}
              suffix="°"
              onValueChange={(angle) => updateBackground({ angle })}
            />
            <div className="space-y-1">
              <InspectorLabel>Motion preset</InspectorLabel>
              <Select
                aria-label="Animated background preset"
                value={background.preset ?? 'none'}
                options={MOTION_OPTIONS}
                onValueChange={(value) =>
                  updateBackground({
                    type: 'gradient',
                    preset: value === 'none' ? undefined : (value as GradientPreset),
                  })
                }
              />
            </div>
          </div>

          <Toggle
            label="Radial gradient"
            description="Blend outward from the centre instead of across the canvas."
            checked={background.gradient === 'radial'}
            onCheckedChange={(radial) =>
              updateBackground({ gradient: radial ? 'radial' : 'linear' })
            }
          />
        </>
      ) : null}

      {background.type === 'color' ? (
        <ColorPicker
          label="Canvas colour"
          value={background.from}
          onValueChange={(from) => updateBackground({ type: 'color', from })}
        />
      ) : null}

      {background.type === 'image' || background.type === 'video' ? (
        <div className="space-y-2">
          <input
            ref={inputRef}
            type="file"
            accept={background.type === 'image' ? 'image/*' : 'video/*'}
            className="hidden"
            onChange={(event) => chooseFile(event.target.files?.[0])}
          />
          <div className="flex items-center gap-1.5">
            <Button
              variant="subtle"
              size="sm"
              className="min-w-0 flex-1"
              onClick={() => inputRef.current?.click()}
              leading={
                background.type === 'image' ? (
                  <ImagePlus className="size-3.5" />
                ) : (
                  <Video className="size-3.5" />
                )
              }
            >
              {background.url ? 'Replace file' : `Choose ${background.type}`}
            </Button>
            {background.url ? (
              <Button
                variant="ghost"
                size="sm"
                onClick={clearFile}
                aria-label="Remove background media"
                leading={<Trash2 className="size-3.5" />}
              >
                Remove
              </Button>
            ) : null}
          </div>
          <SectionNote>
            Background media is held for this session. Persistent background assets arrive with the
            media registry.
          </SectionNote>
        </div>
      ) : null}

      <div className="grid grid-cols-2 gap-2 border-t border-line pt-3">
        <NumberScrub
          label="Scene padding"
          value={background.padding ?? 0}
          min={0}
          max={100}
          step={1}
          suffix="%"
          onValueChange={(padding) => updateBackground({ padding })}
        />
        <NumberScrub
          label="Background blur"
          value={background.blur}
          min={0}
          max={100}
          step={1}
          suffix="px"
          onValueChange={(blur) => updateBackground({ blur })}
        />
      </div>

      <SectionNote>
        Animated presets, radial gradients and media backgrounds are rendered by the compositor.
      </SectionNote>
    </InspectorSection>
  );
}

export { BACKGROUND_PRESETS };
