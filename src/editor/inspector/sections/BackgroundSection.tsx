import { ImagePlus, Palette, Sparkles, Trash2, Video } from 'lucide-react';
import { useEffect, useRef } from 'react';
import { useProjectStore } from '@/state/projectStore';
import type { Background, Project } from '@/state/schema';
import { Button, ColorPicker, Slider, Tabs, Toggle } from '@/ui';
import { InspectorSection, SectionNote } from '../InspectorSection';

interface Preset {
  name: string;
  from: string;
  to: string;
  angle: number;
  animated?: boolean;
}

const PRESETS: Preset[] = [
  { name: 'Mint', from: '#0e2a24', to: '#070b12', angle: 135 },
  { name: 'Aurora', from: '#0f766e', to: '#312e81', angle: 120, animated: true },
  { name: 'Midnight', from: '#0b1e3a', to: '#05070a', angle: 160 },
  { name: 'Peach', from: '#7c2d12', to: '#1c1917', angle: 135 },
  { name: 'Ocean', from: '#0c4a6e', to: '#042f2e', angle: 145, animated: true },
  { name: 'Orchid', from: '#4c1d95', to: '#0b1020', angle: 120 },
  { name: 'Ember', from: '#7f1d1d', to: '#0c0a09', angle: 150 },
  { name: 'Graphite', from: '#1f2937', to: '#05070a', angle: 135 },
];

const TYPE_TABS = [
  { value: 'gradient', label: 'Gradient' },
  { value: 'color', label: 'Solid' },
  { value: 'image', label: 'Image' },
  { value: 'video', label: 'Video' },
];

function isActivePreset(background: Background, preset: Preset): boolean {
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
        className={`h-14 w-full overflow-hidden rounded-lg border border-line ${
          background.animated ? 'animate-pulse-soft' : ''
        }`}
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
            {PRESETS.map((preset) => {
              const active = isActivePreset(background, preset);
              return (
                <button
                  key={preset.name}
                  type="button"
                  aria-label={`${preset.name} background${preset.animated ? ' (animated)' : ''}`}
                  aria-pressed={active}
                  title={preset.name}
                  onClick={() =>
                    updateBackground({
                      type: 'gradient',
                      from: preset.from,
                      to: preset.to,
                      angle: preset.angle,
                      animated: Boolean(preset.animated),
                    })
                  }
                  className={`group relative aspect-[4/3] overflow-hidden rounded-md border transition-transform duration-150 hover:scale-[1.04] ${
                    active ? 'border-accent/70' : 'border-white/10'
                  }`}
                  style={{
                    background: `linear-gradient(${preset.angle}deg, ${preset.from}, ${preset.to})`,
                  }}
                >
                  {preset.animated ? (
                    <Sparkles className="absolute right-1 top-1 size-2.5 text-white/70" />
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

          <Slider
            label="Angle"
            value={background.angle}
            min={0}
            max={360}
            step={1}
            suffix="°"
            onValueChange={(angle) => updateBackground({ angle })}
          />

          <Toggle
            label="Animated gradient"
            description="Slow drift while previewing and exporting."
            checked={Boolean(background.animated)}
            onCheckedChange={(animated) => updateBackground({ animated })}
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

      <div className="border-t border-line/70 pt-3">
        <Slider
          label="Frame padding"
          value={background.padding ?? 0}
          min={0}
          max={240}
          step={2}
          suffix="px"
          onValueChange={(padding) => updateBackground({ padding })}
        />
        <Slider
          label="Frame shadow"
          value={Math.round((background.shadow ?? 0) * 100)}
          min={0}
          max={100}
          step={1}
          suffix="%"
          onValueChange={(value) => updateBackground({ shadow: value / 100 })}
        />
        <Slider
          label="Background blur"
          value={background.blur}
          min={0}
          max={40}
          step={1}
          suffix="px"
          onValueChange={(blur) => updateBackground({ blur })}
        />
      </div>

      <SectionNote badge="WS-3">
        The compositor reads these values; animated and video backgrounds render once that pass
        lands.
      </SectionNote>
    </InspectorSection>
  );
}

/** Exported for the project tab and future preset pickers elsewhere. */
export { PRESETS as BACKGROUND_PRESETS };
