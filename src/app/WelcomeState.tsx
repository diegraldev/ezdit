import { ArrowRight, Command, Sparkles, Upload, Wand2 } from 'lucide-react';
import { Button, Kbd } from '@/ui';

interface WelcomeStateProps {
  onImport: () => void;
  onOpenShortcuts: () => void;
}

const FEATURES = [
  { icon: Wand2, label: 'Auto-zoom from clicks' },
  { icon: Sparkles, label: 'Captions in one pass' },
  { icon: Command, label: 'Keyboard-first editing' },
];

/** Shown over an empty preview: the first thing a new project sees. */
export function WelcomeState({ onImport, onOpenShortcuts }: WelcomeStateProps) {
  return (
    <div className="absolute inset-0 z-20 grid place-items-center overflow-y-auto p-6">
      <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_at_50%_45%,rgba(52,211,153,0.09),transparent_62%)]" />
      <div className="relative w-full max-w-[420px] animate-rise-in rounded-2xl border border-line-strong bg-panel-raised/90 p-7 text-center shadow-[0_40px_120px_-40px_rgba(0,0,0,0.95)] backdrop-blur-xl">
        <div className="relative mx-auto mb-4 grid size-14 place-items-center rounded-2xl border border-line-strong bg-gradient-to-br from-panel to-black/40 shadow-[0_16px_40px_-20px_rgba(52,211,153,0.5)]">
          <img src="/icon.svg" alt="" className="size-9" draggable={false} />
          <span className="absolute -right-0.5 -top-0.5 size-2.5 rounded-full border-2 border-panel-raised bg-accent" />
        </div>

        <h1 className="text-balance text-[20px] font-semibold leading-tight tracking-tight text-ink">
          Drop a recording. Get a demo.
        </h1>
        <p className="mx-auto mt-2 max-w-[320px] text-[11.5px] leading-relaxed text-muted">
          Import a screen capture, then zoom, frame and caption it. Everything renders locally in
          your browser — no upload, no account, no watermark.
        </p>

        <div className="mt-5 flex items-center justify-center gap-2">
          <Button variant="primary" onClick={onImport} leading={<Upload className="size-3.5" />}>
            Import media
          </Button>
          <Button variant="subtle" onClick={onOpenShortcuts} leading={<Kbd>?</Kbd>}>
            Shortcuts
          </Button>
        </div>

        <div className="mt-6 grid gap-1.5 text-left">
          {FEATURES.map(({ icon: Icon, label }) => (
            <div
              key={label}
              className="flex items-center gap-2 rounded-lg border border-line bg-white/[0.02] px-2.5 py-2 text-[10.5px] text-muted"
            >
              <Icon className="size-3.5 text-accent/90" />
              {label}
              <ArrowRight className="ml-auto size-3 text-ghost" />
            </div>
          ))}
        </div>

        <p className="mt-5 text-[9.5px] text-ghost">
          Drag files straight onto the media bin, or press{' '}
          <span className="rounded bg-white/[0.06] px-1 py-0.5 font-mono text-[9px] text-muted">
            I
          </span>{' '}
          anywhere.
        </p>
      </div>
    </div>
  );
}
