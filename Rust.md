# Rust.md — ezdit desktop migration plan

> Migrate ezdit from a browser PWA (React + WebGL2 + WebCodecs) to **one native desktop app for
> Windows, macOS and Linux**, written in Rust. This file is the single source of truth for the
> orchestrator and every sub-agent. Sections 0–9 are **frozen** during execution; only §10 (status)
> at the end changes. Keeping the start of the file unchanged lets prompt caching reuse it.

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

**Rust everywhere + `wgpu` compositor + FFmpeg (hardware decode/encode) + `egui`/`eframe` UI
on the same `wgpu` device.** Platform capture uses native APIs: ScreenCaptureKit, Windows Graphics
Capture and the xdg-desktop-portal with PipeWire.

The speed comes from the **engine**, not from the UI toolkit. What matters most for a video editor
is that decoded frames go **decoder → GPU texture → compositor → screen with no process or IPC
boundary and no copies through a webview**. A UI that renders on the same GPU device as the
compositor gives you that for free.

### 1.2 Options compared

| Option                       | Preview frame path                                                                                                                                                                   | Linux / Wayland                                                                    | Visual polish                                         | Agent-friendliness                      | Verdict                       |
| ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------- | ----------------------------------------------------- | --------------------------------------- | ----------------------------- |
| **egui + eframe (wgpu)**     | Same `wgpu` device; register the compositor output as a native texture or draw in a paint callback. **Zero copy.**                                                                   | Good (winit; Wayland and X11)                                                      | Good with a custom theme (Rerun is the reference app) | Very high (huge corpus, stable, simple) | **Chosen**                    |
| Iced                         | `shader` widget on the same wgpu device. Zero copy.                                                                                                                                  | Good (COSMIC desktop is built on it)                                               | Good                                                  | Medium (Elm boilerplate, API churn)     | Fallback if spike S1 fails    |
| Tauri 2 + reuse the React UI | Rust renders, then frames must cross into the webview (IPC/WebSocket/shared memory, about 500 MB/s at 1080p60 RGBA), or a native surface sits under a transparent webview (fragile). | **Weakest**: WebKitGTK has no WebCodecs/getDisplayMedia and inconsistent GPU accel | Highest (it's web)                                    | High                                    | Rejected for the hot path     |
| GPUI (Zed)                   | Its own renderer. No portable public API for custom wgpu surfaces or video textures.                                                                                                 | OK                                                                                 | Best                                                  | Low (sparse docs, API churn)            | Rejected for now              |
| Slint                        | wgpu texture import behind an unstable feature                                                                                                                                       | Good                                                                               | Good                                                  | Low–medium (its own DSL)                | Rejected                      |
| Qt (cxx-qt) / Electron       | —                                                                                                                                                                                    | —                                                                                  | —                                                     | —                                       | Not Rust-first / no real gain |

**Is there a "best"?** No toolkit is best everywhere. For _this_ workload (60 fps GPU compositor,
hardware video, timeline-heavy pro UI built by agents), native Rust with an immediate-mode GPU UI is
the best balance. Tauri would let us reuse the React UI, but it moves the bottleneck into the
webview, and on Linux, the platform the main developer uses, it is the weakest option.

### 1.3 Full stack

| Area            | Choice                                                                                                                                                       | Notes                                                                                                                |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------- |
| Language        | Rust stable, edition 2024, `rust-toolchain.toml` pinned                                                                                                      | Pin the latest stable at T0.1. Pin crate versions to what crates.io has at implementation time.                      |
| UI              | `eframe` + `egui` (wgpu backend), `egui_extras`, `egui_kittest` (UI + snapshot tests)                                                                        | Multi-viewport for the recording HUD. AccessKit for a11y. Lucide icon font for icon parity.                          |
| GPU             | `wgpu` (Vulkan / Metal / DX12), WGSL shaders                                                                                                                 | Port the GLSL ES in `shaders.ts` to WGSL; use `naga` GLSL→WGSL for a first pass, then clean up by hand.              |
| Text in renders | `cosmic-text` (or `glyphon`)                                                                                                                                 | Captions and keystroke chips are rasterised only when they change, as today.                                         |
| Decode / encode | FFmpeg via `ffmpeg-next` (`rsmpeg` acceptable), hwaccel: VAAPI/Vulkan/CUDA, VideoToolbox, D3D11VA; encoders NVENC/QSV/AMF/VAAPI/VideoToolbox/MediaFoundation | **LGPL build, dynamically linked.** No GPL x264/x265. Software fallback: OpenH264 (BSD), plus SVT-AV1/rav1e for AV1. |
| Audio I/O       | `cpal` (output, mic, WASAPI loopback), `rubato` (resample), `rtrb` (lock-free ring)                                                                          | The audio clock is the master transport clock during playback.                                                       |
| Screen capture  | Windows: Windows.Graphics.Capture (`windows` crate). macOS: ScreenCaptureKit. Linux: `ashpd` portal + `pipewire`                                             | Evaluate the `scap` crate in spike S2; keep our own trait either way.                                                |
| System audio    | WASAPI loopback · ScreenCaptureKit audio (macOS 13+) · PipeWire monitor node                                                                                 | Replaces the browser capability matrix in `docs/RECORDER.md`.                                                        |
| Webcam          | `nokhwa` or native (MediaFoundation / AVFoundation / PipeWire-V4L2)                                                                                          | Decided by spike S2.                                                                                                 |
| Global input    | Companion backends move into the app: `rdev` (Win/mac/X11) and `evdev` (Wayland); Wayland cursor position comes from PipeWire cursor metadata                | No more loopback server, pairing token or Origin checks.                                                             |
| Global hotkeys  | `global-hotkey` (Win/mac/X11), GlobalShortcuts portal (Wayland)                                                                                              | Start/stop recording without the HUD.                                                                                |
| ML              | `whisper-rs` (whisper.cpp; Vulkan/Metal/CUDA features) for captions; `ort` (ONNX Runtime; DirectML/CoreML/CUDA EPs) for the webcam matte                     | MediaPipe selfie segmenter converted to ONNX (Apache-2.0). Avoid GPL models (e.g. RVM).                              |
| Persistence     | Project bundle folders on disk + `serde_json`; `directories` for app paths; atomic writes (temp + rename)                                                    | Replaces OPFS and IndexedDB.                                                                                         |
| Errors / logs   | `thiserror` (libs), `anyhow` (bins/xtask only), `tracing` + rolling log file                                                                                 | Every error has a user-readable `Display`.                                                                           |
| Profiling       | `profiling` crate → `puffin` (in-app) / Tracy                                                                                                                | The frame budget is visible in the dev overlay.                                                                      |
| File dialogs    | `rfd`                                                                                                                                                        | Native open/save dialogs.                                                                                            |
| Packaging       | `cargo-packager` (NSIS/MSI, .app/.dmg, AppImage/.deb/.rpm) + Flatpak manifest; updater plugin                                                                | macOS notarisation and Windows signing run in CI.                                                                    |
| Quality         | `rustfmt`, `clippy -D warnings`, `cargo-nextest`, `cargo-deny` (licences + advisories), `insta`                                                              | Replaces Biome, Vitest and Playwright.                                                                               |

---

## 2. Target architecture

### 2.1 Workspace layout

```
Cargo.toml                 # workspace; [workspace.dependencies] pre-declared by T0.1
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
  ezdit-app/         # binary `ezdit`: egui shell, timeline, preview, inspector, dialogs, HUD
assets/              # fonts (Geist, Geist Mono), sounds (click/typing WAV), icons, cursors
fixtures/golden/     # JSON fixtures exported from the TS implementation (T0.3)
packaging/           # cargo-packager config, Flatpak manifest, entitlements, Info.plist
xtask/               # cargo xtask: golden, package, bundle-ffmpeg
spikes/              # throwaway spike code (deleted at T5.2)
```

Dependency direction (enforced in review): `ezdit-app → ezdit-editor → {model, scene, autoedit,
telemetry} ← engines {media, render, audio, export, capture, input, ml} → {storage, core}`.
Engines never depend on egui. Pure crates (`core, model, scene, autoedit, telemetry, editor`, plus
`audio::plan`) do no I/O, spawn no threads and use `#![forbid(unsafe_code)]`.

### 2.2 Runtime model

```
UI thread (egui, reactive)  ──reads──► Transport (atomics: time f64 bits, playing, rate)
   │ paint callback: compositor.render(scene, t) on shared wgpu Device/Queue → preview texture
   │ sends commands ─► Store (Project + history; Arc + make_mut structural sharing)
Decode pool (1 worker per active asset) ──NV12/YUV frames──► FrameCache ──upload on change──► textures
Audio thread (cpal callback, realtime: no alloc/locks) ◄── rtrb commands; drives Transport clock
Export thread: own Compositor (offscreen) → GPU RGB→NV12 → async readback ×3 → encoder → muxer
Capture threads: per source → hw encoder → fragmented MP4 on disk; input hooks → telemetry log
ML threads: whisper / matte (lazy-initialised; never on the preview path)
```

- The preview still renders the **same scene description** as export (WYSIWYG invariant).
- Idle means 0% CPU: egui repaints only while playing, animating or handling input.
- Frames: the first version uploads Y and UV planes (R8 + RG8) and converts in the shader. Platform
  zero-copy interop (DMA-BUF / IOSurface / D3D11 shared handles) is an optional optimisation (T4.4).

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

| TS today                                                                                      | Rust target                                                 | Notes                                                                                    |
| --------------------------------------------------------------------------------------------- | ----------------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| `src/state/{schema,migrations,factory,ops,projectStore,autosave,library,transport}.ts`        | `ezdit-model`, `ezdit-storage`, `ezdit-core`                | Zustand → `Store` struct; Immer → `Arc::make_mut`.                                       |
| `src/engine/media/*Math.ts`, `time.ts`, `frameCache.ts`, `residentCache.ts`, `serialQueue.ts` | `ezdit-media` (logic), `ezdit-model` (`timeline_to_source`) | mediabunny/WebCodecs → FFmpeg.                                                           |
| `src/engine/render/{math,layout}.ts`, `src/engine/{captions,keystrokes,effects}`              | `ezdit-scene`                                               | Pure; golden tests.                                                                      |
| `src/engine/render/{compositor,shaders,*Pass,texture,gl,color}.ts`                            | `ezdit-render`                                              | WebGL2 → wgpu, GLSL → WGSL.                                                              |
| `src/engine/autoedit/**`                                                                      | `ezdit-autoedit`                                            | Pure; golden tests.                                                                      |
| `src/engine/telemetry/{fuse,screenMap,cursorVision}.ts`                                       | `ezdit-telemetry`                                           | `companionClient`, `protocol`, `clockSync` are **dropped**.                              |
| `src/engine/audio/**`                                                                         | `ezdit-audio`                                               | Web Audio → cpal + own mixer.                                                            |
| `src/engine/export/**`                                                                        | `ezdit-export`                                              | CanvasSource → wgpu readback + FFmpeg.                                                   |
| `src/recorder/**`                                                                             | `ezdit-capture` (+ HUD in `ezdit-app`)                      | `pipPanel`, `controlPanel`, `systemAudio` matrix, `mime` are **dropped**.                |
| `companion/src/{backend/*,keys,platform}.rs`                                                  | `ezdit-input`                                               | `server, hub, token, origin, protocol, tray, install, single_instance, gui` **dropped**. |
| `src/ml/**`                                                                                   | `ezdit-ml`                                                  | transformers.js → whisper.cpp; MediaPipe → ONNX.                                         |
| `src/editor/{timeline,preview,keys}/*.ts` (non-TSX)                                           | `ezdit-editor`                                              | Pure logic.                                                                              |
| `src/app/**`, `src/editor/**/*.tsx`, `src/ui/**`                                              | `ezdit-app`                                                 | React → egui. Tokens from `src/app/styles.css` `@theme`.                                 |

---

## 3. Agent preamble (frozen contract)

<!-- AGENT-PREAMBLE:START -->

**Project.** ezdit is a fast, local-first desktop video editor for software demos. It records the
screen, webcam, mic and system audio, then edits with auto-zoom, styled cursors, backgrounds,
captions and webcam mattes, and exports MP4. We are migrating it from a TypeScript PWA to Rust. The
TS code under `src/` is the **behavioural reference** until T5.2 deletes it. Port behaviour; do not
port browser workarounds.

**Read discipline (token budget).**

- Read only: this preamble, your task card, the files in your card's _Read_ list (use line ranges)
  and the public `lib.rs` of crates you depend on.
- Never read `node_modules/`, `dist/`, `target/`, `*.lock`, `docs/ui/*.png` (unless your card
  names one screenshot), or `src/**` files outside your Read list.
- Prefer `rg -n` with paths over listing directories. Use golden fixtures in `fixtures/golden/`
  instead of reading TS tests.
- Run quiet commands: `cargo check -p <crate> -q --message-format=short 2>&1 | head -60`,
  `cargo nextest run -p <crate> --status-level fail`.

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

| Item                                                                                                        | Why                                                                     |
| ----------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------- |
| `companion/`, `.github/workflows/companion.yml`, `docs/COMPANION.md`                                        | The app reads global input itself; no loopback server, pairing or tray. |
| `src/app/media/companion.ts`, `src/engine/telemetry/{companionClient,protocol,clockSync}.ts`                | Same process, same monotonic clock.                                     |
| PWA: `vite-plugin-pwa`, service worker, `public/pwa-*`, manifest, `workbox-window`                          | Native install and updater instead.                                     |
| Vercel: `vercel.json`, `.vercel/`, COOP/COEP, Permissions-Policy, `/editor/` base, `scripts/serve-dist.mjs` | No hosting of the editor.                                               |
| OPFS / IndexedDB / `localStorage` / Cache Storage (`src/storage/**`)                                        | Bundles on disk + app data dir.                                         |
| Document PiP HUD, in-page overlay fallback, `getDisplayMedia` capability matrix, MIME negotiation           | Native always-on-top HUD window; native capture APIs.                   |
| ffmpeg.wasm fallback, model CORS/CORP rules, `public/models/README.md` hosting notes                        | Native FFmpeg; models downloaded by the app with sha256 checks.         |
| Vite, TS, React, Tailwind, Zustand, Immer, Biome, Vitest, Playwright, pnpm, `node_modules`, `e2e/`          | Rust toolchain replaces them.                                           |

### 4.2 Changed

- **Recorder**: native capture with system audio on all 3 OS (Windows: WASAPI loopback; macOS:
  ScreenCaptureKit; Linux: PipeWire monitor). The HUD is excluded from capture on Windows
  (`WDA_EXCLUDEFROMCAPTURE`) and macOS (SCK excluded windows). On Linux it falls back to today's
  collapsed dot + `telemetry.hudRects` masking.
- **Cursor telemetry**: absolute positions on Win/mac/X11 via hooks; on Wayland via PipeWire
  `SPA_META_Cursor` (portal `cursor_mode = metadata`), with clicks/keys from evdev (`input` group).
  Cursor vision fusion becomes a fallback only (T1.3 decides from spike S2).
- **Permissions onboarding**: macOS Screen Recording, Camera, Mic, Accessibility / Input
  Monitoring (Info.plist strings, hardened runtime, entitlements); Linux `input` group check; each
  with a one-sentence fix in the UI.
- **Landing (`landing/`)** becomes a download page only, or is removed (open decision D1).
- **Docs**: `AGENTS.md`, `README.md`, `docs/{ARCHITECTURE,STACK,ROADMAP,RECORDER,PRODUCT,UI_PLAN}.md`
  are rewritten for Rust in T5.3. `docs/LANDING.md` and `CURSOR_INTEGRATION.md` are merged or dropped.

### 4.3 Kept as-is (behaviour)

The project JSON schema (plus v2 `assets`), every editing feature in `docs/PRODUCT.md`, auto-edit
algorithms and their defaults, compositor passes and their order, the design language (dark, bone +
steel tokens, Geist fonts), the undo semantics and the keyboard map.

---

## 5. Task cards

Card format: **Tier** (A = strongest model, architecture/FFI/GPU; B = fast or cheap model,
mechanical ports/UI panels/docs) · **Deps** · **Write** · **Read** · **Deliver** · **Verify**.
Size: S < 500, M 500–1500, L > 1500 changed lines (split L cards if a PR grows past ~2000 lines).

### Phase 0 — Foundation

### T0.1 Workspace scaffold & CI

- Tier A · Deps: none · Size M
- Write: `Cargo.toml`, `crates/*/` (stubs only: `Cargo.toml` + `lib.rs`/`main.rs`), `rust-toolchain.toml`,
  `rustfmt.toml`, `clippy.toml`, `deny.toml`, `.cargo/config.toml`, `xtask/`, `.github/workflows/rust.yml`,
  `.gitignore` (add `target/`), one line in `AGENTS.md` pointing to `Rust.md`.
- Read: §1.3, §2.1 of this file; `.github/workflows/ci.yml` (structure only).
- Deliver: workspace with all 15 crates compiling as empty stubs. `[workspace.dependencies]`
  pre-declares every dependency in §1.3 (versions current on crates.io), so later agents rarely touch
  the root. Lints: `unwrap_used`/`expect_used` deny, `unsafe_code` forbid in pure crates. CI matrix:
  ubuntu / macos / windows with `fmt`, `clippy`, `nextest`, `deny`, sccache, FFmpeg dev libs
  installed per OS, and Mesa lavapipe on Linux for headless wgpu tests. The existing TS CI keeps
  running untouched.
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
- Verify: `cargo check --workspace`; serde round-trip test on a TS-produced project JSON
  (`fixtures/golden/model/` once T0.3 lands, or an inline sample).

### T0.3 Golden fixtures from TS

- Tier B · Deps: T0.1 · Size M
- Write: `scripts/golden/**` (TS, run through vitest with `GOLDEN=1`), `fixtures/golden/**`.
- Read: the `*.test.ts` files of the modules listed in Deliver (only to pick representative inputs).
- Deliver: deterministic JSON `{ input, output }` cases per module: `state/ops`, `state/migrations`,
  `editor/timeline/{timelineMath,pendingOps,selection,timecode}`, `editor/preview/{gestures,viewport}`,
  `engine/autoedit/*`, `engine/captions/layout`, `engine/keystrokes`, `engine/effects/blur`,
  `engine/render/{math,layout}` (scene snapshots), `engine/audio/{envelope,schedule,mix,chunks}`,
  `engine/media/*Math`, `engine/telemetry/{fuse,screenMap}`, `ml/{vad,captionLayout,captionEdit,transcript}`,
  `app/media/placement`, `editor/keys/generate`. Add a `fixtures/golden/README.md` with one line per
  file and float tolerance rules (1e-6 abs unless noted).
- Verify: `GOLDEN=1 pnpm vitest run scripts/golden` regenerates byte-identical files.

### T0.4 Spikes (throwaway, parallel) → Gate G0

Code lives in `spikes/<name>/` (separate small binaries inside the workspace, excluded from release).
Each spike writes a ≤ 15-line findings note into its PR body; the orchestrator copies the verdict to §10.

- **S1 Preview** (Tier A): egui window plus wgpu paint callback playing a 1080p60 H.264 and a 4K30
  HEVC file decoded by FFmpeg (hwaccel when available), NV12→RGB in WGSL, at a steady 60 fps.
  Measure CPU %, frame time and scrub-to-keyframe latency. Run on Linux (Wayland + X11) and in CI on
  mac and Windows. **Pass:** 60 fps, < 30% of one core, scrub < 50 ms. **Fail →** retry with the Iced
  `shader` widget (S1b) before changing course.
- **S2-L / S2-M / S2-W Capture** (Tier A, one agent per OS): 30 s of full-screen 60 fps + system
  audio + mic → hardware-encoded fragmented MP4. Linux: portal + PipeWire with cursor metadata (log
  absolute cursor positions); evdev clicks. mac: SCK video + audio, own window excluded.
  Windows: WGC + WASAPI loopback, `WDA_EXCLUDEFROMCAPTURE` HUD. Evaluate `scap` and `nokhwa`.
  **Pass:** A/V drift < 40 ms over 30 s; the file survives a kill (fragmented MP4).
- **S3 Export** (Tier A): offscreen wgpu scene 1080p60 → compute RGB→NV12 → triple-buffered async
  readback → FFmpeg hardware H.264 → MP4. **Pass:** ≥ 3× realtime on hardware, ≥ 1× with OpenH264.

> mac/Windows hardware validation may need the user (or self-hosted runners). The orchestrator asks
> the user to run `cargo run -p spike-<name> --release` and paste the printed metrics.

**Gate G0:** S1 plus at least two of S2 pass, and S3 passes. Record the chosen webcam crate,
whether `scap` is used, and whether cursor vision is still needed.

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
  blur), captions and keystroke chips via cosmic-text rasterised only on change, redaction blocks
  (≤ 8, two scratch targets). Pass order identical to today.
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

