# ezdit — UI direction, tokens and refactor plan

Status: design research + build plan. No application code is changed in this PR.
Scope: `src/app`, `src/ui`, `src/editor/inspector`, `src/editor/timeline`, `src/editor/preview`, `src/recorder`.
Audited at `1a6b11e` (WS-10 shell, WS-5 timeline, WS-6 preview, WS-3 renderer).
Board: [`docs/ui/index.html`](./ui/index.html) · screenshot [`docs/ui/design-board-1440x900.png`](./ui/design-board-1440x900.png)

---

## TL;DR

The new shell is a real editor: media bin, inspector sections, export dialog, four-lane timeline, direct
manipulation in the preview. What is missing is a point of view. Mint `#34D399` currently does nine jobs
(primary action, selection, focus, playhead, slider fill, empty-state dot, export progress, success,
brand), so none of them reads as important. The interface is also too small: 114 labels are **10.5px or
smaller**, and 67 uses of `text-faint` sit at **3.69:1** contrast.

Recommended direction: **Graphite & Bone** — warm near-black surfaces, bone-white type, a bone primary
action, and one muted steel signal (`#A9BCC9`) for focus/playhead/selection/progress. It is the
discipline of Linear with the warmth of a film tool, without the indigo or the glow.

The single biggest layout fix is the timeline: its sequence is **428px tall** inside a **247px** viewport
at 1440×900. Microphone starts at `y=910` and System audio at `y=968` — both below the fold. A compact
density (48/38 tracks, 176px headers, 304px default) shows the whole default project without scrolling.

---

## 1. Audit of the current shell

### Evidence

| 1440 × 900                                                    | 1280 × 800                                                    |
| ------------------------------------------------------------- | ------------------------------------------------------------- |
| ![Current shell at 1440×900](./ui/current-shell-1440x900.png) | ![Current shell at 1280×800](./ui/current-shell-1280x800.png) |

| Export dialog                                              | Design board                                             |
| ---------------------------------------------------------- | -------------------------------------------------------- |
| ![Current export dialog](./ui/current-export-1440x900.png) | ![Graphite & Bone board](./ui/design-board-1440x900.png) |

### Measured layout

| Surface        | 1440 × 900 | 1280 × 800 |
| -------------- | ---------- | ---------- |
| Header         | 48px       | 48px       |
| Media bin      | 267px      | 267px      |
| Inspector      | 295px      | 295px      |
| Preview column | 878 × 540  | 718 × 440  |
| Timeline       | 287px      | 287px      |
| Status bar     | 24px       | 24px       |

Timeline internals (from `src/editor/timeline/timelineMath.ts`): toolbar 40, ruler 32, effects 34,
video strip 28, video track 78, audio divider 30, audio track 58, bottom strip 28, captions 36.
Sequence total **428px**; visible sequence area **247px** (287 − 40 toolbar). At 1440×900 the first two
tracks are visible; the measured DOM places Microphone at `y=910` and System audio at `y=968`, both
below the 900px viewport. There is no persistent vertical scrollbar or "2 more tracks" affordance.

At 1280×800 the inspector is cut at its first Appearance field. It scrolls, but the panel reads as
truncated. The inspector threshold is `min-width: 1280px`, so the most cramped viewport gets the full
295px panel plus a 267px media bin, leaving a 718px preview.

### What feels generic, cramped or noisy

1. **Accent inflation.** 138 accent references in `src` (grep, this commit). Mint is the primary CTA,
   play button, playhead, selection ring, handle fill, slider fill/thumb, focus ring, snapping state,
   empty-state dot, success icon and export progress. There is no hierarchy between "record my screen"
   and "this slider is on".
2. **Tailwind swatch clips.** Timeline kinds are emerald, sky, indigo, fuchsia and violet, each with a
   6–18px saturated glow (`rgba(16,185,129,.45)` etc.). Pink `bg-pink-400` snap guides. 91 raw hue
   utilities across app/editor/ui/recorder. This is the default palette, not a lane system.
