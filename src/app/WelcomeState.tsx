import { Layers, Scan, Upload, Zap } from 'lucide-react';
import { Button, Kbd } from '@/ui';

interface WelcomeStateProps {
  onImport: () => void;
  onOpenShortcuts: () => void;
}

const FEATURES = [
  { icon: Scan, title: 'Auto-zoom from clicks', hint: 'cursor path, smoothed' },
  { icon: Layers, title: 'Frames, backgrounds, captions', hint: 'one pass, no upload' },
  { icon: Zap, title: 'MP4 with WebCodecs', hint: 'hardware H.264 when available' },
] as const;

/** Editorial empty state over the stage: one bone action, three plain rows. */
export function WelcomeState({ onImport, onOpenShortcuts }: WelcomeStateProps) {
  return (
    <div className="absolute inset-0 z-20 overflow-y-auto bg-canvas">
      <div className="flex min-h-full items-center justify-center px-6 py-6">
        <div className="w-full max-w-[420px]">
          <p className="text-[10px] font-semibold uppercase tracking-[0.08em] text-faint">
            Local-first editor
          </p>
          <h1 className="mt-3 text-balance text-[28px] font-[560] leading-8 tracking-[-0.035em] text-ink">
            Drop a recording. Get a demo.
          </h1>
          <p className="mt-3 max-w-[42ch] text-[13px] leading-5 text-muted">
            Import a screen capture, then zoom, frame and caption it. It all renders in this
            browser.
          </p>

          <div className="mt-5 flex items-center gap-2">
            <Button
              variant="primary"
              size="lg"
              onClick={onImport}
              leading={<Upload className="size-4" />}
            >
              Import media
            </Button>
            <Button variant="ghost" size="lg" onClick={onOpenShortcuts} trailing={<Kbd>?</Kbd>}>
              Shortcuts
            </Button>
          </div>

          <ul className="mt-6 divide-y divide-line border-y border-line">
            {FEATURES.map(({ icon: Icon, title, hint }) => (
              <li key={title} className="flex items-center gap-3 py-2.5">
                <Icon className="size-3.5 shrink-0 text-faint" aria-hidden />
                <span className="min-w-0 flex-1 truncate text-[12px] text-muted">{title}</span>
                <span className="hidden shrink-0 text-[10.5px] text-faint sm:inline">{hint}</span>
              </li>
            ))}
          </ul>

          <p className="mt-3 flex flex-wrap items-center gap-x-2 gap-y-1 text-[10.5px] text-faint">
            <Kbd>I</Kbd>
            <span>import</span>
            <span aria-hidden>·</span>
            <Kbd>?</Kbd>
            <span>shortcuts</span>
            <span aria-hidden>·</span>
            <span>drop files anywhere in the media panel</span>
          </p>
        </div>
      </div>
    </div>
  );
}
