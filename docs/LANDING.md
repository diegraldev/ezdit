# Landing page direction

The marketing page at `/` is a static, dependency-free build. The editor owns `/editor/`.
This document records the direction, the rules and the routing contract for the page.

## Direction: one screen, one proof

The page is deliberately small. A headline, one sentence, two actions, one real editor frame, a
three-item capability strip, one privacy statement, one companion line and a small footer. Product
evidence replaces decoration. There is no session ledger, no section eyebrows, no method essay, no
outro and no oversized footer wordmark.

Monochrome only: warm black, bone text, hairline rules, zero radius and one typeface. The screenshot
is the only place the editor's own interface colours appear.

### Tokens

| Token          | Value                           |
| -------------- | ------------------------------- |
| Background     | `#080807`                       |
| Raised surface | `#0b0b0a`                       |
| Primary text   | `#f1efe8`                       |
| Secondary text | `#c9c6bd`                       |
| Muted text     | `#96938b`                       |
| Faint text     | `#7c7972`                       |
| Rule           | `rgba(241, 239, 232, 0.16)`     |
| Rule, soft     | `rgba(241, 239, 232, 0.085)`    |
| Type           | Geist variable (400, 500)       |
| Radius         | 0                               |
| Easing         | `cubic-bezier(0.16, 1, 0.3, 1)` |

The landing loads only Geist. Geist Mono was removed from the page so the marketing page has one
voice; the editor still uses its own mono stack.

### Layout

- `1200px` maximum width, `clamp(20px, 4vw, 56px)` side padding.
- H1: `clamp(3rem, 7.2vw, 6rem)`, line-height `0.92`, tracking `-0.055em`, weight 400.
- Hero: headline, one sentence, `Open editor` and `Get the companion`, then the real editor frame.
- Capability strip: three columns — Record, Auto-zoom, Export — separated by hairlines, not cards.
- Privacy: one statement in a bordered band, `clamp(1.6rem, 3vw, 2.6rem)`.
- Companion: one row with one sentence and one download link.
- Footer: brand, GitHub, docs, license, copyright. No wordmark, no extra navigation.
- Mobile: capabilities stack at `820px`, header and footer compress at `640px`, actions stack at
  `440px`.

### Copy rules

- H1: “The editor for software demos.”
- One sentence under it. Concrete verbs and numbers: `60 fps`, `MP4`, `on-device`, `browser`.
- Three capabilities, each a title and one short line. Captions and matte fold into Auto-zoom.
- Privacy: “Nothing is uploaded.” plus one clause naming what stays local.
- Companion: one sentence and one platform link.
- No copy that repeats the hero, no section labels, no figure numbers, no “seamless”, “unlock” or
  “transform your workflow”. No emoji, no fake social proof, no logo clouds or pricing.

### Motion

- CSS-only entrance: a 14px rise over 700ms, staggered 40–240ms. Opacity is never animated, so the
  page is readable in a full-page capture and before the animation runs.
- `prefers-reduced-motion` removes the entrance and the arrow transitions.
- No JavaScript on the landing. The page is complete without scripts. The real editor frame carries
  `data-timeline` because it contains the timeline; the landing e2e checks that frame is visible.

### Anti-slop rules enforced

- No gradients, glassmorphism, glow, color accent, purple or indigo.
- No centered hero, no three equal feature cards, no icon grid, no stock 3D shapes.
- No rounded cards. One radius: zero. Buttons are rectangles, not pills.
- No decorative shadow. Rules, whitespace and type scale create hierarchy.
- No fake product UI: the only product visual is the capture of the built editor at `/editor/`.
- No invented customers, metrics or testimonials.

## Routing contract

- Editor build: Vite `base: '/editor/'`, output `dist/editor/`.
- Landing build: `landing/vite.config.ts`, output `dist/` (does not empty `dist/editor/`).
- Editor PWA: `start_url` and `scope` are `/editor/`; the worker is `/editor/sw.js` and its
  navigation fallback is `/editor/index.html`.
- Every runtime public path goes through `src/app/assetUrl.ts`, so icons, fonts, models and worker
  assets resolve under `/editor/`. Hashed CSS/HTML URLs are rebased by Vite.
- `/sw.js` at the root is a migration kill switch: it clears the old root-scoped Workbox caches,
  unregisters itself, then reloads open clients. The editor worker never controls `/`.
- COOP/COEP are scoped to `/editor/(.*)` in `vercel.json`; the landing is not cross-origin
  isolated and has no reason to be.
- `pnpm preview` runs `scripts/serve-dist.mjs`, which mirrors the production shape at
  `http://localhost:4173/` and `/editor/` (including the clean-URL redirect and headers).

Caveat: a browser that still has the pre-migration root service worker may render the old editor
once from its precache before the new `/sw.js` activates and clears it. The kill switch reloads the
client after activation; after that, the landing is network-only and the editor worker is limited
to `/editor/`.

## Verify

```bash
pnpm typecheck && pnpm lint && pnpm test && pnpm build
pnpm preview
pnpm test:e2e
```

The e2e suite checks the real editor frame, both hero actions, the canonical URL, the editor at
`/editor/`, the service-worker split and no horizontal overflow at 390px.
