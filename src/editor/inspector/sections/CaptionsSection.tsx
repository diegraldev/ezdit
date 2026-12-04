import { Captions as CaptionsIcon, Sparkles } from 'lucide-react';
import { useEffect, useState } from 'react';
import { formatTimecode } from '@/editor/timeline/timecode';
import { editCaptionText } from '@/ml/captionEdit';
import { useProjectStore } from '@/state/projectStore';
import type { Caption, CaptionStyle, Project } from '@/state/schema';
import { transport } from '@/state/transport';
import { Button, NumberScrub, Select, Tabs, Toggle } from '@/ui';
import { cn } from '@/ui/cn';
import { resolveCaptionStyle } from '../captionStyle';
import { MIN_CAPTION_DURATION, retimeCaption } from '../captionTiming';
import { EmptyHint, InspectorLabel, InspectorSection } from '../InspectorSection';

interface CaptionsSectionProps {
  project: Project;
  selectedCaptionId: string | null;
  onSelectCaption?: (id: string | null) => void;
  onGenerateCaptions?: () => void;
  defaultOpen?: boolean;
}

function CaptionRow({
  caption,
  selected,
  fps,
  onSelect,
}: {
  caption: Caption;
  selected: boolean;
  fps: number;
  onSelect: () => void;
}) {
  return (
    <button
      type="button"
      aria-pressed={selected}
      onClick={onSelect}
      className={cn(
        'flex h-7 w-full items-center gap-2 rounded-sm border px-2 text-left outline-none transition-colors duration-[140ms] focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2 focus-visible:ring-offset-panel',
        selected
          ? 'border-accent/50 bg-accent-soft'
          : 'border-line bg-sunken hover:border-line-strong',
      )}
    >
      <span className="shrink-0 font-mono text-[10px] tabular-nums text-faint">
        {formatTimecode(caption.start, fps)}
      </span>
      <span className="min-w-0 flex-1 truncate text-[11px] leading-4 text-ink">{caption.text}</span>
    </button>
  );
}

