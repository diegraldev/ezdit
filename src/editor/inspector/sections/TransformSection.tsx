import { Move, RotateCcw } from 'lucide-react';
import { useProjectStore } from '@/state/projectStore';
import type { Clip, Project, Transform } from '@/state/schema';
import { IconButton, NumberScrub, Slider } from '@/ui';
import { InspectorSection } from '../InspectorSection';

export function TransformSection({ clip, project }: { clip: Clip; project: Project }) {
  const updateClip = useProjectStore((state) => state.updateClip);
  const transform = clip.transform;

  const update = (patch: Partial<Transform>) =>
    updateClip(clip.id, { transform: { ...transform, ...patch } });

  const reset = () => {
    const width = Math.min(transform.width, project.canvas.width);
    const height = Math.min(transform.height, project.canvas.height);
    update({
      x: Math.round((project.canvas.width - width) / 2),
      y: Math.round((project.canvas.height - height) / 2),
      width,
      height,
      scale: 1,
      rotation: 0,
      opacity: 1,
    });
  };

  return (
    <InspectorSection
      title="Transform"
      icon={Move}
      actions={
        <IconButton label="Reset transform" tooltip="Centre and reset" size="xs" onClick={reset}>
          <RotateCcw />
        </IconButton>
      }
    >
      <div className="grid grid-cols-2 gap-2">
        <NumberScrub
          label="X"
          value={transform.x}
          min={-4000}
          max={4000}
          step={1}
          suffix="px"
          onValueChange={(x) => update({ x })}
        />
        <NumberScrub
          label="Y"
          value={transform.y}
          min={-4000}
          max={4000}
          step={1}
          suffix="px"
          onValueChange={(y) => update({ y })}
        />
        <NumberScrub
          label="Width"
          value={transform.width}
          min={16}
          max={8000}
          step={1}
          suffix="px"
          onValueChange={(width) => update({ width })}
        />
        <NumberScrub
          label="Height"
          value={transform.height}
          min={16}
          max={8000}
          step={1}
          suffix="px"
          onValueChange={(height) => update({ height })}
        />
      </div>

      <Slider
        label="Scale"
        value={Math.round(transform.scale * 100)}
        min={10}
        max={400}
        step={1}
        suffix="%"
        onValueChange={(value) => update({ scale: value / 100 })}
      />

      <div className="grid grid-cols-[1fr_84px] items-end gap-2">
        <Slider
          label="Opacity"
          value={Math.round(transform.opacity * 100)}
          min={0}
          max={100}
          step={1}
          suffix="%"
          onValueChange={(value) => update({ opacity: value / 100 })}
        />
        <NumberScrub
          label="Rotate"
          value={transform.rotation}
          min={-180}
          max={180}
          step={1}
          suffix="°"
          onValueChange={(rotation) => update({ rotation })}
        />
      </div>
    </InspectorSection>
  );
}