### Phase 3 — Desktop UI (egui). T3.1 first; the rest in parallel against stubs/demo

### T3.1 App shell & design system

- Tier A · Deps: T0.2 · Size L
- Write: `crates/ezdit-app/src/{main,app,theme,fonts,icons,shell,shortcuts,toasts}.rs`, `crates/ezdit-app/src/ui/**`, `assets/fonts`, `assets/icons`.
- Read: `src/app/styles.css` (`@theme` block), `src/app/{EditorShell,Header,PanelRail,StatusBar,WelcomeState,BootSplash}.tsx`,
  `src/ui/*.tsx` (props only), screenshot `docs/ui/declutter-1440x900-default.png`.
- Deliver: eframe app on wgpu sharing the device with `ezdit-render`; tokens → `egui::Style`; Geist
  fonts; Lucide icon font; primitives (Button, IconButton, Select, Slider, NumberField, Toggle,
  Segmented, Dialog, Tooltip, Toast, Splitter, Panel); shell layout (header, rail, media bin, preview,
  inspector, timeline, status bar) with collapsible panels; shortcut dispatcher; Store/Transport wiring;
  puffin dev overlay (F12).
- Verify: `egui_kittest` snapshot of the shell at 1440×900 and 1280×800; startup time log < 500 ms.

