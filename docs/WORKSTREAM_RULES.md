# Workstream rules (for agents)

1. Read `AGENTS.md`, your row in `docs/ROADMAP.md`, `docs/ARCHITECTURE.md`, `docs/PRODUCT.md`
   and the relevant parts of `docs/research/references.md`. Read only what you need.
2. Edit only the files your workstream owns, plus tests next to them.
3. `src/state/schema.ts` and `src/engine/telemetry/types.ts` are shared contracts: additive, optional fields only, and only when
   strictly needed. Note every change in the PR body.
4. New dependencies: one at a time, minimal, noted in the PR body (size + licence).
5. Follow the AGENTS.md performance rules. Quality bar: polished, fast, fluid, beautiful
   (dark UI, Screen Studio-level aesthetic).
6. Done = `pnpm typecheck && pnpm lint && pnpm test && pnpm build` pass and new pure logic has
   Vitest tests.
7. Ship flow:
   - Commit on your branch (`ws-<n>-<name>`).
   - `git fetch origin && git rebase origin/main`. Resolve conflicts carefully; for
     `pnpm-lock.yaml` re-run `pnpm install`. Re-verify step 6.
   - Push, `gh pr create` (short body: what / why / how verified).
   - `gh pr checks --watch` until green. **Do NOT merge.** A dedicated reviewer agent reviews,
     fixes small issues, rebases and squash-merges every PR.
8. Final reply: 5–10 bullets (what was built, public APIs others should use, known gaps).
   Last line: `PR <full URL>, head <SHA>, checks and reviews <state>`.
