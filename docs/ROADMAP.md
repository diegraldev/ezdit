# Roadmap

Milestones are ordered by dependency, but workstreams inside a phase run in parallel. Each
workstream owns disjoint files. One workstream = one branch = one PR.

## Parallelization rules

1. `src/state/schema.ts` and `docs/ARCHITECTURE.md` are **frozen contracts**. Change them only with
   a short RFC in the PR that touches both, and announce it to every active workstream.
2. Never edit files outside your workstream. Shared config (`package.json`, `vite.config.ts`,
   `biome.json`, `tsconfig.json`, `vercel.json`, `src/main.tsx`) is owned by WS-0; request changes
   through a small WS-0 PR.
3. New dependencies are added one at a time, with bundle-size and licence noted in the PR.
4. Every PR runs `pnpm typecheck && pnpm lint && pnpm test && pnpm build`. New pure logic has tests.
5. Integration happens on `main` behind capability flags, not long-lived branches.

## Phase 0 — Foundation (done)

Shell, schema, store, WebGL2 preview, timeline skeleton, recorder panel, exporter, storage, docs,
CI. This is the contract every workstream builds against.

## Phase 1 — Core editing (parallel)

| WS                              | Owns (files)                                             | Depends on | Deliverable                                                                                       |
| ------------------------------- | -------------------------------------------------------- | ---------- | ------------------------------------------------------------------------------------------------- |
| **WS-1 State & persistence**    | `src/state/**`, `src/storage/**`, `src/state/*.test.ts`  | WS-0       | Project save/load/autosave, media asset registry, migrations, undo tests.                         |
| **WS-2 Media engine**           | `src/engine/media/**`                                    | WS-0       | Import, metadata, thumbnails, seek/scrub cache, audio decode, frame provider API.                 |
| **WS-3 Renderer**               | `src/engine/render/**`, `src/editor/preview/viewport.ts` | WS-0       | Real clip compositing (transforms, opacity, radius, fades), background textures, shadows, 60 fps. |
| **WS-4 Recorder**               | `src/recorder/**`                                        | WS-0       | Screen/webcam/mic/system recording, Document PiP panel, chunked OPFS writes, device pickers.      |
| **WS-5 Timeline**               | `src/editor/timeline/**`                                 | WS-0       | Multi-track editing, snapping, cross-track drag, trim, split, waveforms, virtualized tracks.      |
| **WS-10 Shell & design system** | `src/app/**`, `src/ui/**`                                | WS-0       | Media bin, inspector sections, export dialog, empty states, keyboard map, responsive shell.       |

**Exit:** import a local MP4, place it on the timeline, preview it with correct timing, save and
reload the project.

## Phase 2 — Signature features (parallel)

| WS                           | Owns (files)                                                                                                | Depends on | Deliverable                                                                                         |
| ---------------------------- | ----------------------------------------------------------------------------------------------------------- | ---------- | --------------------------------------------------------------------------------------------------- |
| **WS-6 Preview interaction** | `src/editor/preview/SelectionOverlay.tsx`, `src/editor/preview/gestures.ts`, `src/editor/preview/*.test.ts` | WS-3       | Drag/resize/rotate, snapping guides, aspect lock, keyframe capture, multi-select.                   |
| **WS-7 Auto-edit**           | `src/engine/autoedit/**`                                                                                    | WS-1, WS-3 | Auto-zoom keyframes from pointer/click logs, cursor styling, smoothing, motion blur, apply/undo.    |
| **WS-8 ML**                  | `src/ml/**`, `public/models/README.md`                                                                      | WS-1, WS-3 | Webcam matte pipeline and Whisper transcription with word timings, model download/cache UI.         |
| **WS-9 Export**              | `src/engine/export/**`, `src/engine/audio/**`                                                               | WS-2, WS-3 | Offline frame render, audio mixdown, MP4 export with fades/crossfade, progress/cancel, OPFS stream. |
| **WS-11 PWA, CI, deploy**    | `public/**` (except models), `.github/**`, `vercel.json`, `e2e/**`                                          | WS-0       | Install/offline flow, CI e2e, Vercel previews, COOP/COEP smoke test, Lighthouse budget.             |

**Exit:** record a 60 s demo, auto-zoom it, add captions, export a 1080p MP4 that plays everywhere.

## Phase 3 — Integration and polish

Single owner per slice, sequential if files overlap:

- Wire recorder output into the media registry and timeline (WS-4 + WS-1).
- Webcam matte as a render pass + background replacement (WS-8 + WS-3).
- Auto-zoom/cursor applied to real pointer logs captured during recording (WS-7 + WS-4).
- Crossfade transition + fade-from/to-black in preview and export (WS-3 + WS-9).
- Caption editing UI, style presets, burn-in during export (WS-8 + WS-10 + WS-9).
- Backgrounds: image/video upload, animated presets, padding/shadow presets (WS-3 + WS-10).

## Phase 4 — Performance and launch

- Frame-time profiling, texture cache tuning, worker offload for segmentation and waveform peaks.
- 4K project support and adaptive preview resolution.
- Crash recovery (autosave replay), export resume, storage quota UX.
- Accessibility pass, keyboard-only editing, reduced motion.
- Cross-browser capability matrix, Safari/Firefox messaging, real-device testing.
- Public launch: landing page, sample project, demo video, changelog.

## Milestone checklist

| Milestone       | Definition of done                                                         |
| --------------- | -------------------------------------------------------------------------- |
| M1 — Editable   | Import + timeline + preview + save/load, green CI, 60 fps preview.         |
| M2 — Recordable | Screen/webcam/mic recording lands as separate tracks with PiP panel.       |
| M3 — Exportable | 1080p H.264/AAC MP4 with audio, fades and progress; first end-to-end demo. |
| M4 — Beautiful  | Auto-zoom, cursor, backgrounds, webcam matte, captions.                    |
| M5 — Launch     | Perf budget met, PWA installable, docs complete, public demo.              |

## Workstream summary

- **WS-1** State & persistence
- **WS-2** Media engine
- **WS-3** Renderer
- **WS-4** Recorder
- **WS-5** Timeline
- **WS-6** Preview interaction
- **WS-7** Auto-edit
- **WS-8** ML
- **WS-9** Export & audio
- **WS-10** Shell & design system
- **WS-11** PWA, CI, deploy
