<!-- Keep this short: what, why, how it was verified. -->

## What

<!-- One paragraph: what does this PR change? -->

## Why

<!-- The problem it solves, or the roadmap/workstream item it advances. -->

## Workstream

<!-- e.g. WS-5 Timeline. Branch names follow ws-<n>-<name>. -->

## How verified

<!-- Commands run, plus screenshots or a recording for UI changes. -->

## Screenshots

<!-- Before/after for UI work. Delete if not applicable. -->

## Checklist

- [ ] `pnpm typecheck` passes
- [ ] `pnpm lint` passes
- [ ] `pnpm test` passes (new pure logic has tests)
- [ ] `pnpm build` passes
- [ ] `pnpm test:e2e` passes (or the change cannot affect the app shell)
- [ ] Docs updated (`docs/`) when behavior or public APIs changed
- [ ] Performance budget respected (60 fps preview, no render-loop allocations)
- [ ] Only files owned by this workstream are touched; shared contracts changed additively and are noted above
- [ ] New dependencies (if any) are noted with size and licence
