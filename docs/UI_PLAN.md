# UI direction — Graphite & Bone on Rune

Status: the shell, timeline, preview, inspector, dialogs and recorder HUD are implemented in
`crates/ezdit-app` with Rune. This document is the design contract for new UI work; it is not a
refactor plan for the deleted web app.

## Direction: one instrument, one signal

Warm near-black surfaces, bone-white type, a bone primary action, and one muted steel signal for
focus, playhead, selection and progress. The chrome is deliberately colourless so the video being
edited is the only saturated object on screen.

- **Bone is the primary action.** One bone-filled element per view (Import, Record, Export, Save).
- **Steel is signal, never decoration.** Focus ring, playhead, selected clip, selected tab underline,
  progress fill, active tool. It may be the only coloured thing in a panel.
- **Semantic colour only in states.** Danger for destructive/recording, warning for pending or
  limited, success for saved/complete, info for non-blocking notes. Never as a category colour.
- **Lanes use tinted surfaces, not hue utilities.** Screen, webcam and audio lanes read as surfaces
  with one semantic tint each.

## Tokens

Defined once in `crates/ezdit-app/src/theme.rs`; Rune colours are linear-light, so the sRGB hex
values are decoded at startup.

| Role          | Hex         | Use                                     |
| ------------- | ----------- | --------------------------------------- |
| Canvas        | `#080807`   | app background, stage surround          |
| Surface       | `#0C0C0B`   | panels, timeline lanes                  |
| Panel         | `#10100F`   | media bin, inspector, header            |
| Panel raised  | `#151513`   | popovers, menus, cards                  |
| Raised        | `#1B1B18`   | active segment, control fill            |
| Hover         | `#22221F`   | row/control hover                       |
| Overlay       | `#262521`   | tooltip, toast                          |
| Line          | `#FFFFFF0F` | decorative separators                   |
| Line strong   | `#FFFFFF1C` | control edge at rest                    |
| Line control  | `#6B6459`   | 3.26:1 control boundary (WCAG 1.4.11)   |
| Ink           | `#F2EFE9`   | primary text (17.1:1)                   |
| Muted         | `#ADA79D`   | secondary text (8.2:1)                  |
| Faint         | `#827C72`   | metadata (4.6:1 on panel)               |
| Ghost         | `#5A544B`   | decorative icon / disabled only         |
| Bone          | `#E9E4D8`   | primary action                          |
| Bone ink      | `#141310`   | text on bone                            |
| Steel         | `#A9BCC9`   | signal / focus / selection (10.0:1)     |
| Danger        | `#C97A6B`   | destructive / recording (6.0:1)         |
| Warning       | `#C9A25F`   | caution / pending (8.2:1)               |
| Success       | `#8FAE96`   | saved / complete (8.1:1)                |
| Info          | `#93A9B8`   | neutral information (8.0:1)             |

`theme::metrics` owns spacing, heights and radii; widgets must not invent their own numbers.

## Type

One family: **Geist** (OFL, bundled in `assets/fonts`) with **Geist Mono** for timecode, numeric
fields, ids and timers. Base body 13 px, metadata 11 px, section label 11 px with +0.04 em tracking,
display only in welcome/empty states. Numeric controls use tabular numerals.

Small type never carries hierarchy alone: use spacing, surface steps and weight. No label below
10.5 px; no text below 4.5:1 except disabled/ghost.

## Layout

Rune lays out with Taffy (Flexbox/Grid), so every surface is a real element tree:

```
header (48)
├─ media rail / panel (resizable)
├─ stage
│  ├─ preview (NativeSurface + overlay)
│  └─ timeline (resizable, collapsible)
└─ inspector (resizable, collapsible)
status bar (24)
```

- Panels collapse to rails rather than disappearing; the preview keeps at least 40% of the width.
- The default project fits the default timeline height without scrolling: compact track heights,
  clear scroll affordance, sticky ruler.
- Dialogs are centred overlays with a scrim; settings and export use two columns, not stacked cards.
- Empty states use one plain sentence and one action.

## Motion

Rune's analytic springs are the motion system. No CSS-style duration hacks, no overshoot in chrome.

| Interaction              | Spring                     |
| ------------------------ | -------------------------- |
| Panel resize / collapse  | critically damped, ~180 ms |
| Selection, hover         | critically damped, ~120 ms |
| Playhead / camera        | product spring (see scene) |
| Toast in/out             | ~220 ms, no bounce         |
| Dialog enter             | 12 px rise + opacity, 180 ms |