### T3.2 Timeline

- Tier B (A if the PR > 1500 lines) · Deps: T3.1, T1.6 · Size L
- Write: `crates/ezdit-app/src/timeline/**`.
- Read: `src/editor/timeline/{Timeline,TrackRow,ClipView,TimelineChrome,ZoomLane,CaptionLane,KeystrokeLane,SegmentBlock,ClipMedia}.tsx` (structure only), screenshot `docs/ui/phase-4a-lanes-1440x900.png`.
- Deliver: ruler, playhead (painted from Transport, never via state), tracks (video up / audio down),
  clips with filmstrips/waveforms, trim/split/move/snap/cross-track, lanes (zoom, captions, keys,
  blur), virtualisation, zoom/scroll, one undo entry per gesture.
- Verify: kittest interaction tests (drag, trim, split → undo).

### T3.3 Preview & selection overlay

- Tier A · Deps: T3.1, T1.4, T1.6, T2.2a (API) · Size L
- Write: `crates/ezdit-app/src/preview/**`.
- Read: `src/editor/preview/{PreviewCanvas,SelectionOverlay}.tsx`, `src/app/PreviewPane.tsx`.
- Deliver: preview viewport via a wgpu paint callback (fit, DPR cap 2, adaptive scale),
  drag/resize/rotate handles, snapping guides, aspect lock, blur block editing, crop.