export function CaptionsSection({
  project,
  selectedCaptionId,
  onSelectCaption,
  onGenerateCaptions,
  defaultOpen = true,
}: CaptionsSectionProps) {
  const updateCaption = useProjectStore((state) => state.updateCaption);
  const captions = [...project.captions].sort((a, b) => a.start - b.start);
  const active =
    captions.find((caption) => caption.id === selectedCaptionId) ?? captions[0] ?? null;
  const style = active ? resolveCaptionStyle(active) : null;
  const [draft, setDraft] = useState(active?.text ?? '');

  useEffect(() => {
    setDraft(active?.text ?? '');
  }, [active?.text]);

  const patchStyle = (patch: Partial<CaptionStyle>) => {
    if (!active || !style) return;
    updateCaption(active.id, { style: { ...style, ...patch } });
  };

  const writeText = (text: string) => {
    if (!active) return;
    const edited = editCaptionText(active, text);
    updateCaption(active.id, { text: edited.text, words: edited.words });
  };

  return (
    <InspectorSection
      title="Captions"
      icon={CaptionsIcon}
      defaultOpen={defaultOpen}
      badge={
        captions.length > 0 ? (
          <span className="rounded-xs border border-line px-1.5 py-0.5 font-mono text-[10px] leading-none text-faint">
            {captions.length}
          </span>
        ) : null
      }
      actions={
        <Button
          variant="ghost"
          size="xs"
          disabled={!onGenerateCaptions}
          onClick={onGenerateCaptions}
          leading={<Sparkles className="size-3" />}
        >
          {captions.length > 0 ? 'Regenerate' : 'Generate'}
        </Button>
      }
    >
      {captions.length === 0 ? (
        <>
          <EmptyHint>
            No captions yet. Generate word-level captions from the timeline audio, or double-click
            the caption lane to add one by hand.
          </EmptyHint>
          <Button
            variant="subtle"
            size="sm"
            className="w-full"
            disabled={!onGenerateCaptions}
            onClick={onGenerateCaptions}
            leading={<Sparkles className="size-3.5" />}
          >
            Generate captions from audio
          </Button>
          <p className="text-[10.5px] leading-4 text-faint">
            Whisper runs in this tab. The first run downloads the model; the audio never leaves this
            device.
          </p>
        </>
      ) : (
        <>
          <div className="max-h-32 space-y-1 overflow-y-auto pr-0.5">
            {captions.map((caption) => (
              <CaptionRow
                key={caption.id}
                caption={caption}
                selected={caption.id === active?.id}
                fps={project.canvas.fps}
                onSelect={() => {
                  onSelectCaption?.(caption.id);
                  transport.seek(caption.start);
                }}
              />
            ))}
          </div>

          {active && style ? (
            <div className="space-y-3 border-t border-line pt-3">
              <div className="flex h-7 items-center justify-between text-[10.5px] text-faint">
                <span>Selected caption</span>
                <span className="font-mono tabular-nums">
                  {formatTimecode(active.start, project.canvas.fps)} →{' '}
                  {formatTimecode(active.end, project.canvas.fps)}
                </span>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <NumberScrub
                  label="Start"
                  value={active.start}
                  min={0}
                  max={3600}
                  step={0.01}
                  precision={2}
                  suffix="s"
                  onValueChange={(start) => {
                    const next = retimeCaption(active, start, active.end);
                    updateCaption(active.id, next);
                  }}
                />
                <NumberScrub
                  label="End"
                  value={active.end}
                  min={active.start + MIN_CAPTION_DURATION}
                  max={3600}
                  step={0.01}
                  precision={2}
                  suffix="s"
                  onValueChange={(end) => {
                    const next = retimeCaption(active, active.start, end);
                    updateCaption(active.id, next);
                  }}
                />
              </div>

              <textarea
                key={active.id}
                value={draft}
                rows={3}
                aria-label="Caption text"
                onChange={(event) => setDraft(event.target.value)}
                onBlur={() => {
                  if (active && draft !== active.text) writeText(draft);
                }}
                className="w-full resize-y rounded-sm border border-line-control bg-field px-2 py-1.5 text-xs leading-5 text-ink shadow-control outline-none transition-[border-color,box-shadow] duration-[140ms] hover:border-faint focus-visible:border-accent/50 focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2 focus-visible:ring-offset-panel"
              />

              <div className="grid grid-cols-2 gap-2">
                <div className="space-y-1">
                  <InspectorLabel>Font</InspectorLabel>
                  <Select
                    aria-label="Caption font"
                    value={style.font}
                    onValueChange={(font) => patchStyle({ font: font as CaptionStyle['font'] })}
                    options={[
                      { value: 'sans', label: 'Sans' },
                      { value: 'serif', label: 'Serif' },
                      { value: 'mono', label: 'Mono' },
                    ]}
                  />
                </div>
                <NumberScrub
                  label="Size"
                  value={style.size}
                  min={16}
                  max={96}
                  step={1}
                  suffix="px"
                  onValueChange={(size) => patchStyle({ size })}
                />
              </div>

              <div className="space-y-1.5">
                <InspectorLabel>Position</InspectorLabel>
                <Tabs
                  aria-label="Caption position"
                  value={style.position}
                  onValueChange={(position) =>
                    patchStyle({ position: position as CaptionStyle['position'] })
                  }
                  items={[
                    { value: 'top', label: 'Top' },
                    { value: 'middle', label: 'Middle' },
                    { value: 'bottom', label: 'Bottom' },
                  ]}
                />
              </div>

              <Toggle
                label="Highlight current word"
                checked={style.highlightWord}
                onCheckedChange={(highlightWord) => patchStyle({ highlightWord })}
              />
            </div>
          ) : null}
        </>
      )}
    </InspectorSection>
  );
}
