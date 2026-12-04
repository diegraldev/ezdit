# Stack

Chosen December 2026, pinned in `package.json` / `pnpm-lock.yaml`. Every pick optimizes for one of:
60 fps editing, hardware media, small bundle, or a small team shipping in parallel.

## Core

| Area            | Choice     | Version | Why                                                                                              |
| --------------- | ---------- | ------- | ------------------------------------------------------------------------------------------------ |
| Build           | Vite       | 8.4     | Instant HMR, first-class workers/wasm, simple static output on Vercel.                           |
| UI              | React      | 19.3    | Largest ecosystem for editor chrome; concurrent rendering; compiler-friendly.                    |
| Language        | TypeScript | 7.0     | Native compiler, strict mode, much faster typecheck in CI.                                       |
| Package manager | pnpm       | 11.10   | Strict dependency graph, content-addressed store, fast CI. Bun is not installed in the team env. |
| Lint + format   | Biome      | 2.6     | One Rust binary for lint/format/imports; avoids the ESLint 10 + typescript-eslint + TS 7 matrix. |

## Rendering

| Area               | Choice                                                                                                                         | Why                                                                                                                                                                                                                                                           |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Compositor         | **Custom WebGL2** (`src/engine/render`)                                                                                        | One background pass + one textured quad per layer. Direct `VideoFrame`/canvas textures, rounded-corner SDF in the fragment shader, zero scene-graph overhead, 60 fps with predictable frame cost. WebGPU is feature-detected for later effects, not required. |
| Rejected: PixiJS   | Scene graph, batching and filters are convenient but add overhead and a large API surface for what is essentially 10–30 quads. |
| Rejected: Canvas2D | CPU-bound compositing and per-frame `drawImage`; cannot hold 60 fps at 1080p with effects.                                     |
| Preview loop       | `requestAnimationFrame` + plain observable transport                                                                           | Playhead updates bypass React entirely; only document state renders React.                                                                                                                                                                                    |

## Media

| Area          | Choice                                | Why                                                                                                                                               |
| ------------- | ------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| Decode/encode | **WebCodecs**                         | Hardware decode/encode, frame-accurate timestamps, no JS codec cost.                                                                              |
| Container/mux | **mediabunny** 1.66                   | Pure TS MP4/WebM/MKV demux + mux, streaming reads, `CanvasSource`, `AudioBufferSource`, `VideoSampleSink`; tree-shakable. Successor to mp4-muxer. |
| Fallback      | ffmpeg.wasm (lazy)                    | Only for files the browser cannot decode; requires SharedArrayBuffer, large, slower. Never on the hot path.                                       |
| Audio         | Web Audio API                         | Sample-accurate playback graph and `OfflineAudioContext` mixdown with gain automation.                                                            |
| Sync          | Timeline seconds, `sourceIn` per clip | One clock; every clip maps timeline → source time with a pure function.                                                                           |

## AI

| Area         | Choice                                                            | Why                                                                                                     |
| ------------ | ----------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| Webcam matte | **MediaPipe Tasks Vision** `ImageSegmenter` (selfie multiclass)   | GPU, small WASM, 30–60 fps, confidence mask maps directly to alpha. Self-hosted under `/public/models`. |
| Subtitles    | **transformers.js 4.3** + Whisper (`onnx-community/whisper-base`) | WebGPU inference, word-level timestamps, ONNX weights cached locally. Lazy-loaded.                      |

## State and data

| Area        | Choice                                    | Why                                                                                                                                           |
| ----------- | ----------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| Store       | **Zustand 5** + Immer                     | Tiny, no provider, selector subscriptions; Immer gives structural sharing.                                                                    |
| History     | Snapshot stack (100 entries) in the store | Every edit is one undoable commit; document state is small (media stays in OPFS).                                                             |
| Transport   | Plain observable class                    | 60 Hz playhead must not re-render React.                                                                                                      |
| Large media | **OPFS**                                  | Large blobs, streaming writes, no 2 GB IDB limits, private to the origin.                                                                     |
| Metadata    | **IndexedDB** via `idb`                   | Projects, thumbnails, ML cache keys; structured and transactional.                                                                            |
| Timeline UI | Custom React + DOM clips, canvas waveform | No library supports stacked A/V tracks + keyframes + direct manipulation. DOM + transforms is fast and accessible; canvas only for waveforms. |

## App shell

| Area       | Choice                                      | Why                                                                                              |
| ---------- | ------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| Styling    | Tailwind CSS 4                              | Token-driven dark UI, tiny runtime, fast iteration.                                              |
| Primitives | Radix UI (add per component) + lucide-react | Accessible dialogs/menus without a heavy design system.                                          |
| PWA        | vite-plugin-pwa 2 + Workbox                 | Manifest, install prompt, offline shell, cache versioning. Media and models are never precached. |
| Tests      | Vitest 5 + Playwright 1.65                  | Unit tests for pure engine logic, Chromium E2E for the editor shell.                             |
| CI         | GitHub Actions                              | typecheck → lint → test → build on every push.                                                   |

## Deployment

- Vercel static build (`vite build`), SPA rewrite, long-cache hashed assets.
- `vercel.json` sets `Cross-Origin-Opener-Policy: same-origin` and
  `Cross-Origin-Embedder-Policy: require-corp` on every route.
- Cross-origin isolation enables `SharedArrayBuffer`, wasm threads and ffmpeg.wasm. Consequence:
  third-party scripts, fonts and images must be self-hosted or served with CORP/CORS. The app ships
  system fonts and hosts its own ML assets.
- Service worker precaches the app shell only; recordings, exports and model weights stay out.

## Deliberate omissions

- No Next.js: the editor is a single client-side route; SSR adds nothing and complicates workers.
- No Redux/XState: document edits are plain immutable functions; a snapshot stack is enough.
- No zundo: history is a 30-line commit wrapper, easier to reason about with async media jobs.
- No component library runtime: Tailwind + a handful of local primitives keeps the bundle small.
