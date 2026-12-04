import { Keyboard, MousePointerClick, Plus, RefreshCw, Sparkles, Trash2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import {
  applyKeystrokesFromTelemetry,
  applySfxFromTelemetry,
  clearKeystrokesForClip,
  clearSfxForClip,
} from '@/editor/keys/generate';
import { createKeystrokeBlock } from '@/editor/keys/lane';
import { commitTimelineProject } from '@/editor/timeline/commit';
import { timelineSelection } from '@/editor/timeline/selection';
import { ensureSfxAssets } from '@/engine/media/sfxAssets';
import type { TelemetryTrack } from '@/engine/telemetry/types';
import { useProjectStore } from '@/state/projectStore';
import {
  type Clip,
  DEFAULT_KEYSTROKE_STYLE,
  type KeystrokePosition,
  type Project,
} from '@/state/schema';
import { transport } from '@/state/transport';
import { Button, Input, Select, Slider, Toggle } from '@/ui';
import { toast } from '@/ui/toast';
import { InspectorLabel, InspectorSection } from '../InspectorSection';
import { findTelemetryForClip } from '../telemetryForClip';

const POSITION_OPTIONS: Array<{ value: KeystrokePosition; label: string }> = [
  { value: 'bottom-left', label: 'Bottom left' },
  { value: 'bottom-center', label: 'Bottom centre' },
  { value: 'bottom-right', label: 'Bottom right' },
  { value: 'top-left', label: 'Top left' },
  { value: 'top-right', label: 'Top right' },
];

type TelemetryState = 'idle' | 'checking' | 'ready' | 'missing';

interface KeysSectionProps {
  project: Project;
  /** Selected clip; enables telemetry-driven generation. */
  clip?: Clip;
  selectedKeystrokeId?: string | null;
  defaultOpen?: boolean;
}

/**
 * Keystroke overlay + SFX controls.
 *
 * Generation reads the telemetry stored with the recording, so it works long
 * after the take and reproduces the same blocks and SFX clips on demand. Both
 * actions commit one undo entry; the generated items stay ordinary editable
 * timeline content.
 */
export function KeysSection({
  project,
  clip,
  selectedKeystrokeId,
  defaultOpen = true,
}: KeysSectionProps) {
  const setProjectKeystrokes = useProjectStore((state) => state.setProjectKeystrokes);
  const updateKeystrokeStyle = useProjectStore((state) => state.updateKeystrokeStyle);
  const [telemetry, setTelemetry] = useState<TelemetryTrack | null>(null);
  const [telemetryState, setTelemetryState] = useState<TelemetryState>('idle');
  const [busy, setBusy] = useState<'keys' | 'sfx' | 'all' | null>(null);

  const blocks = project.keystrokes ?? [];
  const clipId = clip?.id;
  const generatedForClip = clipId
    ? blocks.filter((block) => block.id.startsWith(`key-${clipId}-`)).length
    : 0;
  const selected = selectedKeystrokeId
    ? blocks.find((block) => block.id === selectedKeystrokeId)
    : undefined;
  const [draft, setDraft] = useState(selected?.text ?? '');

  useEffect(() => {
    setDraft(selected?.text ?? '');
  }, [selected]);

  useEffect(() => {
    if (!clipId || !clip) {
      setTelemetry(null);
      setTelemetryState('idle');
      return;
    }
    if (!clip.mediaId || clip.kind === 'image') {
      setTelemetry(null);
      setTelemetryState('missing');
      return;
    }
    let cancelled = false;
    setTelemetryState('checking');
    void findTelemetryForClip(useProjectStore.getState().project, clipId)
      .then((track) => {
        if (cancelled) return;
        setTelemetry(track);
        setTelemetryState(track ? 'ready' : 'missing');
      })
      .catch(() => {
        if (cancelled) return;
        setTelemetry(null);
        setTelemetryState('missing');
      });
    return () => {
      cancelled = true;
    };
  }, [clipId, clip]);

  const style = { ...DEFAULT_KEYSTROKE_STYLE, ...project.keystrokeStyle };
  const canGenerate = Boolean(clipId) && telemetryState === 'ready';

  const addBlockAtPlayhead = () => {
    const current = useProjectStore.getState().project;
    const start = Math.max(0, transport.time);
    const block = createKeystrokeBlock(crypto.randomUUID(), start, 'Enter');
    const next = [...(current.keystrokes ?? []), block].sort((a, b) => a.start - b.start);
    commitTimelineProject({
      ...current,
      keystrokes: next,
      keystrokeStyle: { ...DEFAULT_KEYSTROKE_STYLE, ...current.keystrokeStyle },
      updatedAt: new Date().toISOString(),
    });
    timelineSelection.set({ type: 'keystroke', id: block.id });
  };

  const resolveTelemetry = async (): Promise<TelemetryTrack | null> => {
    if (!clipId) return null;
    const current =
      telemetry ?? (await findTelemetryForClip(useProjectStore.getState().project, clipId));
    if (!current) {
      setTelemetryState('missing');
      toast.error(
        'No telemetry for this clip',
        'Record with Cursor & clicks or the desktop companion, then try again.',
      );
    }
    return current;
  };

  const generateKeys = async () => {
    const track = await resolveTelemetry();
    if (!track || !clipId) return;
    const result = applyKeystrokesFromTelemetry(useProjectStore.getState().project, clipId, track);
    if (result.project === useProjectStore.getState().project) {
      toast.info('No keystrokes in this clip', 'The recording has no key events inside the clip.');
      return;
    }
    commitTimelineProject({
      ...result.project,
      keystrokeStyle: result.project.keystrokeStyle ?? { ...DEFAULT_KEYSTROKE_STYLE },
    });
    toast.success(
      `${result.added} keystroke block${result.added === 1 ? '' : 's'} added`,
      'Edit, move or trim them in the Keys lane.',
    );
  };

  const removeKeys = () => {
    if (!clipId) return;
    const result = clearKeystrokesForClip(useProjectStore.getState().project, clipId);
    if (result.removed === 0) return;
    commitTimelineProject(result.project);
    toast.info(
      `${result.removed} generated keystroke block${result.removed === 1 ? '' : 's'} removed`,
    );
  };

  const generateSfx = async () => {
    const track = await resolveTelemetry();
    if (!track || !clipId) return;
    setBusy('sfx');
    try {
      const assets = await ensureSfxAssets();
      if (assets.missing.length > 0) {
        toast.error(
          'SFX files are unavailable',
          'The bundled click/typing sounds could not be loaded. Check that /sounds is served.',
        );
        return;
      }
      const result = applySfxFromTelemetry(useProjectStore.getState().project, clipId, track);
      if (!result.ok) {
        toast.error('SFX track is locked', 'Unlock the SFX track and try again.');
        return;
      }
      if (result.project === useProjectStore.getState().project && result.removed === 0) {
        toast.info('No clicks or typing in this clip', 'Nothing to turn into SFX.');
        return;
      }
      commitTimelineProject(result.project);
      toast.success(
        'SFX added to the timeline',
        `${result.clicks} click${result.clicks === 1 ? '' : 's'} · ${result.bursts} typing burst${
          result.bursts === 1 ? '' : 's'
        }`,
      );
    } finally {
      setBusy(null);
    }
  };

  const generateBoth = async () => {
    const track = await resolveTelemetry();
    if (!track || !clipId) return;
    setBusy('all');
    try {
      const assets = await ensureSfxAssets();
      if (assets.missing.length > 0) {
        toast.error(
          'SFX files are unavailable',
          'The bundled click/typing sounds could not be loaded. Check that /sounds is served.',
        );
        return;
      }
      const current = useProjectStore.getState().project;
      const keys = applyKeystrokesFromTelemetry(current, clipId, track);
      const sfx = applySfxFromTelemetry(keys.project, clipId, track);
      if (!sfx.ok) {
        toast.error('SFX track is locked', 'Unlock the SFX track and try again.');
        return;
      }
      if (keys.added === 0 && sfx.clicks === 0 && sfx.bursts === 0) {
        toast.info('No keystrokes or clicks in this clip', 'Nothing to generate.');
        return;
      }
      commitTimelineProject({
        ...sfx.project,
        keystrokeStyle: sfx.project.keystrokeStyle ?? { ...DEFAULT_KEYSTROKE_STYLE },
      });
      toast.success(
        'Keystrokes and SFX added',
        `${keys.added} key blocks · ${sfx.clicks} clicks · ${sfx.bursts} typing bursts`,
      );
    } finally {
      setBusy(null);
    }
  };

  const removeSfx = () => {
    if (!clipId) return;
    const result = clearSfxForClip(useProjectStore.getState().project, clipId);
    if (result.removed === 0) return;
    commitTimelineProject(result.project);
    toast.info(`${result.removed} generated SFX clip${result.removed === 1 ? '' : 's'} removed`);
  };

  const commitSelectedText = () => {
    if (!selected) return;
    const clean = draft.replace(/\s+/g, ' ').trim();
    if (clean.length === 0 || clean === selected.text) {
      setDraft(selected.text);
      return;
    }
    setProjectKeystrokes(
      blocks.map((block) =>
        block.id === selected.id ? { ...block, text: clean, keys: [clean] } : block,
      ),
    );
  };

  return (
    <InspectorSection
      title="Keys"
      icon={Keyboard}
      defaultOpen={defaultOpen}
      badge={
        blocks.length > 0 ? (
          <span className="rounded-xs bg-accent-soft px-1.5 py-0.5 font-mono text-[10px] leading-none text-accent">
            {blocks.length}
          </span>
        ) : null
      }
      dirty={style.enabled === false}
      onReset={() => updateKeystrokeStyle({ enabled: true })}
      resetLabel="Show the keystroke overlay"
      actions={
        blocks.length > 0 ? (
          <Button
            variant="ghost"
            size="xs"
            leading={<Trash2 className="size-3" />}
            onClick={() => setProjectKeystrokes([])}
          >
            Clear
          </Button>
        ) : null
      }
    >
      <Toggle
        label="Keystroke overlay"
        description={
          blocks.length === 0
            ? 'No blocks yet. Generate them from a recording.'
            : `Burns ${blocks.length} block${blocks.length === 1 ? '' : 's'} into preview and export.`
        }
        checked={style.enabled}
        onCheckedChange={(enabled) => updateKeystrokeStyle({ enabled })}
      />

      <div className="space-y-1.5">
        <InspectorLabel>Placement</InspectorLabel>
        <Select
          aria-label="Keystroke overlay position"
          value={style.position}
          options={POSITION_OPTIONS}
          onValueChange={(value) => updateKeystrokeStyle({ position: value as KeystrokePosition })}
        />
        <Slider
          label="Size"
          value={style.size}
          min={12}
          max={64}
          step={1}
          suffix=" px"
          onValueChange={(size) => updateKeystrokeStyle({ size })}
        />
        <Slider
          label="Opacity"
          value={Math.round(style.opacity * 100)}
          min={20}
          max={100}
          step={1}
          suffix="%"
          onValueChange={(value) => updateKeystrokeStyle({ opacity: value / 100 })}
        />
        <Button
          variant="secondary"
          size="sm"
          className="w-full"
          leading={<Plus className="size-3.5" />}
          onClick={addBlockAtPlayhead}
        >
          Add block at playhead
        </Button>
      </div>

      {selected ? (
        <div className="space-y-1.5 border-t border-line pt-3">
          <InspectorLabel>Selected block</InspectorLabel>
          <Input
            aria-label="Keystroke label"
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            onBlur={commitSelectedText}
            onKeyDown={(event) => {
              if (event.key === 'Enter') {
                event.preventDefault();
                event.currentTarget.blur();
              }
              if (event.key === 'Escape') {
                setDraft(selected.text);
                event.currentTarget.blur();
              }
            }}
          />
          <p className="font-mono text-[10.5px] leading-4 text-faint">
            {selected.kind} · {selected.start.toFixed(2)}s → {selected.end.toFixed(2)}s
          </p>
        </div>
      ) : null}

      {clip ? (
        <div className="space-y-1.5 border-t border-line pt-3">
          <div className="flex items-center gap-1.5">
            <Sparkles className="size-3.5 text-ghost" />
            <InspectorLabel>From this clip&apos;s recording</InspectorLabel>
            <span className="ml-auto font-mono text-[10px] tabular-nums text-faint">
              {generatedForClip} keys
            </span>
          </div>
          {telemetryState === 'checking' ? (
            <p className="text-[10.5px] leading-4 text-faint">Looking for telemetry…</p>
          ) : null}
          {telemetryState === 'missing' ? (
            <p className="text-[10.5px] leading-4 text-faint">No telemetry stored for this clip.</p>
          ) : null}
          <div className="grid grid-cols-2 gap-1.5">
            <Button
              variant="secondary"
              size="sm"
              leading={<Keyboard className="size-3.5" />}
              disabled={!canGenerate}
              onClick={() => void generateKeys()}
            >
              Keys
            </Button>
            <Button
              variant="secondary"
              size="sm"
              leading={<MousePointerClick className="size-3.5" />}
              loading={busy === 'sfx'}
              disabled={!canGenerate || busy !== null}
              onClick={() => void generateSfx()}
            >
              Click SFX
            </Button>
            <Button
              variant="ghost"
              size="xs"
              leading={<RefreshCw className="size-3" />}
              loading={busy === 'all'}
              disabled={!canGenerate || busy !== null}
              onClick={() => void generateBoth()}
              className="col-span-2"
            >
              Regenerate keys + SFX
            </Button>
          </div>
          <div className="flex items-center gap-1.5">
            <Button
              variant="ghost"
              size="xs"
              disabled={generatedForClip === 0}
              onClick={removeKeys}
            >
              Remove keys
            </Button>
            <Button variant="ghost" size="xs" disabled={!canGenerate} onClick={removeSfx}>
              Remove SFX
            </Button>
          </div>
        </div>
      ) : null}

      <p className="rounded-sm border border-line bg-sunken px-2.5 py-2 text-[10.5px] leading-4 text-faint">
        Chips render in preview and export as a subtle overlay. SFX clips are ordinary audio clips
        on the SFX tracks, so you can move, trim or delete them.
      </p>
    </InspectorSection>
  );
}
