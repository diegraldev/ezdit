<img src="assets/icon.png?v=7" width="56" height="56" alt="ezdit icon" />

# ezdit

**https://ezdit.gotors.dev** — a fast, local-first video editor for software demos. Record your
screen, webcam, mic and system audio; edit with auto-zoom, cursor effects, backgrounds, word-level
subtitles and webcam background removal; export a hardware-encoded MP4. Nothing is uploaded.

## What it does

- **Record** screen, tab or window, webcam, microphone and system audio, with a floating control
  panel and chunked writes to OPFS.
- **Auto-zoom** from real clicks: the desktop companion streams global mouse telemetry, the editor
  turns click clusters into editable zoom blocks on the Effects lane.
- **Look**: animated backgrounds, padding, shadows, device frames, webcam shapes and a virtual
  green screen (on-device matte).
- **Captions**: word-level transcripts, editable in the timeline and burned into preview/export.
- **Edit**: multi-track timeline, split, trim, snapping, fades, crossfade, voiceover, blur and
  redaction blocks.
- **Export**: frame-accurate WebCodecs pipeline to H.264/AAC MP4 (VP9/Opus WebM fallback), 16:9,
  9:16 or 1:1, with synced audio mixdown, progress, ETA and cancel.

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

## Desktop mouse companion

Browsers cannot see the pointer outside their tab. For global auto-zoom, run the optional
`ezdit-companion` binary, paste its pairing token into **Record → Desktop mouse**, and record.
See [docs/COMPANION.md](docs/COMPANION.md) for Linux (X11/Wayland), macOS and Windows permissions.

## Documentation

- [Product requirements](docs/PRODUCT.md)
- [Stack and rationale](docs/STACK.md)
- [Architecture](docs/ARCHITECTURE.md)
- [Roadmap](docs/ROADMAP.md)
- [UI direction](docs/UI_PLAN.md)
- [Agent conventions](AGENTS.md)

## Stack at a glance

Vite 8 · React 19 · TypeScript 7 · custom WebGL2 compositor · WebCodecs + mediabunny ·
Web Audio API · MediaPipe Tasks Vision · transformers.js (Whisper) · Zustand + Immer ·
Tailwind CSS 4 · OPFS + IndexedDB · vite-plugin-pwa · Vitest + Playwright · Biome · pnpm.

## Browser support

Chromium-first (Chrome/Edge): screen capture, Document Picture-in-Picture and WebCodecs are all
available and the app is designed for 60 fps. Safari and Firefox render the editor, but recording
and MP4 encoding support varies. The app degrades with clear errors instead of broken files.