3. **Density by shrinking type.** 114 text nodes at ≤10.5px; 67 `text-faint` (#626D7E on #0A0E14 =
   3.69:1) and 20 `text-ghost` (#3D4655 = 2.03:1). Small type is doing the work that spacing and
   surface steps should do.
4. **Flat elevation.** Panels, header, media bin, inspector and timeline are all within 1–2 RGB steps of
   each other, then separated by the same 7% hairline. Depth is attempted with 20 backdrop blurs,
   radial mint glows and gradient shadows. The result is soft and generic.
5. **No motion identity.** Utility fades (160–220ms) exist, but nothing else. Shimmer animates
   `background-position` (repaint) and export progress animates `width` (layout). Both are measurable
   jank in an otherwise 60fps app.
6. **Clip language is not product-specific.** Screen and webcam are both rounded rectangles with
   icons. There is no filmstrip language, no fade affordance at rest, no clear "this is a screen take"
   cue beyond a tint.
7. **The timeline eats the stage.** 428px of sequence in a 287px panel is the layout version of the
   typography problem: the tool is optimized for chrome, not the work.
8. **Missing trust signals.** Autosave exists but the shell never shows `Saving / Saved / Error`.
   Export is now a real dialog, but the primary action is the same mint as everything else. The empty
   media bin says "empty" but has no skeleton or drag affordance until you hover.
9. **No typeface.** System UI at 13px is safe, but the product has no typographic voice. Numbers use
   mono inconsistently (9px, 10px, 11px, 12px) and timecode is `mm:ss.cc`, not editor timecode.
10. **Accessibility debt.** Timeline clips are `div`s with pointer handlers and no `tabIndex`/`role`;
    preview handles are pointer-only; some icon targets are 20px; at-rest control borders are under 3:1.
    Focus rings exist globally, which is a good base, but state cannot be color-only.

### What is already good and should survive

- The shell's information architecture: media → preview → inspector → timeline → status.
- `ResizablePanel`, the media bin empty state, export dialog structure and the timeline virtualization.
- `PreviewCanvas` keeps React out of the 60fps loop; `SelectionOverlay` writes DOM directly during a
  gesture; `ClipView` moves clips with transforms, not React state.
- Existing tokens (`canvas / surface / panel / panel-raised / raised / hover / overlay`,
  `line / line-strong / line-accent`, `ink / muted / faint / ghost`) are the right **names**. This plan
  changes values and adds aliases, not the vocabulary.

---

## 2. Reference teardown — concrete things to steal

Measured/read December 2026. These are implementation details, not mood boards.

| Reference                    | Steal this                                                                                                                                                                          | Reject this                                                          |
| ---------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------- |
| **Linear**                   | `#08090A` canvas, `#0F1011` panel, `#191A1B` elevated; 13px body; 4/8/12/16/24/32 spacing; 6px controls, 12px containers; 1px `#2A2E33` borders; one light CTA.                     | The lavender-indigo accent and the "Linear clone" surface treatment. |
| **Raycast**                  | `#07080A` blue-black; 4-step surface ladder (#0D0D0D → #121212); +0.2px tracking on dark; weight 500 baseline; white pill CTA; 1px #242728 hairline; shortcut chips.                | Pure black and the multi-layer inset shadow on every control.        |
| **Vercel / Geist**           | Monochrome hierarchy; a variable sans with a real mono companion; tabular numerals; hairline dividers; no decorative gradients. Geist is OFL and the Latin variable file is 29.4KB. | The marketing-scale display type inside the editor.                  |
| **Screen Studio**            | Zooms as blocks on a dedicated lane; hide the inspector when not needed; one export CTA; opinionated defaults over keyframe UI.                                                     | The macOS-only chrome and the "everything is a rounded card" look.   |
| **Cap / OpenScreen**         | A 40px recorder HUD with timer, pause and stop only; HUD outside the recorded surface; recording state is a dot + word, not a glow.                                                 | Native desktop chrome inside the browser app.                        |
| **Descript**                 | Empty states with one plain sentence and one action; progressive disclosure; copy that sounds human.                                                                                | Transcript-first layout for a timeline tool.                         |
| **Figma**                    | Numeric scrub fields; disclosure sections; selection handles at 8 points + rotation; snap guides that are 1px, not glowing.                                                         | Panel chrome density and the dark-on-dark icon set.                  |
| **Framer**                   | Property-panel rhythm (label left, control right, 28px rows); dark canvas with a single bright CTA.                                                                                 | Oversized marketing motion inside a tool.                            |
| **Resend / Supabase Studio** | Status badges with text + semantic color; 1px row dividers; monospace IDs/timings; compact data tables.                                                                             | Dashboard card grids.                                                |
| **shadcn/ui**                | Semantic token pairs, a derived radius scale, a single focus ring recipe, copy-in primitives.                                                                                       | The stock neutral theme and the default 8px-everything radius.       |
| **Radix / Base UI**          | Focus trap, collision-aware popovers, roving tabindex, `aria-*` state patterns.                                                                                                     | Adopting a whole component library at once.                          |
| **Motion (Framer Motion)**   | `cubic-bezier(.22,1,.36,1)` for UI; spring `bounce: 0` = critically damped; `visualDuration` for predictable springs.                                                               | 400ms choreography and bouncy overshoot in chrome.                   |
| **Sonner**                   | Bottom-right stack, 356px cards, 3 visible max, 5s, pause on hover, action + dismiss.                                                                                               | Toasts for every successful click.                                   |
| **Vaul**                     | Drawer snap points for narrow viewports only.                                                                                                                                       | Drawers as the primary desktop navigation.                           |
| **cmdk**                     | 32px rows, 10px group labels, `⌘K` affordance.                                                                                                                                      | A command palette before the core edit loop is fast.                 |
| **tailwindcss-animate**      | Nothing; Tailwind 4 `@theme` animations cover it.                                                                                                                                   | Adding the plugin.                                                   |
| **tweakcn**                  | Theme-as-tokens discipline; one file owns the palette.                                                                                                                              | The default SaaS presets.                                            |
| **Aceternity / Magic UI**    | Static grain at low opacity and a single spotlight in empty states, if any.                                                                                                         | Gradient borders, animated beams, glow cards, marquee.               |

Sources are listed at the end.

---

## 3. Three art directions

All three are near-black and desaturated. All use the same shell and type scale; only the material and
signal change.

### Direction A — Graphite & Bone (recommended)

Warm near-black, bone paper, cold steel signal. The chrome is deliberately colorless so the video being
edited is the only saturated object on screen. Primary actions are bone, not colored; steel is reserved
for focus, playhead, selection and progress. It reads like a precision instrument, not a dashboard.

| Role         | Hex         | Use                                     |
| ------------ | ----------- | --------------------------------------- |
| Canvas       | `#080807`   | app background, stage surround          |
| Surface      | `#0C0C0B`   | panels, timeline lanes                  |
| Panel        | `#10100F`   | media bin, inspector, header            |
| Panel raised | `#151513`   | popovers, menus, cards                  |
| Raised       | `#1B1B18`   | active segment, control fill            |
| Hover        | `#22221F`   | row/control hover                       |
| Overlay      | `#262521`   | tooltip, toast                          |
| Line         | `#FFFFFF0F` | decorative separators                   |
| Line strong  | `#FFFFFF1C` | control edge at rest                    |
| Line control | `#6B6459`   | 3.26:1 control boundary (strict 1.4.11) |
| Ink          | `#F2EFE9`   | primary text (17.1:1)                   |
| Muted        | `#ADA79D`   | secondary text (8.2:1)                  |
| Faint        | `#827C72`   | metadata (4.6:1 on panel)               |
| Ghost        | `#5A544B`   | decorative icon / disabled only (2.6:1) |
| Bone         | `#E9E4D8`   | primary action                          |
| Bone ink     | `#141310`   | text on bone                            |
| Steel        | `#A9BCC9`   | signal / focus / selection (10.0:1)     |
| Danger       | `#C97A6B`   | destructive / recording (6.0:1)         |
| Warning      | `#C9A25F`   | caution / pending (8.2:1)               |
| Success      | `#8FAE96`   | saved / complete (8.1:1)                |
| Info         | `#93A9B8`   | neutral information (8.0:1)             |

### Direction B — Cold Precision

The safe Linear/Vercel answer: blue-black `#06070A`, `#0A0C10`, `#0E1116`, ink `#E7EAF0`, steel-blue
accent `#8FA6C2`, white CTA, 6px controls, 10px cards, Inter. It ships fastest and is impossible to
dislike. It is also the most generic option: every dark developer tool in 2026 looks adjacent to it, and
the blue accent will read as "info" in a product that already has semantic info.

### Direction C — Studio Oxide

A film-stock direction: `#0B0907` warm black, `#E8E0D2` bone, muted rust `#B56F4F` accent, 2% grain,
Instrument Serif only in welcome/empty states. It has the most personality and would photograph
beautifully. The cost: a warm accent competes with warning/danger, a serif adds a second voice to a tool
that needs one, and the warm cast can bias color judgment in the preview.

### Recommendation

**Direction A.** It keeps Direction B's discipline (one accent, surface ladder, hairlines) and borrows
Direction C's warmth, without the serif or the rust. It is distinctive without being themed, and it is
the only one of the three where the video is guaranteed to be the most colorful thing on screen. Build
it as a token swap, not a rewrite: the WS-10 primitives already have the right names and state coverage.

---

## 4. The system — Graphite & Bone

### 4.1 Colour rules

1. **Bone is the primary action.** Only one bone-filled element per view. Export, Import, Save.
2. **Steel is signal, never decoration.** Focus ring, playhead, selected clip, selected tab underline,
   progress fill, zoom block, active tool. It is allowed to be the only colored thing in a panel.
3. **Semantic colors only in states.** Danger for destructive/recording, warning for pending/limited,
   success for saved/complete, info for non-blocking notes. Never as a category color.
4. **Lane colour is tint, not saturation.** A clip is 90% surface, 8% hue, 2% stripe. See §4.7.
5. **One accent per component.** A selected clip does not also get a colored icon, colored duration and
   a colored glow. One ring + one stripe is enough.

### 4.2 Tokens — paste-ready Tailwind 4 block

```css
@theme {
  --font-sans: "Geist", ui-sans-serif, system-ui, sans-serif;
  --font-mono: "Geist Mono", ui-monospace, "SF Mono", monospace;

  /* surfaces */
  --color-canvas: #080807;
  --color-surface: #0c0c0b;
  --color-panel: #10100f;
  --color-panel-raised: #151513;
  --color-raised: #1b1b18;
  --color-hover: #22221f;
  --color-overlay: #262521;

  /* lines */
  --color-line: #ffffff0f;
  --color-line-strong: #ffffff1c;
  --color-line-control: #6b6459;
  --color-line-accent: #a9bcc93d;

  /* ink */
  --color-ink: #f2efe9;
  --color-muted: #ada79d;
  --color-faint: #827c72;
  --color-ghost: #5a544b;

  /* primary action */
  --color-bone: #e9e4d8;
  --color-bone-hover: #f4f0e6;
  --color-bone-active: #d8d2c4;
  --color-bone-ink: #141310;

  /* signal */
  --color-accent: #a9bcc9;
  --color-accent-bright: #c4d4de;
  --color-accent-dim: #8598a6;
  --color-accent-ink: #0b1014;
  --color-accent-soft: #a9bcc91f;

  /* states */
  --color-danger: #c97a6b;
  --color-danger-soft: #c97a6b1f;
  --color-warning: #c9a25f;
  --color-warning-soft: #c9a25f1f;
  --color-success: #8fae96;
  --color-success-soft: #8fae961f;
  --color-info: #93a9b8;
  --color-info-soft: #93a9b81f;

  /* timeline lane fills / edges */
  --color-lane-screen: #1a2327;
  --color-lane-webcam: #26221b;
  --color-lane-video: #1c231e;
  --color-lane-image: #241f23;
  --color-lane-audio: #1a2123;
  --color-edge-screen: #a9bcc93d;
  --color-edge-webcam: #c9a25f33;
  --color-edge-video: #8fae9633;
  --color-edge-image: #b29baa33;
  --color-edge-audio: #8fa6a833;

  /* geometry */
  --radius-xs: 4px;
  --radius-sm: 6px;
  --radius-md: 8px;
  --radius-lg: 10px;
  --radius-xl: 12px;

  /* motion */
  --ease-out: cubic-bezier(0.22, 1, 0.36, 1);
  --ease-in: cubic-bezier(0.4, 0, 1, 1);
  --ease-in-out: cubic-bezier(0.65, 0, 0.35, 1);
  --duration-micro: 90ms;
  --duration-fast: 140ms;
  --duration-base: 180ms;
  --duration-slow: 240ms;
  --duration-panel: 320ms;
  --spring-stiffness: 420;
  --spring-damping: 38;
  --spring-mass: 0.9;

  /* elevation — overlays only */
  --shadow-button: 0 1px 0 rgb(255 255 255 / 0.45) inset, 0 8px 20px -12px rgb(233 228 216 / 0.35);
  --shadow-popover: 0 1px 0 rgb(255 255 255 / 0.05) inset, 0 20px 50px -12px rgb(0 0 0 / 0.85);
  --shadow-dialog: 0 40px 120px -30px rgb(0 0 0 / 0.95);
  --shadow-toast: 0 24px 60px -20px rgb(0 0 0 / 0.9);

  /* animations */
  --animate-fade-in: fade-in 140ms var(--ease-out) both;
  --animate-pop-in: pop-in 140ms var(--ease-out) both;
  --animate-dialog-in: dialog-in 180ms var(--ease-out) both;
  --animate-toast-in: toast-in 220ms var(--ease-out) both;
  --animate-shimmer: shimmer 1.6s linear infinite;
}

@keyframes fade-in {
  from {
    opacity: 0;
  }
  to {
    opacity: 1;
  }
}
@keyframes pop-in {
  from {
    opacity: 0;
    transform: scale(0.98);
  }
  to {
    opacity: 1;
    transform: scale(1);
  }
}
@keyframes dialog-in {
  from {
    opacity: 0;
    transform: translateY(6px) scale(0.99);
  }
  to {
    opacity: 1;
    transform: none;
  }
}
@keyframes toast-in {
  from {
    opacity: 0;
    transform: translateY(8px);
  }
  to {
    opacity: 1;
    transform: none;
  }
}
@keyframes shimmer {
  to {
    transform: translateX(100%);
  }
}
```

`--color-line-control` is the strict accessibility boundary (3.26:1 on `#10100F`). The premium hairline
at `#FFFFFF1C` is the default visual edge; use `line-control` when a control has no label or when the
product needs a WCAG 1.4.11 pass. Decorative dividers can stay at `line`.

### 4.3 Typography

Self-host **Geist Sans** and **Geist Mono** (SIL OFL 1.1, Latin variable woff2, 29,400 + 23,128 bytes).
No network font: COOP/COEP requires self-hosting anyway. Preload both, `font-display: swap`, and ship
`public/fonts/OFL.txt`. Do not add a display face; the brand voice comes from weight, tracking and
numerals, not a second family.

| Role    | Size / line | Weight | Tracking           | Use                                          |
| ------- | ----------- | ------ | ------------------ | -------------------------------------------- |
| Display | 28 / 32     | 560    | −0.035em           | Welcome, export-done title, empty-state hero |
| Title   | 18 / 24     | 560    | −0.02em            | Dialog title, inspector clip name            |
| Heading | 15 / 20     | 560    | −0.01em            | Panel headers, section headings              |
| Body    | 13 / 20     | 400    | 0                  | Descriptions, empty-state copy               |
| UI      | 12 / 16     | 500    | 0                  | Buttons, fields, tab labels                  |
| Micro   | 10.5 / 14   | 500    | +0.02em            | Metadata, helper text                        |
| Label   | 10 / 12     | 600    | +0.08em, uppercase | Section eyebrows, table headers              |
| Mono    | 12 / 16     | 500    | +0.02em, tabular   | Timecode, numeric fields                     |

Rules:

- Base is **13px / 20px**, not 12 or 11. Never use 9px or 10px for a sentence; 10px is reserved for
  uppercase labels. Nothing below 10px.
- Weights: 400 (read), 500 (UI), 560 (emphasis), 600 (labels). No 700. Geist is variable; use
  `font-weight: 560` for the between-weight that makes dark UI feel deliberate.
- Use `font-variant-numeric: tabular-nums` on every number that can change. Timecode is always mono.
- Timecode: `HH:MM:SS:FF` at project fps for transport/inspector (`00:00:14:12`). Ruler: `M:SS` and
  `M:SS.d` only when zoomed past 1s ticks. Durations: `27.0s` under a minute, `2:14` above.
- Positive tracking on dark surfaces is allowed only for labels (+0.08em); body text stays at 0.
- Maximum line length: 64 characters for prose, 42 for empty-state copy.
- `text-rendering: optimizeLegibility` stays; no `font-smoothing` hacks beyond `antialiased`.

### 4.4 Spacing, radius, borders, shadows, blur, texture, icons

**Spacing** — 4px base, use 2 / 4 / 6 / 8 / 12 / 16 / 20 / 24 / 32 / 40. No 5, 7, 9, 14, 18.

| Layout           | Value                          |
| ---------------- | ------------------------------ |
| Header           | 48px (keep; do not add height) |
| Status bar       | 24px                           |
| Panel header     | 44px                           |
| Media bin        | 248 default, 224–320           |
| Inspector        | 288 default, 264–360           |
| Timeline         | 304 default, 240–480           |
| Timeline toolbar | 36px (current 40)              |
| Ruler            | 28px (current 32)              |
| Effects lane     | 28px (current 34)              |
| Track label      | 176px (current 196)            |
| Video track      | 48px (current 78)              |
| Audio track      | 38px (current 58)              |
| Section strip    | 20px                           |
| Bottom strip     | 18px                           |
| Captions lane    | 30px, only when captions exist |

**Radius** — 4 badge, 6 button/input/clip, 8 menu/card, 10 panel, 12 dialog, 999 pill.
Never use `rounded-lg` for every element; 4/6/8/12 is the visible rhythm.

**Borders** — 1px only. A control edge is `line-strong`; a selected edge is `accent` + a 1px `canvas`
offset. Never 2px except the 2px focus ring. No border + shadow + gradient on the same element.

**Shadows** — only floating layers: popover, dialog, toast, HUD. Panels, cards, tracks and clips use
surface steps + 1px hairlines. Tokens above. No colored glow shadows, ever. Delete all
`shadow-[0_0_...rgba(16,185,129,...)]` from clips and playheads.

**Blur / glass** — backdrop blur is allowed only on: dialog backdrop (8px), popover (16px), toast
(16px), recorder HUD (20px). Maximum 20px. Never on header, timeline ruler, media bin, inspector or
cards; those get an opaque surface. Always provide an opaque fallback via `@supports`.

**Noise / texture** — one static 140×140 SVG grain layer at **1.6% opacity**, only on the preview stage
and welcome empty state; never over text, panels or the timeline. No animated grain, no noise on every
card. Gradients are allowed inside user content (backgrounds/thumbnails), not in chrome.

**Iconography** — lucide-react. 16px default, 14px in dense rows, 12px in chips; stroke **1.75**,
`currentColor`, square caps inherited from lucide. Filled icons only for the record dot and stop square.
Icon buttons 28×28 (min 28), tooltip after 420ms. No emoji, no colored icon sets, no two-tone icons.

### 4.5 Motion

| Token   | Value | Use                                         |
| ------- | ----- | ------------------------------------------- |
| Instant | 0ms   | playhead, canvas, timecode, waveforms       |
| Micro   | 90ms  | press feedback, tooltip fade, check         |
| Fast    | 140ms | hover background, popover in, tab indicator |
| Base    | 180ms | dialog in, section reveal, panel toggle     |
| Slow    | 240ms | toast in, drawer in, HUD snap               |
| Panel   | 320ms | resizable panel settle (spring, not CSS)    |

Easing: `cubic-bezier(0.22, 1, 0.36, 1)` for entrances and hovers; `cubic-bezier(0.4, 0, 1, 1)` for
exits; `cubic-bezier(0.65, 0, 0.35, 1)` for symmetric moves. Spring for direct manipulation only:
`{ stiffness: 420, damping: 38, mass: 0.9 }` (settles ~240ms, no overshoot). Soft panels:
`{ stiffness: 260, damping: 30, mass: 1 }`.

| Animates                          | Never animates                             |
| --------------------------------- | ------------------------------------------ |
| Overlay opacity + 4–8px translate | Canvas pixels, preview frame               |
| Popover/dialog scale `.98 → 1`    | Playhead position, ruler, timecode         |
| Button background/border 120ms    | Clip width/left during drag (direct style) |
| Skeleton sweep via transform      | Waveform, filmstrip, video frame           |
| Toast translate 8px               | Progress via `width` (use `scaleX`)        |
| Panel width via spring (CSS/JS)   | `top`, `left`, `height` on 60fps surfaces  |

`prefers-reduced-motion: reduce`: all durations 1ms, no skeleton animation, no pulsing record dot, no
spring settle; state changes still visible. `prefers-contrast: more`: borders at `line-strong` → 24%,
muted → ink for secondary text.

### 4.6 Component specs

All heights include the 1px border. All states: rest, hover, active/pressed, focus-visible, disabled,
loading, selected (where relevant), invalid (where relevant).

#### Button

| Size | Height | Padding | Font       | Radius |
| ---- | ------ | ------- | ---------- | ------ |
| xs   | 24     | 6       | 10.5 / 500 | 4      |
| sm   | 28     | 8       | 11 / 500   | 6      |
| md   | 32     | 10      | 12 / 500   | 6      |
| lg   | 36     | 14      | 12 / 500   | 8      |

- **Primary**: `bone` fill, `bone-ink` text, `0 1px 0 rgba(255,255,255,.45) inset`, `shadow-button`.
  Hover `bone-hover`; active `bone-active`; disabled 40%; loading keeps width with a 14px spinner.
- **Secondary**: `panel-raised` fill, `line-strong` 1px, `ink` text, hover `raised`.
- **Ghost**: transparent, `muted` text, hover `rgba(255,255,255,.05)` + `ink`, active 8%.
- **Danger**: `danger-soft` fill, `danger` 28% border, `#E0A396` text, hover 16%.
- **Icon**: 28×28 (32 for primary transport), 16px icon, radius 6, ghost by default; tooltip 420ms.
- Focus: 2px `accent` outline, 2px offset; on bone use `box-shadow: 0 0 0 2px canvas, 0 0 0 4px accent`.
- Press: 90ms `scale(.985)`; no bounce. Icon-only buttons must have `aria-label`.

#### Input / NumberScrub

- Height 30, radius 6, fill `#0A0A09`, 1px `line-control` (or `line-strong` + visible label), inset
  `0 1px 0 #000`. Text 12px, placeholder `faint`, 8px padding.
- Focus: border `accent` 45%, 3px `accent-soft` ring; no glow. Invalid: `danger` border + 11px message.
- NumberScrub: mono 12, tabular; hover shows `ew-resize`; drag 1px = 1 unit, Shift = 10 units,
  Alt = 0.1; double-click selects all; arrow keys ±1, Shift ±10. Unit suffix is `faint`.
- Labels always visible above or to the left; no placeholder-only fields.

#### Select

- Trigger 30px, same chrome as input, chevron 12px `faint`.
- Menu: `panel-raised`, radius 8, 1px `line-strong`, `shadow-popover`, 4px padding; item 28px, 12px,
  radius 4; hover `raised`; selected has a 12px check, not a colored row. Keyboard: arrows, Home/End,
  type-ahead, Escape. Max height 280 + scroll.

#### Tabs / segmented

- Segmented: 28px container, 2px padding, `#090908` fill, `line` border, radius 6; item 24px, 11px/500,
  active `raised` + `ink` + inset highlight; inactive `muted`; roving tabindex.
- Underline: 26px, 1px bottom border; active 1px `accent` (not 2px), text `ink`; inactive `muted`.
- One segmented control per toolbar region. Do not mix segmented and underline in the same row.

#### Tooltip

- Delay 420ms, hide 90ms; offset 8px; no arrow.
- `overlay` fill, `line-strong` border, radius 5, 4px 8px padding, 11px/500, `shadow-popover`.
- Never on drag handles, clip bodies or disabled buttons with an explanation (use helper text).

#### Popover

- `panel-raised`, radius 8, 1px `line-strong`, padding 12, `shadow-popover`, 6px gap, 140ms
  `opacity + scale(.98)`, transform-origin at trigger.
- Focus first item; Escape closes and returns focus; outside click closes; collision flip.

#### Dialog

- Scrim `#050504` at 72% + 8px blur; panel `panel-raised`, radius 12, 1px `line-strong`,
  `shadow-dialog`; widths 420 / 560 / 720; max height 86dvh.
- Header 52px, body 20px, footer 56px; title 16/560, description 12/20 `muted`.
- Enter 180ms translateY(6px) + scale(.99); exit 140ms. Focus trap; Escape/backdrop close unless busy;
  `aria-busy` and a non-dismissible state while exporting.

#### Toast

- Bottom-right, 356px, stack 8px, max 3, 5s default, pause on hover, swipe to dismiss.
- `panel-raised`, 1px `line-strong`, radius 8, padding 12; 14px semantic icon; title 12/500, body
  11.5/16 `muted`, close 24px. Enter 220ms translateY(8), exit 160ms.
- Use for export complete/failed, save error, model download. Never for hover hints or every edit.

#### Skeleton

- Base `#171715`; sweep is a `::after` gradient (transparent → white 5.5% → transparent) moving
  `translateX(-100% → 100%)`, 1.6s linear. No `background-position` animation. Radius matches the
  final element. `aria-hidden` on the skeleton; `aria-busy` on the container.
- Only for known layout: media cards, inspector rows, export summary. Never the whole shell. Under
  reduced motion the sweep is static (base tone only). Do not show a skeleton over a canvas/export
  preview that will never load.

#### Empty state

- 36px icon tile (1px `line-strong`, `panel-raised`), title 13/560, copy 11.5/20 `muted`, 42ch max,
  one primary action + optional text link. Padding 24–32. No illustration, no radial glow, no dotted
  border unless the whole area is a drop target.
- Specific copy beats "Nothing here": "No media yet" / "Drop a recording or import a file. It stays on
  this device." One action: Import.

#### Badge

- Height 18, padding 0 5, radius 4, 10/600, +0.08em uppercase; neutral `white/5`; success
  `success-soft` + `success`; warning; danger; info. Icon 10px. Always text + color, never color alone.

#### Media card

- 16:9 thumbnail, radius 6, 1px `line` at rest, hover `line-strong` + `translateY(-1px)` 120ms.
- Duration badge bottom-right: mono 10, `#000` 65%, 3px radius; kind badge top-left.
- Selected: 1px `accent` + 2px `accent-soft` ring, no glow.
- Name 11.5/500; metadata 10.5 `faint`; actions reveal on hover/focus; drag handle 6 dots.
- Skeleton = same box, no layout shift. Empty = one drop target + Import.

#### Timeline clip

- Normal density: 48px video / 38px audio; radius 6; 1px `edge-*` border; 2px left stripe in the full
  kind hue; fill `lane-*`.
- Header: 11/500 `ink`, icon 12 `muted`, duration 9 mono `muted` right. Audio waveform at 55% opacity,
  2px bars. Filmstrip 12% opacity behind a 55% black top scrim for label legibility.
- Selected: 1px `accent` + 1px `canvas` offset, no outer glow. Trim handles: 8px hit area, 2px visible
  grip on hover/selection. Fade handles: 8px diamonds at bottom corners; no permanent white dots.
- Drag: direct `translate3d`, `z-index: 25`, 1px steel snap guide at 80%, no shadow inflation. Width
  changes only during trim (direct style), never CSS transition.
- Keyboard: clip is `tabIndex=0`, `role=button`, `aria-label="Screen recording, 27 seconds, track
  Screen"`; arrows move 1 frame (Shift 10 frames), Alt+arrows trim, Delete removes, B splits.

#### Track header

- Width 176 (not 196), height 48/38, `surface` fill, 1px right border, 8px horizontal padding.
- Row 1: kind icon 14 `muted`, name 11/500, move up/down/remove 20px on hover.
- Row 2: mute / solo / lock 12px icons in 24px hit areas; volume 56×2px only for audio tracks (video
  volume lives on the clip). States: mute = `danger`, solo = `warning`, lock = `ink`; no color-only.
- Dimmed when muted/hidden/solo-excluded: 45% content opacity plus a 1px dashed left edge? Use a 2px
  left bar in `ghost`, not opacity alone.

#### Inspector section

- Width 288; panel header 44; section header 10/600 +0.08em `faint` with a 14px chevron; body padding
  14 16; rows 28px; label 11 `muted`; value 11 mono `ink`; inputs 30.
- Disclosure uses opacity/translate, not height animation; remembers open state per tab.
- Reset dot 4px `accent` appears only when the value differs; clicking resets. One section open by
  default (Transform). Sticky footer 32px with the on-device note.

#### Export dialog

- 560px; header "Export video"; body: summary card (16:9 96×54 thumb, filename, `H.264 + AAC`),
  Resolution 3-up, Frame rate 2-up, Quality segmented, filename input; summary stats in a 3-column
  inset; footer Cancel + **Export MP4** (bone).
- Progress: 4px bar with `transform: scaleX`, percentage 13 mono, ETA 10.5 `faint`; cancel stays
  danger ghost, not a filled red. Done: success check + file size + Save MP4; error: danger panel with
  one sentence and Try again. Never close the dialog while exporting without a confirm.

#### Recorder HUD

- 300×44 floating bar (288×40 collapsed, 64×64 dot for full-screen takes), `panel` at 92% + 20px blur, 1px `line-strong`, radius 8,
  `shadow-dialog`.
- Contents: 6px `danger` dot, `REC 00:14` 12 mono, divider, pause 28, stop 28 (danger icon + word on
  hover), 6-dot drag handle. Auto-hide to 2s idle in full-screen capture; never pulse under reduced
  motion. Settings popover 284px with camera/mic selects and system-audio toggle; no native selects.
- The HUD never shows mint, never uses a gradient, and never includes the app logo.

#### Slider / toggle

- Slider: 2px track `white/9`, 2px filled `accent`, 10px bone thumb with 1px `bone-ink` ring; hover
  thumb 12px; focus ring 2px. Value shown to the right in mono 10.5.
- Toggle: 28×16, radius 999, off `raised`, on `accent`; thumb 12 bone; focus ring; label always present.

### 4.7 Timeline palette

The lane palette is desaturated by construction: 90% of the clip is a dark neutral, 8% is a hue tint,
2% is a stripe. The video content itself supplies the color.

| Kind   | Fill      | Edge        | Stripe    | Text      |
| ------ | --------- | ----------- | --------- | --------- |
| Screen | `#1A2327` | `#A9BCC93D` | `#A9BCC9` | `#D3DDE2` |
| Webcam | `#26221B` | `#C9A25F33` | `#C9A25F` | `#E2D6C1` |
| Video  | `#1C231E` | `#8FAE9633` | `#8FAE96` | `#D6E0D8` |
| Image  | `#241F23` | `#B29BAA33` | `#B29BAA` | `#E0D5DC` |
| Audio  | `#1A2123` | `#8FA6A833` | `#8FA6A8` | `#D3DCDD` |

Selection is `accent` only. Snap guides are 1px `accent` at 80%, no shadow. Crossfade marks are a 1px
`white/15` gradient with a 16px ghost button, not a colored pill.

### 4.8 Accessibility constraints

- **Text contrast**: body ≥ 7:1, small metadata ≥ 4.5:1, labels ≥ 4.5:1. `faint` is the floor at 4.6:1.
  `ghost` is only for decorative icons and disabled text, never for information.
- **Non-text**: focus ring 2px `accent` on all surfaces (10:1 against canvas), 2px offset. Selected
  states use a 2px ring, not color alone. Control boundaries: use `line-control` (3.26:1) where the
  border is the only affordance; `line-strong` is acceptable only with a visible label and a 3:1 focus
  ring. If strict WCAG 1.4.11 is a release gate, make `line-control` the input default.
- **Hit targets**: 28px minimum for mouse, 32px preferred for primary actions; timeline trim 8px;
  track controls 24px. Never 20px for a destructive action without a confirm.
- **Keyboard**: every control reachable; roving tabindex in tabs/segmented; arrow keys in selects,
  sliders and timeline clips; Space play/pause; B split; Delete remove; Escape deselect; `?` cheatsheet;
  `⌘E` export. Focus must never be trapped behind a popover/dialog; restore focus on close.
- **Screen readers**: `aria-live="polite"` for save status and toasts; `role="alert"` for errors;
  `aria-busy` on import/export/skeleton; `aria-valuetext` on sliders ("Corner radius 24 pixels");
  clip labels include name, duration, track; icon buttons always `aria-label`.
- **Color independence**: mute/solo/lock use icon + state text or shape; clip kind has an icon; export
  progress has a percentage; recording has the word REC.
- **Motion**: `prefers-reduced-motion` disables non-essential movement; no parallax, no pulse, no
  spring; keep opacity changes. Never autoplay audio.
- **Zoom**: 200% text zoom must not clip the inspector or export dialog; panels become scrollable and
  the timeline label column can collapse to 56px icons at < 1100px.

### 4.9 Performance constraints

- **60fps**: budget 16.6ms; no React render for playhead/canvas. Keep the current direct DOM writes.
  Playhead `transform: translate3d(...)`, one element, permanent `will-change`, no transition.
- **Composited only**: animate `transform` and `opacity`; never `width/height/top/left/box-shadow/
  background-position/filter` in a loop. Export progress uses `scaleX`, skeleton uses `translateX`.
- **No blur on large surfaces**: header, ruler, timeline and cards are opaque. Max 20px on fixed
  overlays only. 20 current `backdrop-blur` uses should become 4–6.
- **No glow shadows on clips**: each clip is a layer; a colored `box-shadow` costs paint and makes
  selection ambiguous. Use a 1px ring + 2px stripe.
- **Containment**: `contain: layout paint` on `[data-track-row]`, clip, inspector section, media card.
  `content-visibility: auto` on offscreen inspector sections; timeline already virtualizes rows/clips.
- **Fonts**: preload two woff2 (29.4KB + 23.1KB), `font-display: swap`, subset Latin. No icon font.
- **Texture**: one static grain layer, 1.6% opacity, no animation; not per card.
- **Bundle**: no new runtime dependency required; fonts are 52.5KB total. Keep the initial JS < 150KB
  gzip; the UI pass must not add a component library to the main chunk.

---

## 5. Refactor plan, mapped to this repo

All work happens after this docs PR. WS-10, WS-3, WS-5 and WS-6 are merged at `1a6b11e`; there are no
open PRs at the time of writing. If a shell PR reopens, phase 1 and 2 wait for it and land as one
follow-up; do not edit `src/app` or `src/ui` concurrently.

### Phase 0 — this PR (docs only)

- `docs/UI_PLAN.md`
- `docs/ui/index.html` (self-contained board)
- `docs/ui/current-shell-1440x900.png`, `current-shell-1280x800.png`,
  `current-export-1440x900.png`, `design-board-1440x900.png`
- No `src/**` changes. No dependency changes.

### Phase 1 — tokens, fonts, base CSS (one small PR)

| File                                      | Change                                                                                                                                                                                                                           |
| ----------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/app/styles.css`                      | Replace `@theme` values with §4.2; add font faces; base focus/selection/scrollbar; transform-based shimmer; reduced-motion/more-contrast blocks; `@supports` fallback for blur. Keep old token names as aliases for one release. |
| `index.html`                              | Preload both woff2; set `theme-color` to `#080807`.                                                                                                                                                                              |
| `public/fonts/geist-var-latin.woff2`      | New, 29,400 bytes.                                                                                                                                                                                                               |
| `public/fonts/geist-mono-var-latin.woff2` | New, 23,128 bytes.                                                                                                                                                                                                               |
| `public/fonts/OFL.txt`                    | New, Geist OFL 1.1.                                                                                                                                                                                                              |
| `src/ui/Button.tsx`                       | Primary variant becomes bone; add `lg`; focus recipe; no colored shadow.                                                                                                                                                         |
| `src/ui/index.ts`                         | No API change; only export additions.                                                                                                                                                                                            |

Verify: `pnpm typecheck && pnpm lint && pnpm test && pnpm build`; screenshot diff of 1440/1280.

### Phase 2 — primitives (one PR, keep API stable)

| File                            | Change                                                        |
| ------------------------------- | ------------------------------------------------------------- |
| `src/ui/Button.tsx`             | Sizes xs/sm/md/lg, states, loading width lock, focus-on-bone. |
| `src/ui/IconButton.tsx`         | 28/32 targets, 1.75 stroke, tooltip defaults, danger state.   |
| `src/ui/Field.tsx`              | Label/hint/error; move `Kbd` to its own file; 12px labels.    |
| `src/ui/Input.tsx` (new)        | Text/number input with 30px height, control border, suffix.   |
| `src/ui/Select.tsx`             | 30px trigger, 8px menu, 28px items, keyboard, check.          |
| `src/ui/NumberScrub.tsx`        | Mono 12, drag/Shift/Alt, suffix, focus ring.                  |
| `src/ui/Slider.tsx`             | 2px track, 10px bone thumb, aria-valuetext.                   |
| `src/ui/Toggle.tsx`             | 28×16 switch, token states.                                   |
| `src/ui/Tabs.tsx`               | 28px segmented and 26px underline; 1px accent underline.      |
| `src/ui/Tooltip.tsx`            | 420ms/90ms, 8px, overlay panel, no arrow.                     |
| `src/ui/Popover.tsx`            | 8px radius, 12px padding, 140ms pop, collision/focus.         |
| `src/ui/Dialog.tsx`             | 12px radius, 52/20/56, scrim, 180ms, busy state.              |
| `src/ui/Toast.tsx` + `toast.ts` | 356px, 3 max, semantic tones, 220/160ms.                      |
| `src/ui/ColorPicker.tsx`        | Swatches at 4/6px; selected ring; no neon focus.              |
| `src/ui/ResizablePanel.tsx`     | 1px handle, 3px hit area, 140ms hover; keyboard resize.       |
| `src/ui/Skeleton.tsx` (new)     | Transform shimmer, radius prop, reduced-motion.               |
| `src/ui/EmptyState.tsx` (new)   | Icon/title/copy/action slots.                                 |
| `src/ui/Badge.tsx` (new)        | Neutral/success/warning/danger/info.                          |
| `src/ui/Kbd.tsx` (new)          | 5px radius, 10px mono, line-strong.                           |
| `src/ui/motion.ts` (new)        | Duration/easing/spring constants shared by TS.                |

Add unit tests only for pure helpers (`number`, `color`, `split` already exist; add `motion` if it has
logic). No visual test framework yet.

### Phase 3 — shell (one PR after phase 2)

| File                                | Change                                                                                                                                                  |
| ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/app/Header.tsx`                | 48px; project breadcrumb; **Saving / Saved / Error** indicator; undo/redo; Record; bone Export; remove duplicate "On-device" chip (move to status bar). |
| `src/app/EditorShell.tsx`           | Media 248, inspector 288, timeline 304; inspector threshold 1360 (drawer at 1280); opaque header; no nested cards.                                      |
| `src/app/MediaBin.tsx`              | Media card spec; skeleton on import; one-action empty; filter tabs at 28; counts; selected footer.                                                      |
| `src/app/media/MediaLibrary.tsx`    | Keep logic; expose `status` for skeleton/empty; no visual changes.                                                                                      |
| `src/app/media/VoiceoverDialog.tsx` | 560 dialog; level meter steel; record bone/danger; state copy.                                                                                          |
| `src/app/PreviewPane.tsx`           | 36px strip; Preview label + resolution + clip count; transport; Fit; no glass pill; stage grain.                                                        |
| `src/app/WelcomeState.tsx`          | Replace glow card with an editorial empty state: display 28, one bone Import, 3 rows without gradient; no radial mint.                                  |
| `src/app/StatusBar.tsx`             | 24px; 10.5px; local-first, track counts, timecode; shortcuts; `faint` minimum.                                                                          |
| `src/app/export/ExportDialog.tsx`   | Token swap; progress `scaleX`; summary; states; footer bone; no gradient bar.                                                                           |
| `src/app/CheatsheetDialog.tsx`      | 720 dialog, 2 columns, Kbd spec, 32px rows.                                                                                                             |
| `src/app/useMediaQuery.ts`          | Add `useViewportHeight`/`useCompactTimeline`; breakpoints 1024/1360.                                                                                    |

### Phase 4 — editor surfaces (two PRs: timeline, then inspector/preview/recorder)

**4a. Timeline** (coordinate with WS-5 logic; no changes to `pendingOps.ts` behavior)

| File                                     | Change                                                                                                                                                                                         |
| ---------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/editor/timeline/timelineMath.ts`    | `TRACK_HEIGHT` 48/38; `LABEL_WIDTH` 176; effects 28; top 20; divider 18; bottom 18; captions 30. Add `timelineDensity(viewportHeight)` returning normal/compact (compact 42/34, strips 18/16). |
| `src/editor/timeline/Timeline.tsx`       | Default 304; hide effects/captions lanes when empty (show a 24px add strip); use density; opaque ruler; no backdrop blur.                                                                      |
| `src/editor/timeline/TimelineChrome.tsx` | Toolbar 36; clock 12 mono; tools icon-only 28; play 28 bone; ruler 28; labels 10 mono; playhead 1px steel, 1px flag, no glow.                                                                  |
| `src/editor/timeline/TrackRow.tsx`       | 176 header; 24px controls; remove volume slider from video rows; kind icon muted; lane tints; row dim via left bar, not opacity only.                                                          |
| `src/editor/timeline/ClipView.tsx`       | Replace `CLIP_STYLES` with lane tokens; remove `glow`; selected ring; 2px stripe; 11px label; fade/trim handles; `tabIndex`/`role`/keyboard.                                                   |
| `src/editor/timeline/ZoomLane.tsx`       | 28px lane; steel blocks; 1px edge; empty 24px "Double-click to add a zoom".                                                                                                                    |
| `src/editor/timeline/CaptionLane.tsx`    | 30px; 10.5px text; steel selection; no warning color.                                                                                                                                          |
| `src/editor/timeline/SegmentBlock.tsx`   | Shared block primitive; radius 4; no gradients.                                                                                                                                                |
| `src/editor/timeline/ClipMedia.tsx`      | Waveform `#8FA6A8` at 55%; filmstrip opacity; no saturation boost.                                                                                                                             |
| `src/editor/timeline/timecode.ts`        | `HH:MM:SS:FF` with fps; keep `formatRulerTime`; update tests and all callers.                                                                                                                  |

**4b. Inspector, preview, recorder**

| File                                           | Change                                                                                                                                                   |
| ---------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/editor/inspector/Inspector.tsx`           | 288 width; 44 header; tabs; identity row; section spacing; footer note at `faint`.                                                                       |
| `src/editor/inspector/InspectorSection.tsx`    | 10/600 label + chevron; 28px rows; reset dot; disclosure without height animation.                                                                       |
| `src/editor/inspector/sections/*.tsx`          | Replace mint sliders/toggles with tokens; use `NumberScrub`; 14px padding; no native selects; label + unit.                                              |
| `src/editor/preview/SelectionOverlay.tsx`      | 1px steel outline, 8px white handles with dark ring, 1px guides (no pink), label chip steel, focus reticle steel; focus ring on handles; keyboard nudge. |
| `src/editor/preview/PreviewCanvas.tsx`         | Stage `#060606` + 1.6% grain; error/empty state; meta pill 10.5 mono; no glass.                                                                          |
| `src/recorder/RecordButton.tsx`                | Split HUD from settings; danger dot + REC; timer 12 mono; 28px controls; remove mint.                                                                    |
| `src/recorder/pipPanel.ts` / `controlPanel.ts` | HUD tokens; 280×40; auto-hide; reduced motion.                                                                                                           |

### Phase 5 — QA and cleanup

- Visual snapshots: 1440×900, 1280×800, 1024×768; states empty/selected/export setup/progress/done,
  recording HUD, timeline scrolled, reduced motion.
- `scripts/contrast.mjs`: parse tokens and assert body ≥ 7:1, small ≥ 4.5:1, focus ≥ 3:1. Add to CI as
  a non-blocking report first, then a gate.
- Perf trace: 2 video + 2 audio + captions + zoom lane, 60fps preview; check no layout/paint on
  playhead; bundle budget.
- Sweep: `rg -n "(emerald|sky|indigo|fuchsia|violet|pink|zinc|slate|gray)-[0-9]" src` → 0; `rg -n
  "backdrop-blur" src/app src/editor` → only overlays; `rg -n "transition-\\[width\\]|background-position"
  src` → 0 on hot paths.
- Delete unused `ghost-btn`, `glow` tokens, `accent-spring` if unused.

### Coordination and rollback

- Phase 1 and 2 are a single visual system; land them together before touching shell surfaces.
- Phase 3 touches `src/app/**` only; phase 4a `src/editor/timeline/**`; phase 4b inspector/preview/
  recorder. No file overlaps between phases.
- If the shell workstream reopens, keep the token PR additive and let it merge first; no fork of
  `EditorShell`.
- Every phase is behind no feature flag because it is CSS + component states; rollback is a revert of
  one PR. No schema changes.

---

## 6. Dependencies: add, defer, build in-house

| Candidate                   | Size / licence                                 | Verdict                                                                                                                                                                                                                                  |
| --------------------------- | ---------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Geist Sans + Geist Mono** | 29,400 + 23,128 bytes woff2 Latin; SIL OFL 1.1 | **Add now** as self-hosted font assets, not an npm dependency. This is the entire type identity and costs 52.5KB. Include `OFL.txt`.                                                                                                     |
| **Motion 14.14**            | 64.3KB gzip full package (Bundlephobia); MIT   | **Defer / optional.** CSS covers 90% of the plan. Add only for shared-layout media cards and spring panel resizing, via `LazyMotion` + `domAnimation` (expect ~18–25KB gzip). Do not use it for dialogs, toasts, hovers or the playhead. |
| **@base-ui/react 1.9**      | 166.4KB gzip full package; MIT                 | **Defer.** Use only if the a11y audit of Popover/Select/Tooltip fails; import individual primitives (~8–15KB gzip each) rather than the package. Do not adopt it wholesale.                                                              |

Build in-house: Button, IconButton, Input, Select chrome, Slider, Toggle, Tabs, Tooltip, Popover,
Dialog, Toast, Skeleton, EmptyState, Badge, Kbd, media cards, timeline blocks/headers, export dialog,
recorder HUD. The WS-10 primitives already cover most behavior; this is a state/visual pass, not a
replacement.

Reject: shadcn/ui as a runtime dependency (copy-in only), Radix Themes, `sonner` (9.4KB; existing toast
is enough), `cmdk` (16.7KB; no command palette in v1), `vaul` (drawers only on narrow screens; existing
panel code is enough), `tailwindcss-animate` (Tailwind 4 native), Aceternity/Magic UI.

---

## 7. Acceptance criteria

The design pass is done when:

1. `pnpm typecheck`, `pnpm lint`, `pnpm test`, `pnpm build` are green.
2. No raw Tailwind hue utilities or hex values in components; only semantic tokens.
3. All text passes 4.5:1 (body 7:1); `text-faint` is the floor; `text-ghost` is not used for information.
4. Focus-visible is 2px steel on every interactive element; timeline clips and preview handles are
   keyboard-operable.
5. At 1440×900 and 1280×800, the default 4-track project is visible without scrolling the timeline
   (captions/effects hidden when empty). Track headers are 176px; tracks are 48/38 normal and 42/34
   below 860px viewport height.
6. No animation on canvas, playhead, timecode, ruler, waveform or progress width. Skeleton uses
   transform; progress uses scaleX.
7. Header/ruler/timeline are opaque; backdrop blur only on dialog/popover/toast/HUD.
8. Reduced-motion screenshot has no shimmer, pulse or spring; contrast-more keeps hierarchy.
9. The 1440×900 screenshot matches `docs/ui/design-board-1440x900.png` in color, type and density.
10. No emoji, no purple-gradient SaaS look, no colored glow shadows, no gradient chrome.

### Screenshot checklist for the PR

- 1440×900 default (2 video + 2 audio + effects, inspector open, media empty)
- 1280×800 default (compact density; 4 tracks visible)
- 1440×900 selected clip (steel ring, handles, trim)
- Export setup, progress, done, error
- Media bin empty + media card skeleton
- Recorder HUD (idle, recording, paused) and settings popover
- `prefers-reduced-motion: reduce`
- 200% text zoom

---

## 8. Sources

- Linear tokens and discipline: <https://www.shadcn.io/design/linear>,
  <https://opendesigner.io/design-systems/linear-app>, <https://www.buildmvpfast.com/blog/linear-aesthetic-tokens-density-keyboard-first-ux-2026>
- Raycast: <https://www.shadcn.io/design/raycast>, <https://oh-my-design.kr/design-systems/raycast>
- Geist font and licence: <https://github.com/vercel/geist-font> (SIL OFL 1.1)
- Vercel/Geist design language: <https://vercel.com/geist>
- Screen Studio: <https://screen.studio/guide/auto-zoom>, <https://screen.studio/guide/adding-editing-zooms>
- OpenScreen: <https://github.com/getopenscreen/openscreen>
- Cap: <https://github.com/CapSoftware/Cap>
- Recordly: <https://github.com/webadderallorg/recordly>
- Descript: <https://www.descript.com>
- shadcn/ui theming: <https://ui.shadcn.com/docs/theming>
- Radix primitives: <https://www.radix-ui.com/primitives>
- Base UI: <https://base-ui.com>
- Motion transitions: <https://motion.dev/docs/react-transitions>
- Sonner: <https://sonner.emilkowal.ski>
- Vaul: <https://vaul.emilkowal.ski>
- cmdk: <https://cmdk.paco.me>
- tailwindcss-animate: <https://github.com/jamiebuilds/tailwindcss-animate>
- tweakcn: <https://tweakcn.com>
- WCAG 2.2 contrast: <https://www.w3.org/WAI/WCAG22/Understanding/contrast-minimum.html>
- Bundle sizes measured with Bundlephobia, December 2026:
  `motion@14.14.0` 64.3KB gzip, `@base-ui/react@1.9.0` 166.4KB gzip, `sonner@2.0.8` 9.4KB gzip,
  `cmdk@1.1.1` 16.7KB gzip (full-package figures; tree-shaken imports are smaller).
- Existing project research: [`docs/research/references.md`](../research/references.md) for auto-zoom,
  cursor and export behavior.