- Verify: kittest gesture tests; 60 fps with the demo source.

### T3.4 Inspector

- Tier B · Deps: T3.1 · Size L
- Write: `crates/ezdit-app/src/inspector/**`.
- Read: `src/editor/inspector/**/*.tsx` (fields/ranges only), screenshot `docs/ui/phase-4b-inspector.png`.
- Deliver: every section (transform, background, webcam/mask/matte, cursor, captions style, keys,
  blur, audio, zoom/spotlight) bound to ops with transactions for sliders.
- Verify: kittest per section (edit → one undo entry).

### T3.5 Media library, import & projects

- Tier B · Deps: T3.1, T1.7 · Size M
- Write: `crates/ezdit-app/src/{media,projects}/**`.
- Read: `src/app/{MediaBin}.tsx`, `src/app/media/MediaLibrary.tsx`, `src/app/projects/**`.
- Deliver: OS drag-and-drop and `rfd` import, hover previews (scrub + audio), project menu
  (new/open/rename/duplicate/delete/recent, reveal in file manager), welcome state, relink-missing dialog.
- Verify: kittest flows with the demo provider.

### T3.6 Dialogs

- Tier B · Deps: T3.1 · Size M
- Write: `crates/ezdit-app/src/dialogs/**`.
- Read: `src/app/export/ExportDialog.tsx`, `src/app/captions/GenerateCaptionsDialog.tsx`, `src/ml/ModelStatusCard.tsx`,
  `src/app/media/VoiceoverDialog.tsx`, `src/app/CheatsheetDialog.tsx`.
