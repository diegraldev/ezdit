# AGENTS.md

## Project

**ezdit** is a local-first, 100% in-browser video editor for software demos. It records screen,
webcam, mic and system audio, then edits with auto-zoom, cursors, backgrounds, captions and
webcam mattes, and exports MP4 with WebCodecs. Deployed as a PWA on Vercel.

## Stack

Vite 8 · React 19 · TypeScript 7 · custom WebGL2 compositor · WebCodecs + mediabunny ·
Web Audio API · MediaPipe · transformers.js · Zustand + Immer · Tailwind 4 · OPFS/IndexedDB ·
vite-plugin-pwa · Vitest + Playwright · Biome · pnpm 11.

Native desktop port (Rust + Rune workspace under `crates/`): see [Rust.md](Rust.md) for the plan,
crate map and conventions; do not edit the TS app for Rust work.

## Commands

```bash
pnpm dev         # dev server (COOP/COEP on)
pnpm build       # tsc --noEmit && vite build
pnpm typecheck   # tsc --noEmit
pnpm lint        # biome check . (lint + format)
pnpm lint:fix    # biome check --write .
pnpm test        # vitest run
pnpm test:e2e    # playwright (needs `pnpm exec playwright install chromium`)
```

## Folder map

| Path                   | Owns                                            |
| ---------------------- | ----------------------------------------------- |
| `src/app`              | shell, header, shortcuts, global styles         |
| `src/editor/timeline`  | timeline UI, ruler, clips, playhead math        |
| `src/editor/preview`   | preview canvas, selection overlay, viewport fit |
| `src/editor/inspector` | property panel                                  |
| `src/engine/render`    | WebGL2 compositor, shaders, color               |
| `src/engine/media`     | decode/seek, media time mapping                 |
| `src/engine/audio`     | mixdown, fades, Web Audio graph                 |
| `src/engine/export`    | MP4 pipeline, codec selection, download         |
| `src/engine/autoedit`  | auto-zoom, cursor smoothing, motion blur        |
| `src/recorder`         | display capture, Document PiP, control panel    |
| `src/ml`               | webcam matte, Whisper transcription             |
| `src/state`            | schema, ops, store, history, transport          |
| `src/storage`          | OPFS media, IndexedDB projects                  |
| `src/ui`               | design-system primitives                        |

Docs live in `docs/`. Do not add long-form docs elsewhere.

## Conventions

- TypeScript strict; no `any`, no non-null assertions in app code. Use `unknown` + narrowing.
- Functional components only. No class components. Keep React state out of hot paths.
- Immutable updates through `src/state/ops.ts`; every user edit is one undo entry.
- Pure logic in `engine/*` must be framework-free and unit-testable.
- Imports use the `@/` alias. Biome owns formatting and import order.
- Name files by role: `Compositor.ts`, `exportMp4.ts`, `useShortcuts.ts`.
- Errors surface as user-readable messages; never fail silently.

## Performance rules

- Preview target: 60 fps at 1080p. Budget 16.6 ms/frame; no allocations in the render loop.
- The playhead and canvas never re-render React. Subscribe directly, write DOM styles.
- React renders document state only; transport is a plain observable.
- One draw call per visible layer; upload a texture only when its source frame changes.
- Decode on demand with mediabunny; never hold whole videos in memory.
- Lazy-load ML, ffmpeg.wasm and heavy exporters with dynamic `import()`.

## Definition of done

`pnpm typecheck`, `pnpm lint`, `pnpm test` and `pnpm build` all pass. New pure logic has tests.
Public APIs are typed and documented in `docs/ARCHITECTURE.md` when they cross workstreams.