- Animations retarget rather than restart; interrupting a spring keeps its velocity.
- `prefers-reduced-motion` equivalent: a setting that snaps spring animations (`Tx::instant()`).
- Idle windows must stop redrawing. `poll` returns true only when visible state changed.

## Rune implementation rules

Read `crates/ezdit-app/RUNE_API.md` first. The idioms that matter:

- `view(&State, &mut Cx) -> El` is a pure function. Mutate state only in handlers; handlers queue
  until the next commit and springs retarget from the old position.
- Use Taffy layout (`.row()`, `.col()`, `.grow()`, `.gap()`, `.padding()`) before absolute
  positioning. Absolute coordinates are for overlays, drag ghosts and the HUD only.
- Use Parley text through Rune's `text` elements; never rasterise UI text by hand. The compositor's
  caption/keystroke passes are the only place text is baked into a texture.
- Give every interactive element a stable key (`.key("timeline.clip.…")`). Keys are the contract for
  headless tests and command scripts; changing one is a test-visible API change.
- Focus, hit targets and roles come from Rune/AccessKit. Every pointer action has a keyboard path;
  focus rings use steel and are never removed.
- Preview frames go through `NativeSurface`, not through CPU copies. The compositor writes the
  texture; Rune presents it.
- Do not add a second styling system. Colours, spacing and type come from `theme.rs` and `ui/mod.rs`.

## Component map

| Surface              | Module                                   |
| -------------------- | ---------------------------------------- |
| App shell, header, status, resize | `app.rs`, `shell.rs`         |
| Design primitives    | `ui/mod.rs`, `theme.rs`, `icons.rs`, `fonts.rs` |
| Timeline             | `timeline/{mod,geometry,lanes,paint,state,edit}.rs` |
| Preview + selection  | `preview/{mod,render,overlay,gesture,viewport}.rs` |
| Inspector            | `inspector/{mod,widgets,pure}.rs`        |
| Media library        | `media/{mod,panel,library,picker,preview,recording_import}.rs` |
| Projects + welcome   | `projects/{mod,format,library,menu,reveal,welcome}.rs` |
| Dialogs              | `dialogs/{export,settings,captions,voiceover,model_status,cheatsheet,common}.rs` |
| Recorder + HUD       | `recorder/{mod,state,hud,countdown,pickers,onboarding,hotkeys,glyphs}.rs` |
| Command palette      | `command_palette.rs`                     |
| Shortcuts            | `shortcuts.rs`                           |
| Toasts               | `toasts.rs`                              |

Flows that combine surfaces (record → place → auto-edit, matte, captions) live in `flows/`; they own
the async wiring and keep widgets pure.

## Interaction and accessibility

- Timeline clips: click selects, drag moves, edge drag trims, double-click renames, `S` splits.
  Snapping is visible with a 1 px steel guide, never a glow.
- Preview handles: 8 resize points plus rotation; Shift locks aspect; Escape cancels a gesture.
- Numeric inspector fields scrub horizontally and accept typed values; every control is reachable
  with Tab and adjustable with arrows.
- State is never colour-only: selection adds a 1 px steel border and a label; recording adds a dot
  **and** the word "Recording".
- 4.5:1 text contrast, 3:1 control boundaries, 24 px minimum hit target, visible focus everywhere.

## Performance constraints

- `view` allocates only on commit; steady-state playback updates the surface and playhead without
  rebuilding the tree.
- No layout thrash: fixed track heights, virtualised timeline lanes, no nested scroll containers.
- The timeline paints with Rune elements and the compositor; filmstrips and waveforms are uploaded
  as textures only when their cache entry changes.
- Target 60 fps at 1080p with CPU < 2 ms and GPU < 4 ms; the F12 overlay reports frame time.
- Cold start to an interactive window < 500 ms.

## Verifying UI work

Use the text tree, scripted inputs and the virtual clock before any screenshot:

```bash
cargo run -p ezdit -- --tree /tmp/tree.json --settle
cargo run -p ezdit -- --script /tmp/events.json --frames 60 --every 6 --strip /tmp/strip.png
cargo run -p ezdit -- --snap /tmp/ezdit.png --at 0.4 --size 1440x900
```

Assert layout via `rt.presented("key")`, interaction via `Runtime` pointer/key events, and
accessibility via `accessibility_json()`. Render at most 1–2 PNGs per UI task as a final visual
check — never iterate in a screenshot loop.

## Known gaps

- The welcome/empty state is intentionally sparse; it grows only when it teaches something.
- The command palette covers core actions, not every inspector field.
- Reduced-motion is a setting; it should also read the OS preference when Rune exposes it.
- Linux HUD placement is compositor-controlled; the dot + mask fallback is the supported path.