- Deliver: export (preset, codec from probed capabilities, output path, progress, cancel, reveal),
  captions generation + model status card, voiceover, settings, cheatsheet.

### T3.7 Recorder UI & HUD

- Tier A · Deps: T3.1, T2.5C (API) · Size M
- Write: `crates/ezdit-app/src/recorder/**`.
- Read: `src/recorder/RecordButton.tsx`, `src/app/media/keysPreferences.ts`, screenshot `docs/ui/phase-4b-recorder.png`.
- Deliver: source pickers (display/window, webcam, mic, system audio), toggles (auto-zoom, keys, SFX),
  countdown, a floating always-on-top HUD (separate egui viewport, no decorations, excluded from
  capture where supported, collapses to a dot on Linux), global hotkeys, permission onboarding cards.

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

### T4.5 Parity QA

- Tier B (several agents, one per feature area) · Deps: T4.1–T4.3
- Deliver: walk `docs/PRODUCT.md` feature by feature on Linux (and mac/Windows through the user or
  runners), file issues, fix small gaps. Output: a parity checklist in §10.

**Gate G1:** every PRODUCT.md feature works natively; export ≥ 3× realtime with a hardware encoder;
preview 1080p60 stays within budget; projects open and save; recording works on 3 OS.

### Phase 5 — Ship & cleanup → Gate G2

