# AGENTS.md

`opencode-flattree-editor` is an OpenCode Desktop GUI plugin: a file editor panel
with tabs, autosave, external-change protection, Markdown preview, a folder
browser, a session-scoped file tree on the right with glob exclusions and
compact folder chains, and code questions for the chat. It is an adaptation of
`opencode-file-editor` (MIT, upstream revision in README.md).

**Before claiming anything works**, load the repo skill
`.opencode/skills/verify-before-claiming/SKILL.md` (`@verify-before-claiming`).
It lists the command that proves each kind of claim, the traps that already
shipped bugs, and what to say when a check cannot be run.

The plugin id is `flattree-editor`, declared in `index.js`. Changing it renames
every stored tab key for existing users — do not change it. It differs from the
upstream id `file-editor` on purpose, so both plugins can be installed.

## Layout

- `index.js` — JavaScript server entry, loadable from `node_modules`. It owns the id.
- `src/gui.tsx` — the GUI half: the Ipc contract, the panel, the editor, the tree rail, the browser.
- `src/fs-core.ts` — the only module that touches the filesystem. Main process only.
- `src/paths.ts`, `links.ts`, `tabs.ts`, `status.ts`, `view.ts`, `recent.ts`,
  `browse.ts`, `tree.ts`, `reveal.ts`, `glob.ts`, `settings.ts`, `question.ts`,
  `actions.ts`, `encoding.ts`, `file-icons.ts` — helpers shared with the window.
  No Node builtins.
- `src/session-action.ts` — runs custom commands in temporary OpenCode sessions.
- `build-icons.ts` — builds the file icon catalog embedded in the GUI bundle.
- `test/` — Node test runner, importing TypeScript directly from `src/`.
- `gui-experimental.cjs` — build output at the package root, never committed.

## Commands

Use Node.js 24 or newer.

```sh
npm install
npm run build        # gui-experimental.cjs at the package root
npm test             # builds, then runs every test
npm run test:fuzz    # property tests only; FUZZ_RUNS / FUZZ_SEED override
npm run test:coverage
npm run typecheck
npm run lint         # ESLint, --max-warnings=0
```

## Testing

`npm test` builds first, then runs every test with no app running:

| File | Guards |
|---|---|
| `paths`, `links`, `tabs`, `view`, `recent`, `browse`, `tree` | path joining, link matching, tab ids, table parsing, wrapped-line gutters, listing caps, sorting, tree rows and keyboard picks |
| `status` | a failure code is read from the `FILE_EDITOR:` marker, never from a word that a path or message happens to contain |
| `diff` | the disk/buffer line diff: insert, delete, replace, empty files, blank lines, trailing newlines, both numbering columns, collapsed runs, and a rewrite past the cell cap |
| `find` | literal matching, case sensitivity, non-overlapping order, wraparound stepping, literal replacement (`$&` stays `$&`) |
| `edit` | indent/outdent/comment: caret vs selection, the line-start guard, blank lines, tab and partial units, comment tokens by extension |
| `indentation` | detecting and converting tabs and spaces |
| `highlight` | the tokenizer round-trips the text byte for byte in every language, keywords are whole words, SQL folds case and C does not, strings and comments stop where they should, an unterminated quote stays plain, and the size caps fall back to plain |
| `report` | diagnostic fields, empty values, and the platform fallback |
| `fs-core` | atomic writes, stale-baseline refusal, BOM/CRLF, size and UTF-8 limits, and file identity (`samePath` by device and inode) |
| `manage` | non-overwriting creation, safe deletion targets, and stale deletion confirmations |
| `actions` | custom action configuration, argument expansion, repository lookup, and temporary-session cleanup |
| `file-icons`, `reveal` | file icon selection and platform-specific file manager commands |
| `contract` | the Ipc id is versioned, and every declared method is provided by `main()` |
| `architecture` | renderer modules import no Node builtins, every `layout.open` uses `tab: "select"`, the panel uses `wide`, refs are attached |
| `bundle` | local and named package resolution, current version marker, and CommonJS syntax |
| `publish` | `npm pack --dry-run` includes the required files, excludes development files and stays small |
| `property-paths`, `property-table`, `property-find`, `property-edit`, `property-diff`, `property-highlight` | generated inputs: table write/parse round-trips, exact row limits, non-overlapping matches, indent/outdent inverses, diff reconstruction, path idempotence and `..` guards |
| `corpus` | repository source survives the tokenizer, and the CSV fixture keeps its row and column counts |
| `host-contract` | the installed host still exports every runtime symbol `gui.tsx` imports |
| `glob` | the exclusion and compaction glob syntax: `*`, `?`, `**`, exact paths, excluded ancestors, refused syntax |
| `settings` | tree settings defaults, round trip, emptied lists, damaged storage, separator cleanup |
| `tree-compact` | compact chains, branches, files, exclusions, exceptions, literal dots, unloaded/empty/failed folders, one-level probing, MAX_CHAIN, a chain broken by a new file |
| `question` | selection offsets to 1-based line ranges: caret, direction, line-break boundaries, CRLF, surrogate pairs |
| `scope` | session-root containment of relative and absolute paths |
| `containment` | `isContained` with real folders and symlinks that stay inside or leave the session folder |

