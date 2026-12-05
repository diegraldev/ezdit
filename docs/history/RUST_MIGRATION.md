# ezdit desktop migration plan (archive)

> **Status: completed.** This is the historical plan that drove the TypeScript PWA → Rust + Rune
> rewrite. It is kept as a decision record; the current documentation is
> [ARCHITECTURE.md](../ARCHITECTURE.md), [STACK.md](../STACK.md) and [AGENTS.md](../../AGENTS.md).
> Paths and task states below describe the migration as it happened, not today's tree.

> Migrate ezdit from a browser PWA (React + WebGL2 + WebCodecs) to **one native desktop app for
> Windows, macOS and Linux**, written in Rust with **Rune (`anomalyco/rune`)** for the UI. This
> file is the single source of truth for the orchestrator and every sub-agent. Sections 0–9 are
> **frozen** during execution; only §10 (status) at the end changes. Keeping the start of the file
> unchanged lets prompt caching reuse it.

---

## 0. How to use this file (orchestrator)

1. Read the whole file once. Sub-agents read **only** the Agent preamble (§3, between the markers)
   plus **their own task card** (§5). Never paste the whole file into a brief.
2. Run the waves in §6 in order. Inside a wave, launch the task cards in parallel; each card has a
   disjoint write scope.
3. Use the brief template in §7.3 exactly as written. The fixed part comes first and the variable
   part (task id, branch) comes last, so the shared prefix stays cacheable.
4. After each merge, add one line to §10. Do not edit §0–§9; record changes to the plan as an
   "Amendment" row in §10.
5. Gates (G0, G1, G2) are hard stops. Do not start a later wave until its gate is green.

---

## 1. Stack decision

### 1.1 Verdict

**Rust everywhere + `wgpu` compositor + FFmpeg (LGPL, hardware decode/encode) + `Rune`
(`anomalyco/rune`) UI.** Platform capture uses native APIs: ScreenCaptureKit, Windows Graphics
Capture and the xdg-desktop-portal with PipeWire. Distribution is **$0 open-source** via unsigned
GitHub Releases (code signing is optional).

The speed comes from the **engine**: decoded frames go **decoder → GPU texture → compositor →
screen with no process or IPC boundary and no copies through a webview**. Rune renders natively on
the GPU (`wgpu` on Linux/Windows, Metal on macOS), supports zero-copy video surfaces
(`NativeSurface`), gives us Screen-Studio-grade polish (Flexbox/Grid via `Taffy`, `Parley`
typography, 120 Hz analytic spring animations), and includes a **native headless mode** built so
AI agents can test and verify the UI autonomously.

### 1.2 Options compared

| Option                      | Preview frame path                                                                                     | Linux / Wayland                                                        | Visual polish                                                           | Agent-friendliness                                                                                                    | Verdict                         |
| --------------------------- | ------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------- | ----------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- | ------------------------------- |
| **Rune (`anomalyco/rune`)** | `wgpu` / raw Metal with `NativeSurface` (zero-copy video/compositor surface).                          | Good (`wgpu` + native windowing; validated in S1).                     | **Highest** (Taffy Flexbox/Grid, Parley text, 120 Hz analytic springs). | **Best** (headless PNG + element-tree dump + virtual clock). Pre-release API mitigated by pinned rev + `RUNE_API.md`. | **Chosen**                      |
| Iced                        | `shader` widget on the same `wgpu` device. Zero copy.                                                  | Strong (COSMIC desktop is built on it).                                | High                                                                    | Medium (Elm boilerplate).                                                                                             | Rejected (Rune committed)       |
| egui + eframe (`wgpu`)      | Same `wgpu` device. Zero copy.                                                                         | Good (`winit`).                                                        | Medium (takes heavy styling not to look like a dev tool).               | High (mature corpus).                                                                                                 | Rejected (lower visual ceiling) |
| Tauri 2 + React UI          | Frames must cross into webview (~500 MB/s at 1080p60 RGBA) or sit under a fragile transparent webview. | **Weakest**: WebKitGTK lacks WebCodecs and has inconsistent GPU accel. | High (web).                                                             | High                                                                                                                  | Rejected for the hot path       |
| GPUI (Zed)                  | Custom renderer; no portable public API for custom `wgpu` video surfaces.                              | OK                                                                     | Very high                                                               | Low (sparse docs, churn).                                                                                             | Rejected                        |
| Slint                       | `wgpu` texture import behind an unstable feature.                                                      | Good                                                                   | Good                                                                    | Low–medium (custom DSL).                                                                                              | Rejected                        |

### 1.3 Full stack ($0 open-source, no paid licences)

| Area            | Choice                                                                                                                                                                      | Notes                                                                                                                                    |
| --------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| Language        | Rust stable, edition 2024, `rust-toolchain.toml` pinned                                                                                                                     | Pin the latest stable at T0.1.                                                                                                           |
| UI              | **`rune`** (`anomalyco/rune`, MIT), pinned to a specific git `rev` in `[workspace.dependencies]`                                                                            | Taffy layout, Parley text, AccessKit a11y, 120 Hz springs, native headless testing (tree dumps + scripted inputs + virtual clock + PNG). |
| GPU             | `wgpu` (Vulkan / Metal / DX12), WGSL shaders                                                                                                                                | Port the GLSL ES in `shaders.ts` to WGSL; use `naga` GLSL→WGSL for a first pass, then clean up by hand.                                  |
| Text in renders | `cosmic-text` (or `parley` shared with Rune)                                                                                                                                | Captions and keystroke chips are rasterised only when they change, as today.                                                             |
| Decode / encode | FFmpeg via `ffmpeg-next` (`rsmpeg` acceptable); OS hwaccel (VAAPI/Vulkan/CUDA, VideoToolbox, D3D11VA) and OS hw encoders (NVENC/QSV/AMF/VAAPI/VideoToolbox/MediaFoundation) | **$0, LGPL build dynamically linked.** No GPL x264/x265. Software fallback: OpenH264 (BSD) + SVT-AV1/rav1e.                              |
| Audio I/O       | `cpal` (output, mic, WASAPI loopback), `rubato` (resample), `rtrb` (lock-free ring)                                                                                         | The audio clock is the master transport clock during playback.                                                                           |
| Screen capture  | Windows: Windows.Graphics.Capture (`windows` crate). macOS: ScreenCaptureKit. Linux: `ashpd` portal + `pipewire`                                                            | Evaluate the `scap` crate in spike S2; keep our own trait either way.                                                                    |
| System audio    | WASAPI loopback · ScreenCaptureKit audio (macOS 13+) · PipeWire monitor node                                                                                                | Replaces the browser capability matrix in `docs/RECORDER.md`.                                                                            |
| Webcam          | `nokhwa` or native (MediaFoundation / AVFoundation / PipeWire-V4L2)                                                                                                         | Decided by spike S2.                                                                                                                     |
| Global input    | Companion backends move into the app: `rdev` (Win/mac/X11) and `evdev` (Wayland); Wayland cursor position comes from PipeWire cursor metadata                               | No more loopback server, pairing token or Origin checks.                                                                                 |
| Global hotkeys  | `global-hotkey` (Win/mac/X11), GlobalShortcuts portal (Wayland)                                                                                                             | Start/stop recording without the HUD.                                                                                                    |
| ML              | `whisper-rs` (whisper.cpp; Vulkan/Metal/CUDA features) for captions; `ort` (ONNX Runtime; DirectML/CoreML/CUDA EPs) for the webcam matte                                    | MediaPipe selfie segmenter converted to ONNX (Apache-2.0). Avoid GPL models (e.g. RVM).                                                  |
| Persistence     | Project bundle folders on disk + `serde_json`; `directories` for app paths; atomic writes (temp + rename)                                                                   | Replaces OPFS and IndexedDB.                                                                                                             |
| Errors / logs   | `thiserror` (libs), `anyhow` (bins/xtask only), `tracing` + rolling log file                                                                                                | Every error has a user-readable `Display`.                                                                                               |
| Profiling       | `profiling` crate → `puffin` / Tracy                                                                                                                                        | Frame budget visible in dev builds.                                                                                                      |
| File dialogs    | `rfd`                                                                                                                                                                       | Native open/save dialogs.                                                                                                                |
| Packaging       | `cargo-packager` (NSIS/MSI, `.app`/`.dmg`, AppImage/`.deb`/`.rpm`) + Flatpak manifest                                                                                       | Published unsigned on GitHub Releases ($0). Code signing is optional and never blocks releases.                                          |
| Quality         | `rustfmt`, `clippy -D warnings`, `cargo-nextest`, `cargo-deny` (licences + advisories), `insta`                                                                             | Replaces Biome, Vitest and Playwright.                                                                                                   |

---

## 2. Target architecture

### 2.1 Workspace layout

