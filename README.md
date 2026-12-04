<img src="assets/icon.svg" width="56" height="56" alt="ezdit icon" />

# ezdit

A fast, beautiful video editor for software demos that runs entirely in your browser.
Record your screen, webcam, mic and system audio; add auto-zoom, a custom cursor, backgrounds,
word-level subtitles and webcam background removal; export a hardware-encoded MP4. No uploads.

> **Status:** early scaffold. The editor shell, WebGL2 preview, timeline model, recorder panel,
> auto-zoom planner, ML adapters and MP4 exporter are in place; the first end-to-end capture →
> edit → export flow is milestone 3.

## Quick start

```bash
pnpm install
pnpm dev          # http://localhost:5173
```

Requires Node 22.12+ and pnpm 11.

| Command          | What it does                           |
| ---------------- | -------------------------------------- |
| `pnpm dev`       | Vite dev server with COOP/COEP headers |
| `pnpm build`     | Typecheck, then production build + PWA |
| `pnpm preview`   | Serve the production build             |
| `pnpm typecheck` | `tsc --noEmit`                         |
| `pnpm lint`      | Biome lint + format check              |
| `pnpm format`    | Biome auto-format                      |
| `pnpm test`      | Vitest unit tests                      |
| `pnpm test:e2e`  | Playwright smoke tests                 |

## Documentation

- [Product requirements](docs/PRODUCT.md)
- [Stack and rationale](docs/STACK.md)
- [Architecture](docs/ARCHITECTURE.md)
- [Roadmap and parallel workstreams](docs/ROADMAP.md)
- [Agent conventions](AGENTS.md)

## Stack at a glance

Vite 8 · React 19 · TypeScript 7 · custom WebGL2 compositor · WebCodecs + mediabunny ·
Web Audio API · MediaPipe Tasks Vision · transformers.js (Whisper) · Zustand + Immer ·
Tailwind CSS 4 · OPFS + IndexedDB · vite-plugin-pwa · Vitest + Playwright · Biome · pnpm.

## Browser support

Chromium-first (Chrome/Edge): screen capture, Document Picture-in-Picture and WebCodecs are all
available and the app is designed for 60 fps. Safari and Firefox render the editor, but recording
and MP4 encoding support varies. The app degrades with clear errors instead of broken files.
