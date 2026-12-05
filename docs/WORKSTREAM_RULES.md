# Workstream rules (for agents)

The Rust migration is complete. This page keeps the parallel-work rules that are still useful; the
full contract is in [AGENTS.md](../AGENTS.md).

1. Read `AGENTS.md`, your task card, the public `lib.rs` of crates you depend on, and the relevant
   section of [ARCHITECTURE.md](ARCHITECTURE.md). Read only what you need.
2. Edit only the files your card lists. Root `Cargo.toml`, `Cargo.lock`, CI workflows and shared
   config belong to the orchestrator; request changes through it.
3. `ezdit-core` / `ezdit-model` public APIs are shared contracts. Change them additively and include
   an RFC paragraph in the PR body so parallel work can adapt.
4. New dependencies: one at a time, minimal, with size and licence in the PR body. No GPL/AGPL.
5. Follow the performance rules in AGENTS.md. Quality bar: polished, fast, fluid, native — not a
   web clone.
6. Done means `cargo fmt --all --check`, `cargo clippy --workspace --all-targets -- -D warnings`,
   `cargo nextest run --workspace` and `cargo deny check` pass, and new pure logic has tests or
   updated golden fixtures.
7. Ship flow: commit on `rs-<task>-<slug>`, rebase on `origin/main`, re-verify, push, `gh pr create`
   (what / why / how verified / deps). **Do not merge.** The reviewer agent merges.
8. Final reply: 5–10 bullets (what was built, public APIs others should use, known gaps). Last line:
   `PR <full URL>, head <SHA>, checks and reviews <state>`.