```
Cargo.toml                 # workspace; [workspace.dependencies] pre-declared by T0.1 (incl. pinned rune rev)
rust-toolchain.toml  rustfmt.toml  clippy.toml  deny.toml  .cargo/config.toml
crates/
  ezdit-core/        # ids, time (f64 s), geometry, Transport, UserError, TelemetryTrack contract
  ezdit-model/       # project schema, migrations, pure ops, history/transactions, timeline↔source
  ezdit-scene/       # PURE scene builder, render math, captions/keystroke layout, blur resolve
  ezdit-autoedit/    # PURE auto-zoom, camera, cursor path, speed map, keystroke chips, SFX plan, reframe
  ezdit-telemetry/   # PURE fuse, screen map, (optional) cursor vision
  ezdit-editor/      # PURE editor logic: timeline math, pending ops, selection, snapping, gestures, timecode, shortcuts, placement
  ezdit-storage/     # project bundles, library index, autosave, media registry, caches
  ezdit-media/       # FFmpeg probe/decode/seek, frame cache, filmstrips, waveforms, audio decode
  ezdit-render/      # wgpu compositor + WGSL passes; consumes ezdit-scene
  ezdit-audio/       # envelope/schedule planning (pure) + cpal playback + offline mixdown
  ezdit-export/      # offscreen render → NV12 → hw encoder → MP4 mux
  ezdit-capture/     # screen/webcam/mic/system audio per OS + recording session
  ezdit-input/       # global mouse/keys (ex-companion backends), permissions probes
  ezdit-ml/          # whisper, matte, VAD, model manager
  ezdit-app/         # binary `ezdit`: Rune shell, timeline, preview, inspector, dialogs, HUD
    RUNE_API.md      # ≤150-line frozen Rune cheatsheet for the pinned rev (written in S1; saves tokens for all UI agents)
assets/              # fonts (Geist, Geist Mono), sounds (click/typing WAV), icons, cursors
fixtures/golden/     # JSON fixtures exported from the TS implementation (T0.3)
packaging/           # cargo-packager config, Flatpak manifest, Info.plist
xtask/               # cargo xtask: golden, package, bundle-ffmpeg
spikes/              # throwaway spike code (deleted at T5.2)
```

Dependency direction (enforced in review): `ezdit-app → ezdit-editor → {model, scene, autoedit,
telemetry} ← engines {media, render, audio, export, capture, input, ml} → {storage, core}`.
Engines never depend on Rune. Pure crates (`core, model, scene, autoedit, telemetry, editor`, plus
`audio::plan`) do no I/O, spawn no threads and use `#![forbid(unsafe_code)]`.

### 2.2 Runtime model

```
UI thread (Rune, reactive + 120 Hz springs) ──reads──► Transport (atomics: time f64 bits, playing, rate)
   │ NativeSurface / shared wgpu texture: compositor.render(scene, t) → zero-copy preview
   │ sends commands ─► Store (Project + history; Arc + make_mut structural sharing)
Decode pool (1 worker per active asset) ──NV12/YUV frames──► FrameCache ──upload on change──► textures
Audio thread (cpal callback, realtime: no alloc/locks) ◄── rtrb commands; drives Transport clock
Export thread: own Compositor (offscreen) → GPU RGB→NV12 → async readback ×3 → encoder → muxer
Capture threads: per source → hw encoder → fragmented MP4 on disk; input hooks → telemetry log
ML threads: whisper / matte (lazy-initialised; never on the preview path)
```

- The preview still renders the **same scene description** as export (WYSIWYG invariant).
- Idle means ~0% CPU: Rune redraws only while playing, animating springs, or handling input.
- Frames: v1 uploads Y and UV planes (R8 + RG8) and converts in WGSL. Platform zero-copy interop
  (DMA-BUF / IOSurface / D3D11 shared handles) is an optional optimisation (T4.4).

### 2.3 Project format (replaces OPFS + IndexedDB)

```
~/Videos/ezdit/<Name>.ezdit/        # bundle folder (user-movable)
  project.json                      # same camelCase schema; PROJECT_VERSION 2 adds `assets`
  media/<assetId>.<ext>             # copied on import by default ("link instead" stores abs path + fingerprint)
  telemetry/<assetId>.json          # recording telemetry (same contract as today)
  cache/                            # regenerable: filmstrips, peaks, matte caches, proxies
<app data>/library.json             # recent bundles, last opened
<app data>/models/                  # whisper / matte models (sha256 verified)
<app data>/logs/
```

- Schema v1 → v2 migration: `Project.assets?: MediaAsset[]` (id, name, relPath | absPath,
  fingerprint, metadata). Unknown fields still round-trip (`#[serde(flatten)] extra`).
- Autosave keeps today's semantics: 600 ms debounce, newest-only, serialised atomic writes,
  `saving | saved | error` status.

### 2.4 TS → Rust mapping (read list for porting agents)

| TS today                                                                                      | Rust target                                                 | Notes                                                                                                  |
| --------------------------------------------------------------------------------------------- | ----------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| `src/state/{schema,migrations,factory,ops,projectStore,autosave,library,transport}.ts`        | `ezdit-model`, `ezdit-storage`, `ezdit-core`                | Zustand → `Store` struct; Immer → `Arc::make_mut`.                                                     |
| `src/engine/media/*Math.ts`, `time.ts`, `frameCache.ts`, `residentCache.ts`, `serialQueue.ts` | `ezdit-media` (logic), `ezdit-model` (`timeline_to_source`) | mediabunny/WebCodecs → FFmpeg.                                                                         |
| `src/engine/render/{math,layout}.ts`, `src/engine/{captions,keystrokes,effects}`              | `ezdit-scene`                                               | Pure; golden tests.                                                                                    |
| `src/engine/render/{compositor,shaders,*Pass,texture,gl,color}.ts`                            | `ezdit-render`                                              | WebGL2 → wgpu, GLSL → WGSL.                                                                            |
| `src/engine/autoedit/**`                                                                      | `ezdit-autoedit`                                            | Pure; golden tests.                                                                                    |
| `src/engine/telemetry/{fuse,screenMap,cursorVision}.ts`                                       | `ezdit-telemetry`                                           | `companionClient`, `protocol`, `clockSync` are **dropped**.                                            |
| `src/engine/audio/**`                                                                         | `ezdit-audio`                                               | Web Audio → cpal + own mixer.                                                                          |
| `src/engine/export/**`                                                                        | `ezdit-export`                                              | CanvasSource → wgpu readback + FFmpeg.                                                                 |
| `src/recorder/**`                                                                             | `ezdit-capture` (+ HUD in `ezdit-app`)                      | `pipPanel`, `controlPanel`, `systemAudio` matrix, `mime` are **dropped**.                              |
| `companion/src/{backend/*,keys,platform}.rs`                                                  | `ezdit-input`                                               | `server, hub, token, origin, protocol, tray, install, single_instance, gui` **dropped**.               |
| `src/ml/**`                                                                                   | `ezdit-ml`                                                  | transformers.js → whisper.cpp; MediaPipe → ONNX.                                                       |
| `src/editor/{timeline,preview,keys}/*.ts` (non-TSX)                                           | `ezdit-editor`                                              | Pure logic.                                                                                            |
| `src/app/**`, `src/editor/**/*.tsx`, `src/ui/**`                                              | `ezdit-app`                                                 | React → **Rune** (upgraded native UX, not a 1:1 web clone). Tokens from `src/app/styles.css` `@theme`. |

---

## 3. Agent preamble (frozen contract)

<!-- AGENT-PREAMBLE:START -->

**Project.** ezdit is a fast, local-first desktop video editor for software demos. It records the
screen, webcam, mic and system audio, then edits with auto-zoom, styled cursors, backgrounds,
captions and webcam mattes, and exports MP4. We are migrating it from a TypeScript PWA to Rust +
Rune (`anomalyco/rune`). The TS code under `src/` is the **behavioural reference** until T5.2
deletes it. Port behaviour; do not port browser workarounds. In UI cards (Phase 3), you are
encouraged to **improve UX** using Rune's native capabilities (springs, crisp layout, smooth
interactions) rather than cloning web compromises.

**Read discipline (token budget — strict).**

- Read only: this preamble, your task card, the files in your card's _Read_ list (use line ranges),
  and the public `lib.rs` of crates you depend on.
- UI agents: read `crates/ezdit-app/RUNE_API.md` and `crates/ezdit-app/src/ui/mod.rs`. **Never
  crawl or dump the `rune` dependency source tree** unless a compiler error points to one specific
  file/line.
- Never read `node_modules/`, `dist/`, `target/`, `*.lock`, `docs/ui/*.png` (unless your card
  names one screenshot), or `src/**` files outside your Read list.
- Prefer `rg -n` with paths over listing directories. Use golden fixtures in `fixtures/golden/`
  instead of reading TS tests.
- Run quiet commands: `cargo check -p <crate> -q --message-format=short 2>&1 | head -60`,
  `cargo nextest run -p <crate> --status-level fail`.
- **Rune headless test discipline (saves vision tokens):** verify layout, focus, and state using
  Rune's **text element-tree dump + scripted inputs + virtual clock** first. Render and inspect at
  most **1–2 PNGs per UI card** as a final visual sanity check — never iterate in a screenshot loop.

**Write discipline.**

- Write only inside your card's _Write_ scope. Root `Cargo.toml` and `Cargo.lock` belong to the
  orchestrator. If you need a new dependency, add it to **your crate's** `Cargo.toml` (prefer
  `workspace = true` entries that already exist) and list it in the PR body with its licence.
- Public API changes in `ezdit-core` / `ezdit-model` need an "RFC" paragraph in the PR body; the
  orchestrator announces them to running agents.