`npm run test:coverage` reports coverage for the modules the tests load: the
pure helpers and `fs-core`. It excludes the test files themselves. It says
nothing about `src/gui.tsx`, which never loads there and is therefore absent
from the table rather than shown at 0%. The GUI build is checked by the bundle
tests; its behavior needs a smoke test in Desktop. Coverage is a baseline.

Property tests run 200 cases per property by default. `FUZZ_RUNS` raises that
and `FUZZ_SEED` pins the sequence, for example
`FUZZ_RUNS=5000 FUZZ_SEED=42 npm run test:fuzz`. A failure prints both the seed
and the shrunk counterexample — keep both, then turn the case into a fixed
example test.

For a live check, confirm the plugin is active in **Settings → Extensions →
Plugins**. Open a file and use **⋯ → Copy diagnostics** to check the loaded
`gui vN` against `src/gui.tsx`.

## Rules the tests enforce

Read these before changing anything; each one exists because it already shipped
a broken build once.

1. **Never import `node:*` from a window module.** The window bundle swaps Node
   builtins for an inert stub, so a stray `node:path` becomes the literal string
   `[inert module node:path]` at runtime. Filesystem work goes through
   `src/fs-core.ts` and the Ipc contract.
2. **Bump the Ipc contract id when adding a method.** The host keeps a contract
   registered under its id for the life of the app, so a new method answers
   `no method …` until the id changes (`flattree-editor.fs.vN`). Update
   `test/fixtures/ipc-contract.json` in the same commit; `test/contract.test.mjs`
   fails otherwise.
3. **Open tabs with `{ tab: "select" }`.** The default reuses the preview slot,
   which the app's built-in file viewer owns, so the tab is replaced by it.
4. **Keep both entry points.** `package.json` exports `.` as `index.js` and
   `./gui-experimental` as the root `gui-experimental.cjs`. The bundle test
   checks local-directory and named-package resolution with the OpenCode loader.
5. **Bump `gui vN`** in `src/gui.tsx` when the bundle changes. The bundle test
   checks the marker, and **Copy diagnostics** reports the build loaded in Desktop.
6. **Every element ref signal needs its `ref={set…}`.** An unattached ref is a
   silent no-op.
7. **Path tests loop over `test/fixtures/paths.mjs`.** One hand-written base
   (`const base = "C:\\Users\\…"`) made every test Windows-only, so a dropped
   leading `/` in 0.2.1 broke clicking a file on macOS and nobody saw it. Add
   the base to `BASES` and let the matrix exercise it; `test/architecture.test.mjs`
   fails if a test file hardcodes one.
8. **Name a failure, do not describe it.** `src/fs-core.ts` throws `FsError`,
   whose message is `FILE_EDITOR:<CODE>` from `src/codes.ts`; the window reads
   that marker with `fsCode`. A bare `throw new Error("TOO_LARGE")` is matched
   by whatever text the message contains, so a path could decide what a failure
   means. `test/architecture.test.mjs` fails a bare `new Error(` in fs-core, and
   `status.ts` will not compile with a code that has no advice.

9. **A pure helper that parses or edits text needs a property, not only
   examples.** `test/property-*.test.mjs` found the `parseTable` row-limit
   off-by-one, the deleted quote in an unquoted field, and the root-workspace
   `relativeTo` prefix that no hand-written case covered. Properties assert
   what must hold for every input (round-trip, reconstruction, inverse), so a
   new branch is exercised instead of remembered.

