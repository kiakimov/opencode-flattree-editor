---
name: Verify before claiming
description: Before saying anything works — a build, a fix, a published release, a UI change — run the check that proves it and quote the output. Use when finishing any task in this repo.
---

# Verify before claiming

The upstream plugin shipped bugs that its automated tests missed. Check the
running app before making claims about the interface.

## The law

**No claim without fresh evidence from this turn.**

If the command was not run in this message, the claim is not allowed. "Should
work", "probably fine", "the tests pass" from an earlier turn — none of those
count.

## The five-step gate

1. **Identify** the one command that would disprove the claim.
2. **Run** it in full.
3. **Read** the entire output and the exit code.
4. **Decide**: does the output actually prove the claim?
5. **State** the claim *with* the evidence, or state the real status.

## Claims and their proof

| Claim | Needs | Not enough |
|---|---|---|
| Tests pass | `npm test` → `fail 0`, exit 0 | a previous run |
| Build works | `npm run build` → `built in …` | typecheck passing |
| Typecheck clean | `npm run typecheck` → no output | the editor showing no squiggles |
| The plugin loaded | Open **File Editor** in Desktop and get **Copy diagnostics** from a file tab | "it should load" |
| The loaded bundle is current | **Copy diagnostics** in Desktop reports `gui vN` matching `src/gui.tsx` | the build succeeding |
| The npm release is available | `npm view opencode-flattree-editor@latest version` reports the released version | the tarball existing |
| A UI change looks right | a screenshot of the running app | the code compiling |

## Repo-specific traps (each one shipped a bug)

1. **`[inert module node:path]`** — window modules must not import `node:*`.
   Filesystem work lives in `src/fs-core.ts` and crosses the Ipc contract.
2. **Ipc contract id** — the host caches a contract under its id for the life of
   the app. Adding a method without bumping `flattree-editor.fs.vN` gives
   `no method …` until restart. `test/contract.test.mjs` enforces it.
3. **`{ tab: "select" }`** — the default reuses the preview slot, which the app's
   file viewer owns, so the tab disappears. Every `layout.open` needs it.
4. **Package entry points** — the OpenCode loader needs both the server ID
   entry (`.`) and `./gui-experimental`. `test/bundle.test.mjs` checks both local
   and named package resolution.
5. **Version marker** — bump `gui vN` when the bundle changes; **Copy diagnostics**
   reports the build running in Desktop.
6. **The server, not the docs** — when behaviour is unclear, read the running
   server (`/api/plugin`, `/api/plugin/gui`) or the CLI binary's resolver strings
   before assuming how a documented feature behaves locally.

## When you cannot verify

Say so, name the blocker, and stop. An unverified claim is worse than "I could
not check this", because it removes the user's chance to check it themselves.