**Rust conventions.**

- Edition 2024. `#![forbid(unsafe_code)]` in pure crates. `unsafe` only in FFI modules of media,
  capture, input and render interop, each with a `// SAFETY:` comment.
- No `unwrap()`/`expect()`/`panic!` outside tests (`clippy::unwrap_used`, `expect_used` deny).
  Use `Result` with `thiserror` enums whose `Display` is one actionable sentence a user can read.
  Never fail silently: errors reach a toast or status line and are logged with `tracing`.
- Time is `f64` seconds on the timeline; GPU values are `f32`. `timeline_to_source(clip, t)` is
  the only timeline→source mapping; the speed map is the only output↔source mapping.
- Serde: `#[serde(rename_all = "camelCase")]`; keep unknown fields with
  `#[serde(flatten)] extra: serde_json::Map<String, Value>`; JSON must round-trip the TS files.
- Edits are pure functions in `ezdit-model::ops` that return the input unchanged (`Arc::ptr_eq`)
  when nothing changes. One user edit = one undo entry (history cap 100); gestures use
  `begin/commit/cancel_transaction`.
- Files are named by role in snake_case: `compositor.rs`, `export_mp4.rs`, `auto_zoom.rs`.
  Public items get rustdoc.

**Performance rules.**

- Preview: 1080p60 with all effects, CPU < 2 ms and GPU < 4 ms per frame. **No allocations in the
  render loop or the audio callback** (pools and preallocated buffers; a counting-allocator test
  guards it).
- The UI thread never blocks on I/O, decoding, encoding or ML; use channels and worker threads.
- One draw call per visible layer. Upload a texture only when its source frame changes.
- Decode on demand; never hold whole videos in memory. The frame cache has a byte budget.
- ML and heavy codecs initialise lazily. Cold start to an interactive window is < 500 ms.

**Definition of done (every PR).**

```bash
cargo fmt --all --check
cargo clippy --workspace --all-targets -q -- -D warnings
cargo nextest run --workspace        # or: cargo test --workspace -q
cargo deny check                     # licences: no GPL/AGPL in the shipped binary
```

New pure logic has tests. Ported pure logic passes its golden fixtures. Cross-crate public APIs are
documented in `docs/ARCHITECTURE.md` (Rust section).

**Ship flow.** One task = one branch `rs-<task-id>-<slug>` = one PR. Commit →
`git fetch origin && git rebase origin/main`. For `Cargo.lock` conflicts, take `origin/main` and
re-run `cargo check`. Re-verify the DoD, push, then `gh pr create` with a short body (what / why /
how verified / new deps + licences). **Do not merge**; the reviewer agent merges. Final reply:
≤ 10 bullets (built, public APIs, known gaps), with this last line:
`PR <full URL>, head <SHA>, checks and reviews <state>`.

<!-- AGENT-PREAMBLE:END -->

---

## 4. What changes because we are no longer a web app

### 4.1 Removed (deleted in T5.2, after parity)

| Item                                                                                                                         | Why                                                                           |
| ---------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------- |
| `companion/`, `.github/workflows/companion.yml`, `docs/COMPANION.md`                                                         | The app reads global input itself; no loopback server, pairing or tray.       |
| `src/app/media/companion.ts`, `src/engine/telemetry/{companionClient,protocol,clockSync}.ts`                                 | Same process, same monotonic clock.                                           |
| PWA: `vite-plugin-pwa`, service worker, `public/pwa-*`, manifest, `workbox-window`                                           | Native install from GitHub Releases instead.                                  |
| Vercel editor hosting: `vercel.json` editor routes, COOP/COEP, Permissions-Policy, `/editor/` base, `scripts/serve-dist.mjs` | Editor is no longer web-hosted; `landing/` stays as a static download page.   |
| OPFS / IndexedDB / `localStorage` / Cache Storage (`src/storage/**`)                                                         | Bundles on disk + app data dir.                                               |
| Document PiP HUD, in-page overlay fallback, `getDisplayMedia` capability matrix, MIME negotiation                            | Native always-on-top HUD window; native capture APIs.                         |
| ffmpeg.wasm fallback, model CORS/CORP rules, `public/models/README.md` hosting notes                                         | Native FFmpeg; models downloaded by the app with sha256 checks.               |
| Vite, TS, React, Tailwind, Zustand, Immer, Biome, Vitest, Playwright, pnpm, `node_modules`, `e2e/`                           | Rust toolchain replaces them (keep minimal static build for `landing/` only). |

### 4.2 Changed & upgraded with Rune

- **UI/UX upgrade (not a 1:1 PWA clone):** Leverage Rune's 120 Hz spring animations (panel
  collapse, timeline zoom, popover/inspector transitions, recording countdown), crisp `Parley`
  typography, `Taffy` responsive layout, native OS drag-and-drop, native file dialogs, command
  palette / quick actions, and smooth direct manipulation on the preview canvas and timeline.
- **Recorder**: native capture with system audio on all 3 OS (Windows: WASAPI loopback; macOS:
  ScreenCaptureKit; Linux: PipeWire monitor). The HUD is excluded from capture on Windows
  (`WDA_EXCLUDEFROMCAPTURE`) and macOS (SCK excluded windows). On Linux it falls back to today's
  collapsed dot + `telemetry.hudRects` masking.
- **Cursor telemetry**: absolute positions on Win/mac/X11 via hooks; on Wayland via PipeWire
  `SPA_META_Cursor` (portal `cursor_mode = metadata`), with clicks/keys from evdev (`input` group).
  Cursor vision fusion becomes a fallback only (T1.3 decides from spike S2).
- **Permissions onboarding**: macOS Screen Recording, Camera, Mic, Accessibility / Input
  Monitoring (Info.plist strings); Linux `input` group check; each with a one-sentence fix in the
  UI.
- **Landing (`landing/`)**: kept as a static download page pointing to GitHub Releases (with
  install instructions for unsigned macOS/Windows builds).
- **Docs**: `AGENTS.md`, `README.md`, `docs/{ARCHITECTURE,STACK,ROADMAP,RECORDER,PRODUCT,UI_PLAN}.md`
  are rewritten for Rust + Rune in T5.3.

### 4.3 Kept as-is (core behaviour)

The project JSON schema (plus v2 `assets`), every editing feature in `docs/PRODUCT.md`, auto-edit
algorithms and their defaults, compositor passes and their order, the dark bone + steel palette
and Geist fonts, the undo semantics, and the keyboard map.

---

## 5. Task cards

Card format: **Tier** (A = strongest model, architecture/FFI/GPU/Rune core; B = fast/cheap model,
mechanical ports/panels/docs/QA) · **Deps** · **Write** · **Read** · **Deliver** · **Verify**.
Size: S < 500, M 500–1500, L > 1500 changed lines (split L cards if a PR grows past ~2000 lines).

### Phase 0 — Foundation

### T0.1 Workspace scaffold & CI

- Tier A · Deps: none · Size M
- Write: `Cargo.toml`, `crates/*/` (stubs only: `Cargo.toml` + `lib.rs`/`main.rs`), `rust-toolchain.toml`,
  `rustfmt.toml`, `clippy.toml`, `deny.toml`, `.cargo/config.toml`, `xtask/`, `.github/workflows/rust.yml`,
  `.gitignore` (add `target/`), one line in `AGENTS.md` pointing to `Rust.md`.
- Read: §1.3, §2.1 of this file; `.github/workflows/ci.yml` (structure only).
- Deliver: workspace with all 15 crates compiling as empty stubs. `[workspace.dependencies]`
  pre-declares every dependency in §1.3 — including `rune` pinned to a specific `anomalyco/rune`
  git `rev` — so later agents rarely touch the root. Lints: `unwrap_used`/`expect_used` deny,
  `unsafe_code` forbid in pure crates. CI matrix: ubuntu / macos / windows with `fmt`, `clippy`,
  `nextest`, `deny`, sccache, FFmpeg dev libs installed per OS, and Mesa lavapipe on Linux for
  headless wgpu + Rune tests. Existing TS CI keeps running untouched.
- Verify: DoD commands green locally and in CI on 3 OS.

### T0.2 Core contracts & crate API skeletons

- Tier A · Deps: T0.1 · Size L
- Write: `crates/ezdit-core/**`, `crates/ezdit-model/src/{lib,schema,ids}.rs`, the public `lib.rs`
  surface of **every other crate** (traits/types/signatures with `todo!()` bodies and rustdoc).
  Also `docs/ARCHITECTURE.md` (new "Rust architecture" section).
- Read: `src/state/schema.ts`, `src/engine/render/types.ts`, `src/engine/autoedit/types.ts`,
  `src/engine/telemetry/types.ts`, `src/engine/export/types.ts`, `src/engine/media/types.ts`,
  `src/recorder/types.ts`, `src/ml/types.ts`, `src/state/transport.ts`.
- Deliver: serde schema identical to TS JSON (camelCase, flatten extra, `PROJECT_VERSION = 2` with
  the `assets` field from §2.3); `Transport`; `UserError`; `TelemetryTrack`. Key seams:
  `FrameSource` (render ← media), `MediaProvider`, `AudioSource`, `CaptureBackend`, `InputBackend`,
  `MatteSource`, `Encoder`, and a `Store` API (commands, history, transactions, subscribe). Each
  crate's `lib.rs` exposes its planned API so parallel agents code against signatures only. Also
  a `demo` feature in `ezdit-media` with a procedural `FrameSource` (port of `demoScene.ts`) so UI
  and render work without FFmpeg.