### T5.1 Packaging, signing, updates

- Tier A · Deps: G1 · Size M
- Write: `packaging/**`, `xtask/src/package.rs`, `.github/workflows/release.yml`.
- Deliver: `cargo-packager` bundles (Windows NSIS + MSI, macOS universal .app/.dmg with notarisation,
  Linux AppImage/.deb/.rpm + Flatpak manifest with portal permissions); bundled LGPL FFmpeg shared
  libs + `THIRD_PARTY_LICENSES`; updater feed from GitHub Releases on tag `v*`; macOS Info.plist usage
  strings + entitlements; app id `dev.gotors.ezdit`.

### T5.2 Remove the web app

- Tier B · Deps: G1 (and T5.4 if chosen) · Size L (deletions)
- Delete: everything in §4.1, `src/`, `index.html`, `vite.config.ts`, `vitest.config.ts`,
  `playwright.config.ts`, `tsconfig.json`, `biome.json`, `package.json`, `pnpm-*`, `.nvmrc`, `public/`
  (after moving fonts/sounds/icons to `assets/`), `e2e/`, `scripts/` (move `generate-sfx` to xtask
  if still needed), `spikes/`, TS CI jobs, `test-results/`, `dist/`. Keep `fixtures/golden/` frozen
  (now owned by Rust tests).

### T5.3 Docs rewrite

- Tier B · Deps: T5.2 · Size M
- Write: `AGENTS.md`, `README.md`, `docs/**`.
- Deliver: AGENTS.md (Rust stack, commands, folder map, conventions, performance rules, DoD, all from
  §3), ARCHITECTURE (Rust), STACK (§1), ROADMAP (post-migration), RECORDER (native capture +
  permissions per OS), PRODUCT (desktop wording), UI_PLAN (egui). Delete COMPANION, LANDING,
  CURSOR_INTEGRATION (merge the useful parts into ARCHITECTURE). `Rust.md` moves to
  `docs/history/RUST_MIGRATION.md`.

### T5.4 (Optional, decision D2) PWA → desktop project bridge

- Tier B · Deps: T1.7 · Must merge **before** T5.2
- Deliver: a last PWA release with "Export project (.ezdit.zip)" (project.json + media + telemetry)
  and a desktop importer that converts it into a bundle.

**Gate G2:** signed installers for 3 OS install, launch, record, edit and export; no TS/web code
remains; docs match the code.

---

## 6. Orchestration plan

### 6.1 Waves

| Wave | Cards (parallel inside a wave)                                          | Max concurrent agents | Exit                          |
| ---- | ----------------------------------------------------------------------- | --------------------- | ----------------------------- |
| W0   | T0.1                                                                    | 1                     | CI green on 3 OS              |
| W1   | T0.2 · T0.3 · S1 · S2-L · S2-M · S2-W · S3                              | 7                     | **G0**                        |
| W2   | T1.1 · T1.2a · T1.2b · T1.3 · T1.4 · T1.5 · T1.6 · T1.7 · T3.1          | 8–9                   | pure crates golden-green      |
| W3   | T2.1 · T2.2a · T2.3 · T2.4 · T2.5C · T2.6a · T2.6b · T3.4 · T3.5 · T3.6 | 8–10                  | engines + panels merged       |
| W4   | T2.2b · T2.5L/M/W · T3.2 · T3.3 · T3.7                                  | 7                     | full app runs with real media |
| W5   | T4.1 · T4.2 · T4.3 → T4.4 · T4.5                                        | 3 → 4                 | **G1**                        |
| W6   | T5.4 (opt) → T5.1 · T5.2 → T5.3                                         | 2                     | **G2**                        |

```mermaid
flowchart LR
  T01[T0.1] --> T02[T0.2] & T03[T0.3] & SP[Spikes S1 S2 S3]
  SP --> G0{G0}
  T02 & T03 --> P1[Phase 1 pure ports]
  T02 --> T31[T3.1 shell]
  G0 --> P2[Phase 2 engines]
  P1 --> P2
  T31 --> P3[Phase 3 UI panels]
  P2 & P3 --> P4[Phase 4 integration]
  P4 --> G1{G1}
  G1 --> P5[Phase 5 ship and cleanup]
  P5 --> G2{G2}
```

