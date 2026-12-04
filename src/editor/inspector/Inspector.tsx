import { Captions, Sparkles } from 'lucide-react';
import type { ReactNode } from 'react';
import { useProjectStore } from '@/state/projectStore';
import { findClip } from '@/state/schema';

function Slider({
  label,
  value,
  min,
  max,
  step,
  suffix,
  onChange,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  suffix?: string;
  onChange: (value: number) => void;
}) {
  return (
    <label className="block">
      <span className="mb-1.5 flex items-center justify-between text-[11px] text-zinc-500">
        {label}
        <span className="font-mono tabular-nums text-zinc-400">
          {value.toFixed(step < 1 ? 2 : 0)}
          {suffix}
        </span>
      </span>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(event) => onChange(Number(event.target.value))}
        className="h-1 w-full cursor-pointer accent-emerald-400"
      />
    </label>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="border-b border-white/5 px-4 py-4">
      <h3 className="mb-3 text-[10px] font-semibold uppercase tracking-[0.16em] text-zinc-600">
        {title}
      </h3>
      <div className="space-y-3">{children}</div>
    </section>
  );
}

const GRADIENTS: Array<[string, string]> = [
  ['#0e2a24', '#070b12'],
  ['#1e1b4b', '#05070a'],
  ['#2a1a0e', '#0a0a0c'],
  ['#0b1e2e', '#060a10'],
  ['#200f1e', '#08080d'],
];

export function Inspector() {
  const project = useProjectStore((state) => state.project);
  const selectedClipId = useProjectStore((state) => state.selectedClipId);
  const updateClip = useProjectStore((state) => state.updateClip);
  const updateBackground = useProjectStore((state) => state.updateBackground);
  const clip = selectedClipId ? findClip(project, selectedClipId) : undefined;

  return (
    <aside className="flex w-[268px] shrink-0 flex-col overflow-y-auto border-l border-white/5 bg-[#070b10]">
      <div className="flex h-9 shrink-0 items-center justify-between border-b border-white/5 px-4">
        <span className="text-[11px] font-medium text-zinc-400">
          {clip ? clip.name : 'Project'}
        </span>
        <span className="rounded bg-white/[0.04] px-1.5 py-0.5 text-[10px] uppercase tracking-wider text-zinc-600">
          {clip ? clip.kind : 'canvas'}
        </span>
      </div>

      {clip ? (
        <>
          <Section title="Transform">
            <Slider
              label="Opacity"
              value={clip.transform.opacity}
              min={0}
              max={1}
              step={0.01}
              onChange={(opacity) =>
                updateClip(clip.id, { transform: { ...clip.transform, opacity } })
              }
            />
            <Slider
              label="Corner radius"
              value={clip.transform.radius}
              min={0}
              max={96}
              step={1}
              suffix="px"
              onChange={(radius) =>
                updateClip(clip.id, { transform: { ...clip.transform, radius } })
              }
            />
            <p className="text-[10px] leading-relaxed text-zinc-600">
              Drag the clip in the preview to move it. Corner handles resize.
            </p>
          </Section>

          {clip.kind === 'audio' ? (
            <Section title="Audio">
              <Slider
                label="Volume"
                value={clip.volume}
                min={0}
                max={1}
                step={0.01}
                onChange={(volume) => updateClip(clip.id, { volume })}
              />
              <Slider
                label="Fade in"
                value={clip.fadeIn}
                min={0}
                max={3}
                step={0.05}
                suffix="s"
                onChange={(fadeIn) => updateClip(clip.id, { fadeIn })}
              />
              <Slider
                label="Fade out"
                value={clip.fadeOut}
                min={0}
                max={3}
                step={0.05}
                suffix="s"
                onChange={(fadeOut) => updateClip(clip.id, { fadeOut })}
              />
            </Section>
          ) : (
            <Section title="Video">
              <Slider
                label="Fade from black"
                value={clip.videoFadeIn}
                min={0}
                max={2}
                step={0.05}
                suffix="s"
                onChange={(videoFadeIn) => updateClip(clip.id, { videoFadeIn })}
              />
              <Slider
                label="Fade to black"
                value={clip.videoFadeOut}
                min={0}
                max={2}
                step={0.05}
                suffix="s"
                onChange={(videoFadeOut) => updateClip(clip.id, { videoFadeOut })}
              />
              <Slider
                label="Motion blur"
                value={clip.effects.motionBlur}
                min={0}
                max={1}
                step={0.05}
                onChange={(motionBlur) =>
                  updateClip(clip.id, { effects: { ...clip.effects, motionBlur } })
                }
              />
            </Section>
          )}

          <Section title="Automation">
            <button
              type="button"
              className="flex w-full items-center gap-2 rounded-lg border border-white/5 bg-white/[0.02] px-2.5 py-2 text-left text-[11px] text-zinc-400 transition-colors hover:bg-white/[0.05]"
            >
              <Sparkles className="size-3.5 text-emerald-400" />
              Auto-zoom from clicks
              <span className="ml-auto text-[10px] text-zinc-600">soon</span>
            </button>
            <button
              type="button"
              className="flex w-full items-center gap-2 rounded-lg border border-white/5 bg-white/[0.02] px-2.5 py-2 text-left text-[11px] text-zinc-400 transition-colors hover:bg-white/[0.05]"
            >
              <Captions className="size-3.5 text-emerald-400" />
              Generate subtitles
              <span className="ml-auto text-[10px] text-zinc-600">soon</span>
            </button>
          </Section>
        </>
      ) : (
        <Section title="Background">
          <div className="grid grid-cols-5 gap-1.5">
            {GRADIENTS.map(([from, to]) => (
              <button
                key={from}
                type="button"
                aria-label={`Use gradient ${from}`}
                className="h-9 rounded-md border border-white/10 transition-transform hover:scale-105"
                style={{ background: `linear-gradient(135deg, ${from}, ${to})` }}
                onClick={() => updateBackground({ type: 'gradient', from, to })}
              />
            ))}
          </div>
          <Slider
            label="Gradient angle"
            value={project.background.angle}
            min={0}
            max={360}
            step={1}
            suffix="°"
            onChange={(angle) => updateBackground({ angle })}
          />
          <p className="text-[10px] leading-relaxed text-zinc-600">
            Padding, shadows and animated backgrounds arrive with the renderer workspace.
          </p>
        </Section>
      )}

      <div className="mt-auto px-4 py-3 text-[10px] leading-relaxed text-zinc-600">
        All media stays on this device. Nothing is uploaded.
      </div>
    </aside>
  );
}
