import { Captions as CaptionsIcon, Sparkles } from 'lucide-react';
import { useEffect, useState } from 'react';
import { formatTimecode } from '@/editor/timeline/timecode';
import { editCaptionText } from '@/ml/captionEdit';
import { useProjectStore } from '@/state/projectStore';
import type { Caption, CaptionStyle, Project } from '@/state/schema';
import { transport } from '@/state/transport';
import { Button, NumberScrub, Select, Slider, Tabs, Toggle } from '@/ui';
import { cn } from '@/ui/cn';
import { resolveCaptionStyle } from '../captionStyle';
import { MIN_CAPTION_DURATION, retimeCaption } from '../captionTiming';
import { EmptyHint, InspectorSection, SectionNote } from '../InspectorSection';

interface CaptionsSectionProps {
  project: Project;
  selectedCaptionId: string | null;
  onSelectCaption?: (id: string | null) => void;
  onGenerateCaptions?: () => void;
}

function CaptionRow({
  caption,
  selected,
  onSelect,
}: {
  caption: Caption;
  selected: boolean;
  onSelect: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onSelect}
      className={cn(
        'flex w-full items-start gap-2 rounded-md border px-2 py-1.5 text-left transition-colors',
        selected
          ? 'border-accent/60 bg-accent-soft'
          : 'border-line bg-black/20 hover:border-line-strong',
      )}
    >
      <span className="shrink-0 pt-px font-mono text-[9px] tabular-nums text-faint">
        {formatTimecode(caption.start)}
      </span>
      <span className="min-w-0 flex-1 truncate text-[10.5px] text-zinc-300">{caption.text}</span>
    </button>
  );
}

export function CaptionsSection({
  project,
  selectedCaptionId,
  onSelectCaption,
  onGenerateCaptions,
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
      badge={
        captions.length > 0 ? (
          <span className="rounded bg-white/[0.05] px-1.5 py-0.5 font-mono text-[9px] text-faint">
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
          Generate
        </Button>
      }
    >
      {captions.length === 0 ? (
        <>
          <EmptyHint>
            No captions yet. Transcribe the timeline audio on-device, then edit the words here.
          </EmptyHint>
          <Button
            variant="subtle"
            size="sm"
            className="w-full"
            disabled={!onGenerateCaptions}
            onClick={onGenerateCaptions}
            leading={<Sparkles className="size-3.5" />}
          >
            Generate with Whisper
          </Button>
          {!onGenerateCaptions ? (
            <SectionNote badge="WS-8">
              Transcription lands with the ML workstream; the button is wired and ready.
            </SectionNote>
          ) : null}
        </>
      ) : (
        <>
          <div className="max-h-32 space-y-1 overflow-y-auto pr-0.5">
            {captions.map((caption) => (
              <CaptionRow
                key={caption.id}
                caption={caption}
                selected={caption.id === active?.id}
                onSelect={() => {
                  onSelectCaption?.(caption.id);
                  transport.seek(caption.start);
                }}
              />
            ))}
          </div>

          {active && style ? (
            <div className="space-y-3 border-t border-line/70 pt-3">
              <div className="flex items-center justify-between text-[10px] text-faint">
                <span>Selected caption</span>
                <span className="font-mono tabular-nums">
                  {formatTimecode(active.start, true)} → {formatTimecode(active.end, true)}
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
                className="w-full resize-y rounded-md border border-line bg-black/25 px-2 py-1.5 text-[11.5px] leading-relaxed text-ink outline-none transition-colors focus:border-accent/50 focus:ring-2 focus:ring-accent/15"
              />

              <div className="grid grid-cols-2 gap-2">
                <div>
                  <span className="mb-1 block text-[10px] uppercase tracking-wider text-faint">
                    Font
                  </span>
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
                <div>
                  <span className="mb-1 block text-[10px] uppercase tracking-wider text-faint">
                    Size
                  </span>
                  <Slider
                    aria-label="Caption size"
                    value={style.size}
                    min={16}
                    max={96}
                    step={1}
                    suffix="px"
                    onValueChange={(size) => patchStyle({ size })}
                  />
                </div>
              </div>

              <div>
                <span className="mb-1 block text-[10px] uppercase tracking-wider text-faint">
                  Position
                </span>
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
                description="Emphasise the word being spoken in the export."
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