### 6.2 Agent roster

| Role                 | Count    | Model tier                                                   | Responsibility                                                                   |
| -------------------- | -------- | ------------------------------------------------------------ | -------------------------------------------------------------------------------- |
| Orchestrator         | 1        | Strongest                                                    | Runs waves, writes briefs from §7.3, merges order, updates §10, resolves RFCs.   |
| Architect            | 1        | A                                                            | T0.1, T0.2, then on call for RFCs to core/model.                                 |
| Spike engineers      | 5        | A                                                            | S1, S2-L/M/W, S3.                                                                |
| Porters (pure logic) | 8        | B (default delegate, e.g. `opencode-go/deepseek-v4.1-flash`) | Phase 1 cards. Mechanical, golden-tested.                                        |
| Engine engineers     | 6–9      | A                                                            | Phase 2 cards and T4.1.                                                          |
| UI engineers         | 6        | A for T3.1/T3.3/T3.7, B for the rest                         | Phase 3.                                                                         |
| Reviewer             | 1 per PR | A (fresh agent per review)                                   | Reviews against the card + preamble, fixes small issues, rebases, squash-merges. |
| QA / parity          | 3–4      | B                                                            | T4.5.                                                                            |
| Release / docs       | 2        | A (T5.1), B (T5.2, T5.3)                                     | Phase 5.                                                                         |

Rules: parallel agents run in **separate worktrees** (`isolation: worktree`). Follow-ups on the same
card go to the **same agent session** (warm context). A review is always a **new** agent.

### 6.3 Merge order and conflict policy

- Merge in dependency order inside a wave: contracts → pure → engines → UI.
- Only the orchestrator edits the root `Cargo.toml`, the `Cargo.lock` regeneration, `.github/workflows/rust.yml`
  and §10 of this file.
- An RFC to `ezdit-core`/`ezdit-model` pauses dependent PR merges until it lands; then
  dependents rebase.

---

## 7. Token & context-cache strategy

### 7.1 Principles

1. **Stable shared prefix.** Every brief starts with the same fixed text (§7.3) and references the
   frozen preamble by markers. Providers cache identical leading tokens, so N agents pay for the
   prefix about once. Put variable data last.
2. **Frozen file head.** §0–§9 do not change during execution. Status only goes into §10 at the end
   of the file, so reads of the head stay cache-friendly.
3. **Interface-first.** T0.2 publishes signatures for every crate. Agents read `lib.rs` of their
   dependencies (tens of lines), never their internals.
4. **Golden fixtures instead of reading tests.** One TS export pass (T0.3) replaces thousands of
   lines of TS test reading across eight porting agents.
5. **Narrow read lists with line ranges.** Every card names exact files. Agents use
   `rg -n <symbol> <path>` and `read_file` ranges, never whole-directory dumps.
6. **Quiet tooling.** Short message formats, `head`/`tail` on build output, `--status-level fail`.
   Never paste full compiler logs into replies.
7. **Model tiering.** Tier B for mechanical ports, panels, docs and QA; Tier A only where judgement
   or FFI/GPU expertise matters (§6.2).
8. **Warm sessions.** Fix-ups go to the agent that wrote the code; new agents only for new cards or
   reviews.
9. **Short handoffs.** Final replies are ≤ 10 bullets + the PR line. The orchestrator stores one line
   per card in §10, not transcripts.
10. **Small PRs.** About 2000 changed lines max. Reviews stay cheap and conflicts stay rare.
11. **Screenshots sparingly.** At most one reference PNG per UI card (images are expensive).
12. **Shared build cache.** `sccache` locally and in CI, plus a shared `CARGO_HOME`, so worktrees
    don't rebuild FFmpeg bindings and wgpu from scratch (saves wall-clock time and retries).

### 7.2 What each agent loads (budget guide)

| Agent type      | Loads                                                                  | Approx. input |
| --------------- | ---------------------------------------------------------------------- | ------------- |
| Porter (Tier B) | preamble + card + 1–4 TS files (ranges) + 1–2 `lib.rs` + golden README | 15–35k tokens |
| Engine (Tier A) | preamble + card + TS refs + spike code + dependency `lib.rs`           | 30–60k tokens |
| UI (Tier A/B)   | preamble + card + theme block + 1 screenshot + `ui/` primitives API    | 25–45k tokens |
| Reviewer        | preamble + card + PR diff                                              | 15–40k tokens |

### 7.3 Brief template (copy exactly; variable lines last)

```
You are implementing one task card of the ezdit Rust migration (TS PWA → native Rust desktop app).
1) Read the agent preamble: awk '/^<!-- AGENT-PREAMBLE:START/{f=1} f{print} /^<!-- AGENT-PREAMBLE:END/{exit}' Rust.md
2) Read your card: awk '/^### <ID> /{f=1;print;next} /^### /{f=0} f' Rust.md
3) Work only in the card's Write scope; read only its Read list and dependency lib.rs files.
4) Verify with the card's Verify line plus the preamble's Definition of done.
5) Ship per the preamble's Ship flow. Reply with ≤10 bullets and the PR line.
CARD: <ID>   (spikes: T0.4 + spike name; per-OS capture: T2.5L)
BRANCH: rs-<id>-<slug>
NOTES: <optional: RFCs landed since wave start, user decisions, spike verdicts>
```

