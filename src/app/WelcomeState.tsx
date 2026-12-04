import { Upload } from 'lucide-react';
import { Button, Kbd } from '@/ui';

interface WelcomeStateProps {
  onImport: () => void;
  onOpenShortcuts: () => void;
}

/** Editorial empty state over the stage: one bone action, one sentence. */
export function WelcomeState({ onImport, onOpenShortcuts }: WelcomeStateProps) {
  return (
    <div className="absolute inset-0 z-20 overflow-y-auto bg-canvas">
      <div className="flex min-h-full items-center justify-center px-6 py-6">
        <div className="w-full max-w-[420px]">
          <h1 className="text-balance text-[28px] font-[560] leading-8 tracking-[-0.035em] text-ink">
            Drop a recording. Get a demo.
          </h1>
          <p className="mt-3 max-w-[42ch] text-[13px] leading-5 text-muted">
            Import a screen capture, then zoom, frame and caption it.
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
        </div>
      </div>
    </div>
  );
}