- Verify: `cargo check --workspace`; serde round-trip test on a TS-produced project JSON.

### T0.3 Golden fixtures from TS

- Tier B · Deps: T0.1 · Size M
- Write: `scripts/golden/**` (TS, run through vitest with `GOLDEN=1`), `fixtures/golden/**`.
- Read: the `*.test.ts` files of the modules listed in Deliver (only to pick representative inputs).
- Deliver: deterministic JSON `{ input, output }` cases per module: `state/ops`, `state/migrations`,
  `editor/timeline/{timelineMath,pendingOps,selection,timecode}`, `editor/preview/{gestures,viewport}`,
  `engine/autoedit/*`, `engine/captions/layout`, `engine/keystrokes`, `engine/effects/blur`,
  `engine/render/{math,layout}` (scene snapshots), `engine/audio/{envelope,schedule,mix,chunks}`,
  `engine/media/*Math`, `engine/telemetry/{fuse,screenMap}`, `ml/{vad,captionLayout,captionEdit,transcript}`,
  `app/media/placement`, `editor/keys/generate`. Add `fixtures/golden/README.md` with one line per
  file and float tolerance rules (1e-6 abs unless noted).
- Verify: `GOLDEN=1 pnpm vitest run scripts/golden` regenerates byte-identical files.

### T0.4 Spikes (throwaway, parallel) → Gate G0

Code lives in `spikes/<name>/` (separate small binaries inside the workspace, excluded from release).
Each spike writes a ≤ 15-line findings note into its PR body; the orchestrator copies the verdict to §10.

- **S1 Preview + Rune validation** (Tier A): Rune window embedding a `wgpu` compositor surface
  (`NativeSurface` / shared texture) playing a 1080p60 H.264 and a 4K30 HEVC file decoded by FFmpeg
  (hwaccel when available), NV12→RGB in WGSL, at a steady 60 fps. Also test: (a) secondary floating
  HUD window (or borderless overlay) on Linux Wayland/X11, and (b) Rune headless mode (element-tree
  dump + scripted input + PNG output) in CI. **Crucial deliverable:** write
  `crates/ezdit-app/RUNE_API.md` (≤ 150 lines) documenting the exact Rune API idioms for the pinned
  rev (views, state, Taffy layout, springs, custom canvas/surface, events, headless test harness)
  so all Phase 3 agents never need to read Rune's source code. **Pass:** 60 fps, < 30% of one core,
  scrub < 50 ms, headless mode green in CI, viable HUD path. **If blocked:** fix/patch the pinned
  Rune rev or adjust the surface/HUD integration inside S1 (do not switch UI frameworks).
- **S2-L / S2-M / S2-W Capture** (Tier A, one agent per OS): 30 s of full-screen 60 fps + system
  audio + mic → hardware-encoded fragmented MP4. Linux: portal + PipeWire with cursor metadata (log
  absolute cursor positions); evdev clicks. mac: SCK video + audio, own window excluded.
  Windows: WGC + WASAPI loopback, `WDA_EXCLUDEFROMCAPTURE` HUD. Evaluate `scap` and `nokhwa`.
  **Pass:** A/V drift < 40 ms over 30 s; the file survives a kill (fragmented MP4).
- **S3 Export** (Tier A): offscreen wgpu scene 1080p60 → compute RGB→NV12 → triple-buffered async
  readback → FFmpeg hardware H.264 → MP4. **Pass:** ≥ 3× realtime on hardware, ≥ 1× with OpenH264.

> mac/Windows hardware validation may need the user (or self-hosted runners). The orchestrator asks
> the user to run `cargo run -p spike-<name> --release` and paste the printed metrics.

**Gate G0:** S1 (including `RUNE_API.md`), at least two of S2, and S3 pass. Record the pinned Rune
rev, chosen webcam crate, whether `scap` is used, and whether cursor vision is still needed.

### Phase 1 — Pure core ports (all parallel, Tier B, golden-tested)

### T1.1 Model ops, history, migrations

- Tier B · Deps: T0.2, T0.3 · Size L
- Write: `crates/ezdit-model/src/{ops,history,store,migrate,factory,demo,time}.rs`, tests.
- Read: `src/state/{ops,migrations,factory,projectStore,demoProject}.ts`, `src/engine/media/time.ts`.
- Deliver: all ops (split/trim/move/ripple/duplicate/crossfade/track/fades/transform), history
  (cap 100, nested transactions, cancel, undo during a transaction cancels it), migrations v1→v2
  with `ProjectLoadError` messages, `timeline_to_source`, demo project.
- Verify: `cargo nextest run -p ezdit-model` (golden `state/*`).

### T1.2a Auto-edit: zoom, camera, cursor

- Tier B · Deps: T0.2, T0.3 · Size L
- Write: `crates/ezdit-autoedit/src/{auto_zoom,camera,cursor,click_effects,types}.rs`.
- Read: `src/engine/autoedit/{autoZoom,cursor,types}.ts` and their helpers, `src/app/media/autoZoom.ts`.
- Deliver: `plan_auto_zoom`, `zoom_segments_for_clip`, `apply_auto_zoom_to_project`, `camera_at`
  (allocation-free `out` variant), `build_cursor_path`/`sample_cursor`, `CursorOverlay`.
- Verify: golden `autoedit/{autoZoom,cursor}`.

### T1.2b Auto-edit: speed map, keystrokes, SFX, reframe

- Tier B · Deps: T0.2, T0.3 · Size M
- Write: `crates/ezdit-autoedit/src/{idle_speedup,keystrokes,sfx,reframe}.rs`.
- Read: `src/engine/autoedit/{idleSpeedup,keystrokes}.ts`, SFX/reframe sources in the same folder,
  `src/editor/keys/generate.ts`.
- Verify: golden `autoedit/*`, `editor/keys/generate`.

### T1.3 Telemetry fusion

- Tier B · Deps: T0.2, T0.3, G0 (for the cursor-vision decision) · Size M
- Write: `crates/ezdit-telemetry/**`.
- Read: `src/engine/telemetry/{fuse,screenMap,types}.ts` (+ `cursorVision.ts` only if G0 says it is still needed), `src/recorder/telemetry.ts`.
- Verify: golden `telemetry/*`.

### T1.4 Scene builder & layout math

- Tier B · Deps: T0.2, T0.3 · Size L
- Write: `crates/ezdit-scene/**`.
- Read: `src/engine/render/{math,layout,types}.ts`, `src/engine/captions/**`, `src/engine/keystrokes/index.ts`,
  `src/engine/effects/{blur,blurOps}.ts`.
- Deliver: `SceneBuilder` with a stable layer pool (zero steady-state allocations), transforms,
  camera, spotlight, masks/morph, fades/crossfades, device frames, padding; caption and keystroke
  layout; blur block resolve. `find_scene_layer` and `write_clip_placement` for selection.
- Verify: golden `render/{math,layout}`, `captions`, `keystrokes`, `effects`; counting-allocator test.

### T1.5 Audio planning

- Tier B · Deps: T0.2, T0.3 · Size M
- Write: `crates/ezdit-audio/src/plan/**`.
- Read: `src/engine/audio/{envelope,schedule,mix,chunks}.ts`, `src/engine/media/audioMath.ts`.
- Verify: golden `audio/*`.

### T1.6 Editor logic

- Tier B · Deps: T0.2, T0.3 · Size L
- Write: `crates/ezdit-editor/**`.
- Read: `src/editor/timeline/{timelineMath,pendingOps,selection,timecode,commit,media,types}.ts`,
  `src/editor/preview/{gestures,viewport,previewViewport}.ts`, `src/app/{shortcuts,saveStatus}.ts`,
  `src/app/media/{placement,insert,counts}.ts`, `src/editor/keys/lane.ts`.
- Verify: golden `editor/*`, `app/media/placement`.

### T1.7 Storage

- Tier B · Deps: T0.2 · Size M
- Write: `crates/ezdit-storage/**`.
- Read: `src/storage/{errors,media,mediaTypes,projects,telemetry}.ts`, `src/state/{autosave,library}.ts`, §2.3.
- Deliver: bundle create/open/save (atomic), library index, autosave (600 ms debounce, newest-only,
  serialised), media registry (copy or link, fingerprint, relink when missing), cache dirs,
  telemetry JSON, user-readable `StorageError`.
- Verify: `cargo nextest run -p ezdit-storage` (tempdir tests, including a crash-mid-write test).

### Phase 2 — Native engines (parallel, Tier A, after G0)

### T2.1 Media engine (FFmpeg)

- Tier A · Deps: T0.2, G0 · Size L
- Write: `crates/ezdit-media/**` (except `demo`).
- Read: `src/engine/media/{mediaEngine,frameProvider,frameCache,residentCache,metadata,decode,registry,filmstripMath,waveformMath,frameMath,fingerprint,mediaKind}.ts`, spike S1 code.
- Deliver: `probe` (metadata parity incl. fps from packet timestamps, rotation), per-asset decoder
  workers with hwaccel and software fallback, `get_frame` / `frame_lease` / `scrub_frame` (keyframe
  first, then exact) / `prefetch`, byte-budget `FrameCache` with lease-safe eviction, filmstrips
  (WebP/PNG into the bundle `cache/`), waveform peaks, range audio decode to f32. Images (PNG/JPG/WebP)
  are supported too.