Review brief:

```
You are reviewing one PR of the ezdit Rust migration.
1) Read the agent preamble (same command as implementers) and the card named below.
2) Read only the PR diff (gh pr diff) and files it touches.
3) Check: card deliverables, write-scope respected, DoD green, perf rules, no unwrap/panic,
   user-readable errors, golden tests used. Fix small issues directly, rebase, squash-merge.
4) Reply with ≤8 bullets: verdict, fixes made, follow-ups for the orchestrator.
CARD: <ID>
PR: <URL>
```

---

## 8. Risks & mitigations

| Risk                                                     | Mitigation                                                                                                                |
| -------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| egui looks "dev-tool"                                    | T3.1 invests in theme, custom painters and animation; Rerun proves it can look good; kittest snapshots guard regressions. |
| FFmpeg licensing / bundling                              | LGPL shared build only, `cargo-deny`, licence file, no x264/x265; hardware encoders + OpenH264.                           |
| Wayland: no global cursor, input needs the `input` group | PipeWire cursor metadata for position; evdev for clicks with a clear onboarding card; vision fallback.                    |
| macOS TCC permissions and notarisation                   | Hardened runtime, entitlements and usage strings in T5.1; signing secrets in CI; user-run spike validation.               |
| GPU / driver variance (NVIDIA on Wayland, old Intel)     | wgpu backend fallbacks (Vulkan → GL), software decode fallback, adaptive render scale.                                    |
| A/V sync in recording                                    | Single monotonic clock for capture + input; drift measured in S2 and in T2.5C tests.                                      |
| Parallel agents colliding on shared files                | Disjoint write scopes, root files owned by the orchestrator, worktrees, small PRs.                                        |
| Port drift from TS behaviour                             | Golden fixtures + reference render PNGs + parity QA (T4.5).                                                               |
| Whisper/ONNX model size and GPU EP availability          | Lazy download with status, CPU fallback, smallest viable models by default.                                               |

---

## 9. Open decisions (defaults apply if the user doesn't answer)

| ID  | Decision                                                    | Default                                                                      |
| --- | ----------------------------------------------------------- | ---------------------------------------------------------------------------- |
| D1  | Keep `landing/` as a download page?                         | Yes, as a static download page; editor hosting removed.                      |
| D2  | Ship the PWA → desktop project bridge (T5.4)?               | No (current users are few); revisit before T5.2.                             |
| D3  | Code-signing accounts (Apple Developer ID, Windows signing) | Required for G2; user provides them as CI secrets.                           |
| D4  | Default projects location                                   | `~/Videos/ezdit/` (platform video dir via `directories`).                    |
| D5  | Minimum OS versions                                         | Windows 10 2004+, macOS 13+, Linux with PipeWire ≥ 0.3 + xdg-desktop-portal. |

---

## 10. Status board (mutable — append only below this line)

| Card  | State | Branch / PR | Notes |
| ----- | ----- | ----------- | ----- |
| T0.1  | todo  |             |       |
| T0.2  | todo  |             |       |
| T0.3  | todo  |             |       |
| S1    | todo  |             |       |
| S2-L  | todo  |             |       |
| S2-M  | todo  |             |       |
| S2-W  | todo  |             |       |
| S3    | todo  |             |       |
| T1.1  | todo  |             |       |
| T1.2a | todo  |             |       |
| T1.2b | todo  |             |       |
| T1.3  | todo  |             |       |
| T1.4  | todo  |             |       |
| T1.5  | todo  |             |       |
| T1.6  | todo  |             |       |
| T1.7  | todo  |             |       |
| T2.1  | todo  |             |       |
| T2.2a | todo  |             |       |
| T2.2b | todo  |             |       |
| T2.3  | todo  |             |       |
| T2.4  | todo  |             |       |
| T2.5C | todo  |             |       |
| T2.5L | todo  |             |       |
| T2.5M | todo  |             |       |
| T2.5W | todo  |             |       |
| T2.6a | todo  |             |       |
| T2.6b | todo  |             |       |
| T3.1  | todo  |             |       |
| T3.2  | todo  |             |       |
| T3.3  | todo  |             |       |
| T3.4  | todo  |             |       |
| T3.5  | todo  |             |       |
| T3.6  | todo  |             |       |
| T3.7  | todo  |             |       |
| T4.1  | todo  |             |       |
| T4.2  | todo  |             |       |
| T4.3  | todo  |             |       |
| T4.4  | todo  |             |       |
| T4.5  | todo  |             |       |
| T5.1  | todo  |             |       |
| T5.2  | todo  |             |       |
| T5.3  | todo  |             |       |
| T5.4  | opt   |             |       |

Gates: G0 ☐ · G1 ☐ · G2 ☐

Amendments: _(none)_
