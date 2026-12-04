# Contributing

ezdit is a local-first, in-browser video editor. Keep changes small, scoped and verified.

## Setup

```bash
pnpm install
pnpm dev          # editor at http://localhost:5173/editor/, COOP/COEP on the dev server
pnpm dev:landing  # landing at http://localhost:5173/
pnpm preview      # combined production build at http://localhost:4173/
```

## Branches

`ws-<n>-<name>` (for example `ws-5-timeline-snapping`), one workstream per branch. Read
`docs/WORKSTREAM_RULES.md` and `docs/ROADMAP.md` before starting. Never edit files outside your
workstream; shared config belongs to WS-0.

## Pull requests

1. `git fetch origin && git rebase origin/main`, re-run the local checks, push.
2. Open a PR with the template: what / why / workstream / how verified.
3. Keep the PR focused. New dependencies need size and licence noted in the body.
4. CI must be green; `ci-ok` is the required check. Reviews are advisory because all agents share
   one account. Do **not** merge your own PR: the reviewer agent squash-merges.

## Required checks (run locally before pushing)

```bash
pnpm typecheck && pnpm lint && pnpm test && pnpm build
```

CI also enforces a gzip bundle budget (`.github/scripts/check-bundle-size.mjs`), CodeQL and a
non-blocking `pnpm audit --prod`. Commit only when all four local checks pass.

## End-to-end tests

```bash
pnpm test:e2e     # builds, then runs Playwright against vite preview on :4173
pnpm exec playwright install chromium   # first run only
```

`e2e/` covers the shell, playback, COOP/COEP isolation, crossOriginIsolated, the web manifest and
service worker registration. The suite drives the production build (never the dev server), so run
`pnpm build` if you use `E2E_SKIP_BUILD=1` with an existing `dist/`. Add a smoke assertion for any
new top-level surface.
