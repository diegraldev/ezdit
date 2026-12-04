# Landing page direction

The marketing page at `/` is a static, dependency-free build. The editor still owns
`/editor/`; this document records the references, the decisions and the rules that keep the
page from drifting back to a generic SaaS layout.

## References studied

| Reference                                                                                                                                                                                                    | What was useful                                                                                                                                         |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [Screen Studio](https://screen.studio/)                                                                                                                                                                      | A 72/76 px H1, one 21 px subhead and a product frame at 675 px. The page earns the screenshot instead of decorating it.                                 |
| [Linear](https://linear.app/)                                                                                                                                                                                | 64/64 px H1 with -1.4 px tracking, a 15 px subhead and 73 px navigation. The product UI starts on the first screen, not after three marketing sections. |
| [Resend](https://resend.com/)                                                                                                                                                                                | A 96/96 serif display in a 480 px column at x=168, with the product render on the right. Asymmetry, not a centered hero.                                |
| [Vercel](https://vercel.com/)                                                                                                                                                                                | 64 px / 400 weight display with -3.84 px tracking, a 24 px page margin and a 64 px nav. Oversized type does the work.                                   |
| [Raycast](https://www.raycast.com/)                                                                                                                                                                          | Floating navigation, one product promise, a custom monochrome backdrop, and the download as the only primary action.                                    |
| [Cap](https://cap.so/)                                                                                                                                                                                       | The editor screenshot in browser chrome is the hero. Also a reminder of what not to copy: the light sky, the colored CTA and the pill cluster.          |
| [Awwwards: black websites](https://www.awwwards.com/websites/black) and [No Color Allowed](https://www.awwwards.com/no-color-allowed-30-great-black-and-white-websites.html)                                 | Monochrome pages rely on type scale, rules, crops and one memorable gesture. Without color there is nowhere to hide a weak grid.                        |
| [Krirox/anti-ai-slop-skills](https://github.com/Krirox/anti-ai-slop-skills)                                                                                                                                  | The checklist: no gradient, no centered hero, no three-card feature row, no emoji, no vague benefit copy.                                               |
| [2389-research/landing-page-design](https://github.com/2389-research/landing-page-design)                                                                                                                    | Spend half the effort on the hero and invent a specific aesthetic before writing code.                                                                  |
| [dkadts/landing-kit-building](https://github.com/dkadts/landing-kit-building)                                                                                                                                | Freeze tokens first: one radius, two weights, one easing curve, a maximum of five section types.                                                        |
| [Superdesign: fix a generic AI landing page](https://superdesign.dev/blog/fix-generic-ai-landing-page), [Sailop: AI slop dimensions](https://sailop.com/blog/what-is-ai-slop-7-dimensions-of-generic-design) | The six tells and the structural defaults to avoid; copy specific to one product, not a category.                                                       |

Measurements were taken from the live pages at a 1440 × 900 viewport, not recalled from memory.

## Direction: the editing room

The page reads like a technical film sheet: warm near-black paper, bone type, hairline rules,
mono labels, numbered figures and a real editor frame. Product evidence replaces decorative
icons. The only ambient movement is a tiny timeline playhead and a settle-in on section blocks.

Two references collide: **Screen Studio's product-first demo page** and **a printed edit log**
(figure numbers, session metadata, precise labels). The result should feel like it was art
directed for a video tool, not like a template that could sell a CRM.

### Tokens

| Token            | Value                           |
| ---------------- | ------------------------------- |
| Background       | `#080807`                       |
| Raised surface   | `#0b0b0a`                       |
| Primary text     | `#f1efe8`                       |
| Secondary text   | `#c9c6bd`                       |
| Muted text       | `#96938b`                       |
| Faint text       | `#7c7972`                       |
| Rule             | `rgba(241, 239, 232, 0.16)`     |
| Rule, soft       | `rgba(241, 239, 232, 0.085)`    |
| Display / body   | Geist variable (400, 500)       |
| Labels / figures | Geist Mono (400)                |
| Radius           | 0                               |
| Easing           | `cubic-bezier(0.16, 1, 0.3, 1)` |

No hue anywhere in the page CSS. The screenshot is the only place the editor's own muted
interface colors appear.

### Type and layout

- 12-column grid, `1360px` max width, `56px` side padding at desktop, `24px` gutter.
- H1: `clamp(3.4rem, 7.25vw, 6.55rem)`, line-height `0.92`, tracking `-0.056em`, weight 400.
- H2: `clamp(2.6rem, 4.55vw, 4.1rem)` for statements; `10px` mono for section labels.
- Body: 13–17.5 px; lede 17.5 px; maximum measure 48ch.
- Section rhythm: 142 px between sections, 100 px internal padding on the privacy band.
- Hero split 8 / 4: copy left, session sheet right, then a full-width product frame.
- The capability strip is a five-column ledger, not three cards. The method is a three-step
  protocol with a timeline diagram, not an icon row.
- Footer closes with a 21.5vw wordmark at `#111110`; it is texture, not navigation.

### Motion

- Hero elements rise 16 px once, staggered 40–320 ms, 760 ms.
- Section blocks settle 10 px. Opacity is never animated: the content is readable in a
  full-page capture, in print and before the observer fires.
- The timeline canvas is 88 px tall: four tracks, clip blocks, a waveform and one 1 px playhead
  looping every 18 s. It pauses offscreen and when the tab is hidden.
- `prefers-reduced-motion` removes the entrance motion and renders the timeline at a still frame.
- No scroll hijacking, no parallax, no autoplay media, no external network assets.

## Section order and copy rules

1. Hero: what it is, one sentence, two actions, real editor frame.
2. Capability ledger: record, auto-zoom, captions, matte, export.
3. Method: record → edit → export.
4. Privacy: the local-first statement and a five-row ledger.
5. Companion: global auto-zoom, download by platform.
6. Outro and footer: one action, GitHub, docs, license.

Copy stays concrete: "0 bytes", "60 fps", "MP4", "OPFS", "127.0.0.1", "under 2 MB". No
"seamless", "unlock", "transform your workflow", fake testimonials, logo clouds, pricing tiers
or FAQ accordion. No emoji. Sentences stay under roughly 22 words.

## Anti-slop rules enforced

- No gradients, no glassmorphism, no colored glow, no purple/indigo, no color accent.
- No centered hero; no three equal feature cards; no Lucide icon grid; no stock 3D blobs.
- No rounded cards. One radius: zero. Buttons are rectangles, not pills.
- Two weights only (400, 500), plus mono labels. No display face added.
- No decorative shadow. Rules, spacing and scale create hierarchy.
- No fake product UI: the editor frame is a Playwright capture of the built app at
  `/editor/`; the companion section lists real release targets and real install facts.
- No social proof invented. There are no customers, logos or metrics to fake.
- Motion explains the product (timeline playhead) or softens an entrance; it does not animate
  every card on hover.
- Content is visible without JS; the `.js` class only adds the settle and the playhead.

## Routing contract

- Editor build: Vite `base: '/editor/'`, output `dist/editor/`.
- Landing build: `landing/vite.config.ts`, output `dist/` (does not empty `dist/editor/`).
- Editor PWA: `start_url` and `scope` are `/editor/`; the worker is `/editor/sw.js` and its
  navigation fallback is `/editor/index.html`.
- Every runtime public path goes through `src/app/assetUrl.ts`, so icons, fonts, models and
  worker assets resolve under `/editor/`. Hashed CSS/HTML URLs are rebased by Vite.
- `/sw.js` at the root is a migration kill switch: it clears the old root-scoped Workbox
  caches, unregisters itself, then reloads open clients. The editor worker never controls `/`.
- COOP/COEP are scoped to `/editor/(.*)` in `vercel.json`; the landing is not cross-origin
  isolated and has no reason to be.
- `pnpm preview` runs `scripts/serve-dist.mjs`, which mirrors the production shape at
  `http://localhost:4173/` and `/editor/` (including the clean-URL redirect and headers).

Caveat: a browser that still has the pre-migration root service worker may render the old
editor once from its precache before the new `/sw.js` activates and clears it. The kill switch
reloads the client after activation; after that, the landing is network-only and the editor
worker is limited to `/editor/`.
