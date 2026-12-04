<p align="center">
  <img src="assets/icon.svg?v=7" width="200" alt="ezdit" />
</p>

<h1 align="center">ezdit</h1>

<p align="center">
  <strong><a href="https://ezdit.gotors.dev">ezdit.gotors.dev</a></strong> — a fast, local-first video editor for software demos.<br />
  Record, auto-zoom, caption, matte and export a hardware-encoded MP4. Nothing is uploaded.
</p>

## What it does

- **Record** screen, tab or window, webcam, microphone and system audio, with a floating control
  panel and chunked writes to OPFS.
- **Auto-zoom** from real clicks: the desktop companion streams global mouse telemetry, the editor
  turns click clusters into editable zoom blocks on the Effects lane.
- **Keys**: telemetry becomes editable keystroke chips on a Keys lane and click/typing SFX clips on
  SFX audio tracks, with a subtle burned-in overlay you can move, trim or switch off.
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
pnpm dev          # editor at http://localhost:5173/editor/
pnpm dev:landing  # landing at http://localhost:5173/
pnpm preview      # both at http://localhost:4173/
```

Requires Node 22.12+ and pnpm 11. The marketing page lives at `/`; the editor lives at
`/editor/`. See [docs/LANDING.md](docs/LANDING.md) for the routing contract and design notes.

| Command              | What it does                                  |
| -------------------- | --------------------------------------------- |
| `pnpm dev`           | Editor dev server with COOP/COEP headers      |
| `pnpm dev:landing`   | Landing dev server (no editor)                |
| `pnpm build`         | Typecheck, build the editor, then the landing |
| `pnpm build:editor`  | Typecheck + editor build only                 |
| `pnpm build:landing` | Landing build only                            |
| `pnpm preview`       | Serve the combined production build           |
| `pnpm typecheck`     | `tsc --noEmit`                                |
| `pnpm lint`          | Biome lint + format check                     |
| `pnpm format`        | Biome auto-format                             |
| `pnpm test`          | Vitest unit tests                             |
| `pnpm test:e2e`      | Playwright smoke tests                        |

## Desktop mouse companion

Browsers cannot see the pointer outside their tab. For global auto-zoom, run the optional
`ezdit-companion` tray app (Linux also shows a compact panel); ezdit detects and pairs with it
automatically, so there is no token to copy.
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