- Verify: unit tests + integration tests on small fixture clips in `assets/test-media/` (generated by an
  xtask with FFmpeg's `testsrc`, not committed if > 1 MB).

### T2.2a Compositor core

- Tier A · Deps: T0.2, T1.4 (API only), G0 · Size L
- Write: `crates/ezdit-render/src/{compositor,device,texture,yuv,targets,background,layers,fade,shaders/*.wgsl (core)}`.
- Read: `src/engine/render/{compositor,shaders,gl,color,frameSource}.ts`.
- Deliver: `Compositor::new(device, queue)`, `resize`, `render(scene, frames, opts, target)` for
  both a preview texture and an offscreen target; background passes (solid/gradients/6 animated
  presets/image-video cover + dual-Kawase blur), SDF layer shader (masks, morph, shadow, crop, device
  frames, matte alpha), black fade; NV12/YUV planes; texture cache keyed by frame identity; adaptive
  render scale.
- Verify: headless render tests (lavapipe) against reference PNGs with tolerance; frame-time bench.

### T2.2b Overlay & post passes

- Tier A · Deps: T2.2a skeleton merged · Size L
- Write: `crates/ezdit-render/src/{post,cursor_pass,caption_pass,keystroke_pass,blur_pass,text}.rs` + WGSL.
- Read: `src/engine/render/{blurPass,captionPass,cursorPass,keystrokePass}.ts`, the matching parts of `shaders.ts`.
- Deliver: post pass (camera motion blur + spotlight), cursor SDF pass (3 styles, click ring, velocity
  blur), captions and keystroke chips rasterised only on change, redaction blocks (≤ 8, two scratch
  targets). Pass order identical to today.
- Verify: reference PNG tests; zero-allocation test over 300 frames.

### T2.3 Audio engine

- Tier A · Deps: T1.5 · Size M
- Write: `crates/ezdit-audio/src/{playback,mixer,clock,mixdown,device}.rs`.
- Read: `src/engine/audio/{playback,mixdown}.ts`.
- Deliver: cpal output stream with a realtime-safe mixer (rtrb commands, preallocated buffers),
  chunked decode-ahead (10 s chunks, 2.5 s preload) through `ezdit-media`, live gain/fade updates,
  audio clock driving `Transport`, offline mixdown to 48 kHz stereo f32 for export.
- Verify: offline mixdown matches golden `audio/mix` (±1e-4); realtime no-alloc test.

### T2.4 Global input (ex-companion)

- Tier A · Deps: T0.2 · Size M
- Write: `crates/ezdit-input/**`.
- Read: `companion/src/{backend/*,keys,platform}.rs`.
- Deliver: `InputBackend` (rdev on Win/mac/X11, evdev on Wayland) emitting move/rel/down/up/key with
  monotonic timestamps on the same clock as capture; active **only during a recording session**;
  permission probes (macOS Accessibility/Input Monitoring, Linux `input` group) with one-sentence fixes.
- Verify: unit tests for key mapping and platform detection; manual check listed in the PR.

### T2.5C Recording session (common)

- Tier A · Deps: T0.2, T2.4 (API), G0 · Size M
- Write: `crates/ezdit-capture/src/{session,state,telemetry_recorder,writer,devices,errors}.rs`.
- Read: `src/recorder/{session,recordingState,chunkQueue,devices,errors,telemetryRecorder,importRecording,pipRects}.ts`.
- Deliver: session state machine (idle → countdown → recording ↔ paused → finalising), per-source
  hardware encoders into fragmented MP4 under the bundle `media/`, mic through cpal, telemetry
  recording (+ `hudRects`), `RecordingResult` for the importer, clear errors for denied permissions.
- Verify: state machine tests; a fake-backend integration test.

### T2.5L / T2.5M / T2.5W Capture backends (one agent per OS)

- Tier A · Deps: T2.5C (trait), G0 · Size M each
- Write: `crates/ezdit-capture/src/platform/{linux|macos|windows}/**` only.
- Read: the matching spike S2 code; `docs/RECORDER.md` (Linux loopback section only, for L).
- Deliver: display/window picker, 60 fps capture with cursor hidden (we render our own) plus cursor
  metadata where available, system audio, webcam, HUD exclusion (W/M), and on Wayland the PipeWire
  cursor metadata feeding telemetry.
- Verify: per-OS CI build + a manual 30 s take checklist in the PR.

### T2.6a Whisper captions & model manager

- Tier A · Deps: T0.2 · Size M
- Write: `crates/ezdit-ml/src/{models,whisper,transcript,caption_layout,caption_edit,vad,audio}.rs`.
- Read: `src/ml/{models,transcribe,transcript,captionLayout,captionEdit,vad,audio}.ts`, `src/app/captions/generate.ts`.
- Deliver: model manager (download with progress/resume/sha256 into `<app data>/models`, status
  `ready|partial|missing`), whisper-rs with GPU features and CPU fallback, word timestamps, language
  auto-detect, cancel; VAD and caption grouping ports.
- Verify: golden `ml/*`; an ignored integration test with a tiny model.

### T2.6b Webcam matte

- Tier A · Deps: T0.2, T2.1 (API) · Size M
- Write: `crates/ezdit-ml/src/{matte,mask_smoother,matte_cache}.rs`, `xtask` model conversion note.
- Read: `src/ml/{mattePipeline,matte,maskMath,segmentation}.ts`.
- Deliver: ONNX selfie segmenter via `ort` (GPU EP, CPU fallback), 512 px input, temporal smoothing,
  256 px R8 time-indexed cache under a 64 MiB budget, `MatteSource` for render, offline mode for export.
- Verify: golden `ml/maskMath`; a cache budget test.

### Phase 3 — Desktop UI (Rune). T3.1 first; the rest in parallel against stubs/demo

> **UX latitude:** Phase 3 is not a mechanical 1:1 clone of the PWA. Use Rune's 120 Hz springs,
> Taffy layout, Parley typography and native OS features to make the editor feel calmer, faster and
> more refined than the web version. Keep every feature and the bone + steel dark aesthetic.

### T3.1 App shell & design system (Rune)

- Tier A · Deps: T0.2, G0 (`RUNE_API.md`) · Size L
- Write: `crates/ezdit-app/src/{main,app,theme,fonts,icons,shell,shortcuts,toasts,command_palette}.rs`,
  `crates/ezdit-app/src/ui/**`, `assets/fonts`, `assets/icons`.
- Read: `crates/ezdit-app/RUNE_API.md`, `src/app/styles.css` (`@theme` block),
  `src/app/{EditorShell,Header,PanelRail,StatusBar,WelcomeState}.tsx` (structure only),
  screenshot `docs/ui/declutter-1440x900-default.png`.
- Deliver: Rune app wired to `ezdit-render`'s `wgpu` surface; dark bone + steel theme tokens; Geist
  & Geist Mono fonts; Lucide icon font; reusable primitives (`ui/mod.rs` with clean public API:
  Button, IconButton, Select, Slider, ScrubNumber, Toggle, Segmented, Dialog, Popover, Tooltip,
  Toast, Splitter, CollapsiblePanel) with spring micro-interactions; shell layout (header, rail,
  media bin, preview, inspector, timeline, status bar) with animated panel collapse; command
  palette (`Cmd/Ctrl+K`); shortcut dispatcher; Store/Transport wiring; dev perf overlay (F12).
- Verify: Rune headless element-tree assertions at 1440×900 & 1280×800 + 1–2 PNG visual checks;
  startup time < 500 ms.

### T3.2 Timeline

- Tier A (or split into T3.2a core + T3.2b lanes if > 1500 lines) · Deps: T3.1, T1.6 · Size L
- Write: `crates/ezdit-app/src/timeline/**`.
- Read: `crates/ezdit-app/RUNE_API.md`, `crates/ezdit-app/src/ui/mod.rs`,
  `src/editor/timeline/{Timeline,TrackRow,ClipView,TimelineChrome,ZoomLane,CaptionLane,KeystrokeLane,SegmentBlock,ClipMedia}.tsx` (structure only),
  screenshot `docs/ui/phase-4a-lanes-1440x900.png`.
- Deliver: custom-painted ruler, playhead (driven by Transport atomics without rebuilding the tree),
  tracks (video up / audio down), clips with filmstrips/waveforms, smooth spring zoom/scroll,
  trim/split/move/snap/cross-track, lanes (zoom, captions, keys, blur), virtualisation, magnetic
  snap feedback, one undo entry per gesture.
- Verify: Rune headless scripted-input tests (drag, trim, split → undo) via element-tree + virtual
  clock; 1 PNG check.

### T3.3 Preview & selection overlay

- Tier A · Deps: T3.1, T1.4, T1.6, T2.2a (API) · Size L
- Write: `crates/ezdit-app/src/preview/**`.
- Read: `crates/ezdit-app/RUNE_API.md`, `crates/ezdit-app/src/ui/mod.rs`,
  `src/editor/preview/{PreviewCanvas,SelectionOverlay}.tsx`, `src/app/PreviewPane.tsx`.
- Deliver: preview viewport backed by `NativeSurface` / shared `wgpu` texture (fit, DPR cap 2,
  adaptive scale), crisp vector drag/resize/rotate handles, snapping guides, aspect lock, blur
  block editing, inline crop handles.
- Verify: Rune headless gesture tests (scripted pointer drag/resize) + 1 PNG check; 60 fps with
  demo source.

### T3.4 Inspector

- Tier B · Deps: T3.1 · Size L
- Write: `crates/ezdit-app/src/inspector/**`.
- Read: `crates/ezdit-app/RUNE_API.md`, `crates/ezdit-app/src/ui/mod.rs`,
  `src/editor/inspector/**/*.tsx` (fields/ranges only), screenshot `docs/ui/phase-4b-inspector.png`.
- Deliver: every section (transform, background, webcam/mask/matte, cursor, captions style, keys,
  blur, audio, zoom/spotlight) using `ui/` primitives, scrubbable numeric inputs, spring-animated
  collapsibles, bound to ops with transactions for continuous drags.
- Verify: Rune headless element-tree tests per section (edit → one undo entry); 1 PNG check.

### T3.5 Media library, import & projects

- Tier B · Deps: T3.1, T1.7 · Size M
- Write: `crates/ezdit-app/src/{media,projects}/**`.
- Read: `crates/ezdit-app/RUNE_API.md`, `crates/ezdit-app/src/ui/mod.rs`,
  `src/app/MediaBin.tsx`, `src/app/media/MediaLibrary.tsx`, `src/app/projects/**`.
- Deliver: OS drag-and-drop and `rfd` import, hover scrub previews (+ audio), project menu
  (new/open/rename/duplicate/delete/recent, reveal in file manager), welcome state, relink-missing
  dialog.
- Verify: Rune headless tree tests with the demo provider.

### T3.6 Dialogs

- Tier B · Deps: T3.1 · Size M
- Write: `crates/ezdit-app/src/dialogs/**`.
- Read: `crates/ezdit-app/RUNE_API.md`, `crates/ezdit-app/src/ui/mod.rs`,
  `src/app/export/ExportDialog.tsx`, `src/app/captions/GenerateCaptionsDialog.tsx`,
  `src/ml/ModelStatusCard.tsx`, `src/app/media/VoiceoverDialog.tsx`, `src/app/CheatsheetDialog.tsx`.
- Deliver: export dialog (preset, codec from probed capabilities, output path, progress/ETA,
  cancel, reveal), captions generation + model status card, voiceover, settings, cheatsheet.
- Verify: Rune headless tree tests per dialog; 1 PNG check for export dialog.

### T3.7 Recorder UI & HUD

- Tier A · Deps: T3.1, T2.5C (API) · Size M
- Write: `crates/ezdit-app/src/recorder/**`.
- Read: `crates/ezdit-app/RUNE_API.md`, `crates/ezdit-app/src/ui/mod.rs`,
  `src/recorder/RecordButton.tsx`, `src/app/media/keysPreferences.ts`,
  screenshot `docs/ui/phase-4b-recorder.png`.
- Deliver: source pickers (display/window with live thumbnails where supported, webcam, mic, system
  audio), toggles (auto-zoom, keys, SFX), spring countdown, floating always-on-top HUD (excluded
  from capture on Win/mac, collapses to a dot on Linux), global hotkeys, permission onboarding cards.
- Verify: Rune headless tree tests for picker & onboarding; manual HUD check in PR.

### Phase 4 — Integration & parity → Gate G1

### T4.1 Export pipeline

- Tier A · Deps: T2.1, T2.2b, T2.3, (T2.6b) · Size L
- Write: `crates/ezdit-export/**`.
- Read: `src/engine/export/{plan,exportProject,frames,capabilities,sink,errors}.ts`, spike S3.
- Deliver: capability probing (hardware/software encoders per codec: H.264, HEVC, AV1), plan
  (resolution, fps, bitrate, reframe 9:16/1:1), frame loop at exact `index / fps`, pipelined
  render/convert/readback/encode, audio mixdown mux, progress/ETA, cancel, temp file + atomic move.
- Verify: export a golden project; ffprobe checks duration/fps/codec; frame hash spot checks vs preview.

### T4.2 Record → place → auto-edit flow

- Tier B · Deps: T2.5*, T3.5, T3.7, T1.2a/b · Size M
- Write: `crates/ezdit-app/src/flows/recording.rs` (+ glue in `media/`).
- Read: `src/app/media/{recordingImport,autoZoom,insert}.ts`.
- Deliver: a finished take lands as assets, clips are placed, and auto-zoom + keys + SFX run in **one
  undo entry**; "No clicks detected" message; regenerate from the inspector.

### T4.3 Matte & captions end-to-end

- Tier B · Deps: T2.6a/b, T3.6, T4.1 · Size S
- Write: `crates/ezdit-app/src/flows/{matte,captions}.rs`.
- Deliver: background matte reconciliation for preview, offline matte for export, caption
  generation → `set_project_captions` as one undo entry.

### T4.4 Performance pass

- Tier A · Deps: G1 candidates merged · Size M
- Write: as needed, coordinated by the orchestrator (one crate per PR).
- Deliver: puffin/Tracy captures; budgets met (§3); allocation tests; optional zero-copy decode
  interop per OS behind a feature flag; idle CPU ≈ 0.

### T4.5 Parity & UX QA

- Tier B (several agents, one per feature area) · Deps: T4.1–T4.3
- Deliver: walk `docs/PRODUCT.md` feature by feature using Rune headless tests + manual checks on
  Linux (and mac/Windows through the user or runners), file issues, fix small gaps. Output: a
  parity checklist in §10.

**Gate G1:** every PRODUCT.md feature works natively; export ≥ 3× realtime with a hardware encoder;
preview 1080p60 stays within budget; projects open and save; recording works on 3 OS.

### Phase 5 — Ship & cleanup → Gate G2

### T5.1 Packaging & GitHub Releases (unsigned by default, $0)

- Tier A · Deps: G1 · Size M
- Write: `packaging/**`, `xtask/src/package.rs`, `.github/workflows/release.yml`, `landing/` download links.
- Deliver: `cargo-packager` bundles published to GitHub Releases on tag `v*` (Windows NSIS + MSI,
  macOS universal `.app`/`.dmg`, Linux AppImage/`.deb`/`.rpm` + Flatpak manifest with portal
  permissions); bundled LGPL FFmpeg shared libs + `THIRD_PARTY_LICENSES`; macOS `Info.plist` usage
  strings; app id `dev.gotors.ezdit`. Unsigned by default ($0); release notes and `landing/` include
  a short 2-line tip for macOS Gatekeeper (`xattr -cr` / right-click Open) and Windows SmartScreen.
  Signing steps in CI are optional and skipped cleanly when secrets are not set.

### T5.2 Remove the web app

- Tier B · Deps: G1 · Size L (deletions)
- Delete: everything in §4.1, `src/`, `index.html`, `vite.config.ts`, `vitest.config.ts`,
  `playwright.config.ts`, `tsconfig.json`, `biome.json`, `package.json`, `pnpm-*`, `.nvmrc`, `public/`
  (after moving fonts/sounds/icons to `assets/`), `e2e/`, `scripts/` (move `generate-sfx` to xtask
  if still needed), `spikes/`, TS CI jobs, `test-results/`, `dist/`. Keep `landing/` as a standalone
  static download page and keep `fixtures/golden/` frozen (owned by Rust tests).

### T5.3 Docs rewrite

- Tier B · Deps: T5.2 · Size M
- Write: `AGENTS.md`, `README.md`, `docs/**`.
- Deliver: `AGENTS.md` (Rust + Rune stack, commands, folder map, conventions, performance rules,
  DoD, all from §3), `ARCHITECTURE` (Rust), `STACK` (§1), `ROADMAP` (post-migration), `RECORDER`
  (native capture + permissions per OS), `PRODUCT` (desktop wording), `UI_PLAN` (Rune). Delete
  `COMPANION`, `LANDING`, `CURSOR_INTEGRATION` (merge useful parts into `ARCHITECTURE`). Move
  `Rust.md` to `docs/history/RUST_MIGRATION.md`.

**Gate G2:** GitHub Releases installers for 3 OS install, launch, record, edit and export; no
TS/web editor code remains; `landing/` serves downloads; docs match the code.

---

## 6. Orchestration plan

### 6.1 Waves

| Wave | Cards (parallel inside a wave)                                          | Max concurrent agents | Exit                                  |
| ---- | ----------------------------------------------------------------------- | --------------------- | ------------------------------------- |
| W0   | T0.1                                                                    | 1                     | CI green on 3 OS                      |
| W1   | T0.2 · T0.3 · S1 · S2-L · S2-M · S2-W · S3                              | 7                     | **G0** (`RUNE_API.md` ready)          |
| W2   | T1.1 · T1.2a · T1.2b · T1.3 · T1.4 · T1.5 · T1.6 · T1.7 · T3.1          | 8–9                   | pure crates golden-green + Rune shell |
| W3   | T2.1 · T2.2a · T2.3 · T2.4 · T2.5C · T2.6a · T2.6b · T3.4 · T3.5 · T3.6 | 8–10                  | engines + panels merged               |
| W4   | T2.2b · T2.5L/M/W · T3.2 · T3.3 · T3.7                                  | 7                     | full app runs with real media         |
| W5   | T4.1 · T4.2 · T4.3 → T4.4 · T4.5                                        | 3 → 4                 | **G1**                                |
| W6   | T5.1 · T5.2 → T5.3                                                      | 2                     | **G2**                                |

```mermaid
flowchart LR
  T01[T0.1] --> T02[T0.2] & T03[T0.3] & SP[Spikes S1 S2 S3]
  SP --> G0{G0}
  T02 & T03 --> P1[Phase 1 pure ports]
  G0 --> T31[T3.1 Rune shell]
  G0 --> P2[Phase 2 engines]
  P1 --> P2
  T31 --> P3[Phase 3 Rune UI]
  P2 & P3 --> P4[Phase 4 integration]
  P4 --> G1{G1}
  G1 --> P5[Phase 5 ship and cleanup]
  P5 --> G2{G2}
```

### 6.2 Agent roster

| Role                 | Count    | Model tier                                                   | Responsibility                                                                 |
| -------------------- | -------- | ------------------------------------------------------------ | ------------------------------------------------------------------------------ |
| Orchestrator         | 1        | Strongest                                                    | Runs waves, writes briefs from §7.3, merges order, updates §10, resolves RFCs. |
| Architect            | 1        | A                                                            | T0.1, T0.2, then on call for RFCs to core/model.                               |
| Spike engineers      | 5        | A                                                            | S1 (incl. `RUNE_API.md`), S2-L/M/W, S3.                                        |
| Porters (pure logic) | 8        | B (default delegate, e.g. `opencode-go/deepseek-v4.1-flash`) | Phase 1 cards. Mechanical, golden-tested.                                      |
| Engine engineers     | 6–9      | A                                                            | Phase 2 cards and T4.1.                                                        |
| UI engineers (Rune)  | 6        | A for T3.1/T3.2/T3.3/T3.7, B for T3.4/T3.5/T3.6              | Phase 3.                                                                       |
| Reviewer             | 1 per PR | A (fresh agent per review)                                   | Reviews against card + preamble, fixes small issues, rebases, squash-merges.   |
| QA / parity          | 3–4      | B                                                            | T4.5.                                                                          |
| Release / docs       | 2        | A (T5.1), B (T5.2, T5.3)                                     | Phase 5.                                                                       |

Rules: parallel agents run in **separate worktrees** (`isolation: worktree`). Follow-ups on the same
card go to the **same agent session** (warm context). A review is always a **new** agent.

### 6.3 Merge order and conflict policy

- Merge in dependency order inside a wave: contracts → pure → engines → UI.
- Only the orchestrator edits the root `Cargo.toml`, the `Cargo.lock` regeneration, `.github/workflows/rust.yml`
  and §10 of this file.
- An RFC to `ezdit-core`/`ezdit-model` pauses dependent PR merges until it lands; then
  dependents rebase.

---

## 7. Token & context-cache strategy (Rust + Rune optimised)

### 7.1 Principles

1. **Stable shared prefix.** Every brief starts with the exact fixed block (§7.3) and extracts the
   frozen preamble (§3) by markers. Variable fields (`CARD`, `BRANCH`, `NOTES`) go **last**, so
   prompt caching reuses the leading tokens across all parallel agents in a wave.
2. **Frozen file head.** §0–§9 never change during execution. Status is appended only to §10 at the
   bottom, keeping prefix reads cache-warm.
3. **One-time `RUNE_API.md` cheatsheet (biggest Rune token saver).** Because Rune is pre-release
   and not deeply memorised by models, letting 6 UI agents explore `anomalyco/rune` independently
   would burn hundreds of thousands of tokens. Instead, S1 writes a single ≤ 150-line
   `crates/ezdit-app/RUNE_API.md` for the pinned rev; every UI agent reads that + `ui/mod.rs` and
   never crawls Rune's source.
4. **Tree-first headless testing (vision token cap).** Rune's headless mode outputs both a cheap
   text element tree and expensive PNGs. Agents assert layout, hit targets, state and spring
   endpoints using **element-tree dumps + virtual clock** first, and inspect at most **1–2 PNGs**
   per UI card as a final check. Never iterate in a screenshot loop.
5. **Interface-first (`lib.rs` skeletons).** T0.2 publishes every crate's public traits/types.
   Agents read dependency `lib.rs` files (tens of lines), never crate internals.
6. **Golden fixtures instead of TS tests.** One TS export pass (T0.3) replaces reading thousands of
   lines of TS unit tests across 8 porting agents.
7. **Narrow read lists with line ranges.** Cards name exact files. Agents use `rg -n <sym> <path>`
   and targeted line ranges, never whole-directory dumps.
8. **Quiet tooling.** Always use `-q --message-format=short 2>&1 | head -60` and
   `cargo nextest run -p <crate> --status-level fail`. Never paste full compiler/test logs.
9. **Aggressive model tiering.** Tier B (`opencode-go/deepseek-v4.1-flash`) handles all 8 Phase 1
   ports, T0.3, T3.4–T3.6 panels/dialogs, T4.2–T4.3 glue, T4.5 QA, and T5.2–T5.3 cleanup/docs.
   Tier A is reserved for architecture, spikes, GPU/FFI engines, Rune shell/timeline/preview, and
   reviews.
10. **Warm sessions & short handoffs.** Rework on a card goes to the same agent session (cache
    warm); new sessions only for new cards or fresh reviews. Replies are ≤ 10 bullets + PR line;
    the orchestrator keeps only one table row per card in §10.
11. **Small PRs.** Cap PRs around ~2000 changed lines so reviewer diffs stay cheap.
12. **Shared build cache.** `sccache` locally and in CI + shared `CARGO_HOME` so worktrees don't
    recompile Rune, `wgpu` and FFmpeg bindings (saves wall-clock time and compile-fix turns).

### 7.2 What each agent loads (budget guide)

| Agent type          | Loads                                                                         | Approx. input |
| ------------------- | ----------------------------------------------------------------------------- | ------------- |
| Porter (Tier B)     | preamble + card + 1–4 TS files (ranges) + 1–2 `lib.rs` + golden README        | 15–30k tokens |
| Engine (Tier A)     | preamble + card + TS refs + spike code + dependency `lib.rs`                  | 30–55k tokens |
| UI (Rune, Tier A/B) | preamble + card + `RUNE_API.md` + `ui/mod.rs` + 1 ref PNG + 1–2 headless PNGs | 25–45k tokens |
| Reviewer (Tier A)   | preamble + card + PR diff (`gh pr diff`)                                      | 15–35k tokens |

### 7.3 Brief template (copy exactly; variable lines last)

```
You are implementing one task card of the ezdit Rust + Rune migration (TS PWA → native desktop app).
1) Read the agent preamble: awk '/^<!-- AGENT-PREAMBLE:START/{f=1} f{print} /^<!-- AGENT-PREAMBLE:END/{exit}' Rust.md
2) Read your card: awk '/^### <ID> /{f=1;print;next} /^### /{f=0} f' Rust.md
3) Work only in the card's Write scope; read only its Read list and dependency lib.rs files.
4) Verify with the card's Verify line plus the preamble's Definition of done.
5) Ship per the preamble's Ship flow. Reply with ≤10 bullets and the PR line.
CARD: <ID>   (spikes: T0.4 + spike name; per-OS capture: T2.5L)
BRANCH: rs-<id>-<slug>
NOTES: <optional: RFCs landed since wave start, spike verdicts>
```

Review brief:

```
You are reviewing one PR of the ezdit Rust + Rune migration.
1) Read the agent preamble (same command as implementers) and the card named below.
2) Read only the PR diff (gh pr diff) and files it touches.
3) Check: card deliverables, write-scope respected, DoD green, perf rules, no unwrap/panic,
   user-readable errors, golden/headless tests used. Fix small issues directly, rebase, squash-merge.
4) Reply with ≤8 bullets: verdict, fixes made, follow-ups for the orchestrator.
CARD: <ID>
PR: <URL>
```

---

## 8. Risks & mitigations

| Risk                                                                                           | Mitigation                                                                                                                                                                                          |
| ---------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Rune pre-release API churn or missing multi-window / Wayland features                          | Pin exact git `rev` in `[workspace.dependencies]`; validate `wgpu` surface, HUD window, and headless mode in S1 before Phase 3 (patch/fork pinned rev if needed); `RUNE_API.md` isolates UI agents. |
| FFmpeg licensing / bundling                                                                    | LGPL shared build only, `cargo-deny`, `THIRD_PARTY_LICENSES`, no x264/x265; OS hardware encoders + OpenH264/SVT-AV1 ($0).                                                                           |
| Unsigned builds: macOS Gatekeeper / Windows SmartScreen warnings & macOS TCC permission resets | Accepted ($0 open-source). Document 2-line install tip on `landing/` and GitHub Releases; keep signing optional in CI for later.                                                                    |
| Wayland: no global cursor, input needs the `input` group                                       | PipeWire cursor metadata for position; evdev for clicks with a clear onboarding card; vision fallback.                                                                                              |
| GPU / driver variance (NVIDIA on Wayland, old Intel)                                           | `wgpu` backend fallbacks (Vulkan → GL), software decode fallback, adaptive render scale.                                                                                                            |
| A/V sync in recording                                                                          | Single monotonic clock for capture + input; drift measured in S2 and in T2.5C tests.                                                                                                                |
| Parallel agents colliding on shared files                                                      | Disjoint write scopes, root files owned by the orchestrator, worktrees, small PRs.                                                                                                                  |
| Port drift from TS behaviour                                                                   | Golden fixtures + reference render PNGs + parity QA (T4.5).                                                                                                                                         |
| Whisper/ONNX model size and GPU EP availability                                                | Lazy download with status, CPU fallback, smallest viable models by default.                                                                                                                         |

---

## 9. Decisions (locked + defaults)

| ID  | Decision                                            | Status / Choice                                                                                      |
| --- | --------------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| D1  | Keep `landing/` as a download page?                 | **Decided: Yes** — static download page pointing to GitHub Releases; editor web hosting removed.     |
| D2  | Ship a PWA → desktop project migration bridge?      | **Decided: No** — dropped.                                                                           |
| D3  | Paid code signing (Apple Developer / Windows cert)? | **Decided: No ($0)** — unsigned GitHub Releases by default; signing is optional and never blocks G2. |
| D4  | Default projects location                           | Default: `~/Videos/ezdit/` (platform video dir via `directories`).                                   |
| D5  | Minimum OS versions                                 | Default: Windows 10 2004+, macOS 13+, Linux with PipeWire ≥ 0.3 + xdg-desktop-portal.                |

---

## 10. Status board (mutable — append only below this line)

| Card  | State | Branch / PR     | Notes                                                                               |
| ----- | ----- | --------------- | ----------------------------------------------------------------------------------- |
| T0.1  | done  | #53 (`aa04328`) | 15 crates + xtask, Rust 1.100.1, Rune `c48ab39`, CI green 3 OS                      |
| T0.2  | done  | #57 (`c34419f`) | Schema v2 round-trip, Transport, Store, all crate seams, demo, CI 3 OS              |
| T0.3  | done  | #54 (`f275033`) | 41 deterministic golden fixtures (`[{input, output}]`), 1e-6 abs tol                |
| S1    | done  | #59 (`2a23bf2`) | PASS: 1080p60 60fps, scrub p50 29.5ms, HUD ok, headless ok, `RUNE_API.md` (149L)    |
| S2-L  | done  | #60 (`8e2c426`) | PASS niri/Wayland: +9.7ms drift, SIGKILL ok, nokhwa ok, no scap, keep cursor vision |
| S2-M  | done  | #55 (`53cd0b5`) | SCK + AVAssetWriter fMP4, aarch64 checked, 32 tests; no scap; hw pending macOS      |
| S2-W  | done  | #58 (`be523f6`) | WGC + WASAPI + HUD excl + fMP4, msvc checked, 39 tests; no scap; hw pending Win     |
| S3    | done  | #56 (`abc880f`) | PASS: 5.33× nvenc, 4.20× openh264 (repro 4.89×/3.34×), packed NV12                  |
| T1.1  | done  | #66 (`d771950`) | Ops (Arc::ptr_eq no-ops), history (100/tx), migrate v0→v2, 49 tests + golden        |
| T1.2a | done  | #63 (`a75fc49`) | Auto-zoom, camera_at, 240Hz spring cursor, CursorOverlay (no-alloc), 3 golden       |
| T1.2b | done  | #65 (`432d212`) | Idle speedup, keystrokes, SFX, reframe (wired to T1.2a), 31 tests + all golden      |
| T1.3  | done  | #62 (`5c2b498`) | Fuse, screen_map, buffer, cursor_vision (G0), 29 tests + 2 golden @ 1e-6            |
| T1.4  | done  | #67 (`d238f88`) | SceneBuilder (0 steady-state allocs), layout, captions/keys/blur, 6 golden @ 1e-6   |
| T1.5  | done  | #61 (`144f56f`) | Pure audio plan (envelope/schedule/mix/chunks/audio_math), 5 golden @ 1e-6          |
| T1.6  | done  | #68 (`2b5ca01`) | Timeline math, pending ops, selection, gestures, viewport, placement, 8 golden      |
| T1.7  | done  | #64 (`671564e`) | Atomic bundles, library, 600ms autosave, FileRegistry (path-safe), 37 tests         |
| T2.1  | done  | #72 (`c96dee2`) | FFmpeg probe, decode workers, lease FrameCache, filmstrips, waveforms, 8 int tests  |
| T2.2a | done  | #75 (`2dc1890`) | wgpu Compositor, bg/blur/SDF/fade/present WGSL, NV12, 6 ref PNGs, 308 tests         |
| T2.2b | done  | #84 (`3937843`) | Post, SDF cursor, Geist captions/keys, 9-tap redaction blur, 0 alloc/300f, 5 PNGs   |
| T2.3  | done  | #70 (`e5569b2`) | cpal playback, realtime no-alloc mixer, atomic clock, offline 48kHz mixdown         |
| T2.4  | done  | #69 (`078a094`) | rdev/evdev InputSession, permission probes, 495 tests, Linux/macOS/Win              |
| T2.5C | done  | #78 (`9eac208`) | RecordingSession, state machine, fMP4 writer, cpal mic, telemetry, 32 tests         |
| T2.5L | done  | #86 (`90efe92`) | Portal + PipeWire DMA-BUF, SPA_META_Cursor + fallback, nokhwa webcam                |
| T2.5M | done  | #85 (`d8ff1e3`) | ScreenCaptureKit (60fps, own-window excl, sys audio), nokhwa webcam, 19 tests       |
| T2.5W | done  | #87 (`37098ae`) | WGC 60fps + WASAPI loopback + WDA_EXCLUDEFROMCAPTURE + nokhwa, 62 tests             |
| T2.6a | done  | #74 (`7d79488`) | ModelManager (resume/sha256), whisper-rs, VAD/captions, 4 golden @ 1e-9             |
| T2.6b | done  | #73 (`6d5d95b`) | ONNX selfie segmenter (ort), MaskSmoother, 64MiB R8 MatteSource cache, 60 tests     |
| T3.1  | done  | #71 (`f82d7aa`) | Rune shell, 12 ui/ primitives, Geist+Lucide, Cmd+K, headless 1440/1280, <500ms      |
| T3.2  | done  | #88 (`16f765b`) | Native Rune timeline: Live playhead, spring zoom, all lanes, 611 tests + PNG        |
| T3.3  | done  | #82 (`cfabb4f`) | Preview viewport, NativeSurface wgpu, drag/resize/rotate/crop/blur, 469 tests       |
| T3.4  | done  | #83 (`d2f086c`) | Full Inspector (13 sections), tx scrubbers, 14 headless tests + PNG, 467 tests      |
| T3.5  | done  | #77 (`1c39525`) | Media bin, rfd/DnD import, hover previews, Disk/DemoLibrary, welcome, 346 tests     |
| T3.6  | done  | #76 (`904c532`) | Export/Captions/ModelStatus/Voiceover/Settings/Cheatsheet dialogs, 269 tests        |
| T3.7  | done  | #89 (`1ebec32`) | Recorder UI, NativeSurface pickers, spring countdown, HUD, hotkeys, 483 tests       |
| T4.1  | done  | #90 (`a4c0190`) | Export pipeline: probe, plan, packed NV12 + 3x readback, audio mix, ffprobe ok      |
| T4.2  | done  | #92 (`c648acf`) | Record→place→auto-zoom+keys+SFX (1 undo), regenerate, 682 tests                     |
| T4.3  | done  | #91 (`bc7a4d7`) | Matte reconciliation/export & 16kHz Whisper captions (1 undo), 662 tests            |
| T4.4  | done  | #95 (`cf25c58`) | 1080p: 0.325ms CPU / 0.618ms GPU, 0 alloc/300f, idle~0, puffin, 721 tests           |
| T4.5  | done  | #96 (`20cca24`) | 29 headless PRODUCT.md parity tests; follow-up issues #93 (shell glue) & #94 (hw)   |
| T5.1  | done  | #100 (`b4365da`) | cargo-packager (Win/mac/Linux+Flatpak), LGPL FFmpeg, release.yml, landing/ ($0)  |
| T5.2  | done  | #97 (`85f12d5`) | Web app/TS/PWA/companion/spikes removed; Rust-only CI; xtask generate-sfx; 755 tests |
| T5.3  | todo  |                 |                                                                                     |

Gates: G0 ☑ · G1 ☑ · G2 ☐

Amendments:

- **G0 decisions:** Rune pinned `c48ab3926e9bd93f8ed19b64aca6011b57124dd2` (`RUNE_API.md` ready); `scap` rejected (keep own `CaptureBackend`); `nokhwa` chosen for webcam; cursor vision kept as Wayland fallback (niri emits 0 `SPA_META_Cursor`); T2.1 to use `rsmpeg`/FFI for hwaccel (4K30 HEVC scrub needs hw decode); macOS/Windows S2 hardware 30s drift measurements pending user hardware run.