10. **Keep `noUncheckedIndexedAccess` on.** It is what forced the loops in
    `diff.ts`, `highlight.ts` and `view.ts` to say why an index is in range.
    Prefer `text.charAt(i)` for strings and a bounded `!` with the invariant in
    a comment for arrays; do not weaken the flag to silence a site.

11. **`npm run lint` is a gate, not advice.** It fails on warnings. The rules
    that earn that are `no-floating-promises`, `no-misused-promises`,
    `switch-exhaustiveness-check`, `solid/no-destructure` and
    `solid/reactivity` — the last one caught a tab path read outside a tracked
    scope. When a reactivity warning is genuinely intentional (a per-tab
    initialization, a host-invoked dialog callback), disable that line with the
    reason, not the rule.

## Behaviour worth preserving

- The workspace rail is host-backed: `props.screen.file.tree` loads one folder
  at a time and `file.search` answers quick open, so there is no second walk of
  the workspace. Only the selected tab's rail searches; every open tab keeps its
  render mounted.
- Writes are atomic (temp file + rename) and refuse when the file changed on
  disk since it was read; the panel asks **Reload** or **Overwrite**.
- BOM and CRLF are preserved; 2 MB and strict UTF-8 limits are enforced.
- Directory listings cap at `MAX_ENTRIES` (2000) and report the real total.
- Files that fail to open are never added to the recent list.
- `parseTable` counts its limit in data rows (the header is separate), treats a
  quote as an opener only at the start of a field, and measures a final row that
  has no trailing newline. Each of those was a real defect: exactly `limit` rows
  claimed truncation, an unquoted `"` disappeared, and the last row could slip
  past the cap.
- `relativeTo` treats a root of `/` as a complete prefix, so a workspace at the
  filesystem root still produces relative paths.
- `canonicalPath` does not trim. A trailing space is a legal POSIX file name,
  and trimming made a second call on an already-canonical path return a
  different file. Trim typed input at the entry point (`submitPath`, the
  dialogs), not inside the function every tab key passes through.
- **File identity comes from the filesystem, not the string.** `samePath`
  compares `dev` and `ino`, so `Foo.ts` and `foo.ts` on a case-insensitive
  volume are one file with one buffer. Comparing paths as text gives two tabs,
  two drafts and a silent last-save-wins.
- The conflict bar's **Compare** and the menu's **Compare with disk** show a line
  diff of disk against buffer. Keep it read-only: the value is that it changes
  nothing while the user decides.
- `Tab` is taken by the editor, so it must always be handled: indent a caret,
  indent or outdent a selection, and never let focus leave the textarea. The
  same goes for `Ctrl/Cmd+F` (open find) and `Ctrl/Cmd+/` (comment), which are
  the three keys a code editor is expected to own.
- Creating and saving-as never truncate by surprise: **New file** refuses an
  existing path, **Save as…** asks twice, and both go through `forceWrite` only
  after that check. Save-as marks the buffer clean *before* closing the tab,
  because `onCleanup` flushes a dirty buffer to the old path.
- Syntax highlighting is a second layer under the textarea, never a replacement
  for it: undo, IME, autosave, selection and key handling must keep coming from
  the native control. The layer is sized to `clientWidth`/`clientHeight` by
  `measurePaint()`, because sizing it to the wrapper makes the scrollbar wrap
  the two layers at different columns.
- A failed read or write is logged in the main process (`io()` in `main()`), and
  **Copy diagnostics** in the editor menu copies the build
  marker, contract id, platform, file and last status line. A report without
  those costs a round trip for each.

- The tree and quick open use the session root only: `TreeRail` hides the tree
  when `screen.file.root` differs from `session.directory`, and opens a file or
  expands a folder only after the main process confirms with `realpath` that it
  stays inside the root (`isContained`).
- `tree.exclude` hides a path when it or an ancestor matches. Compaction reads
  only loaded folders; an expanded compact row expands its chain members one
  level at a time (`pendingChainExpansions`), bounded by `MAX_CHAIN`.
- A code question needs a clean buffer, is re-checked against the disk and the
  routed session at attach time, and is attached with `comment.add` plus
  `composer.attach` like the app's own file viewer. Never call `composer.send`.
- The editor is off for sessions whose server is not local.

## Publishing

The repository has no GitHub workflows or Dependabot config. Release versions
use a matching Git tag, such as `v1.0.0`. Build and test the tagged source, then
publish its npm tarball locally to the public registry with the `latest` tag.
