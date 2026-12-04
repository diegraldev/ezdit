import { publicAsset } from './assetUrl';

/** A quiet first paint while IndexedDB hands back the open document. */
export function BootSplash() {
  return (
    <div className="grid h-dvh place-items-center bg-canvas text-ink">
      <div role="status" aria-live="polite" className="flex flex-col items-center gap-3">
        <img
          src={publicAsset('icon.svg')}
          alt=""
          className="size-9 rounded-sm opacity-90 motion-safe:animate-pulse"
          draggable={false}
        />
        <p className="text-[10px] font-semibold uppercase tracking-[0.12em] text-faint">
          Opening your projects
        </p>
      </div>
    </div>
  );
}
