# opencode-flattree-editor

A file editor for **OpenCode Desktop** with a session-scoped file tree, folder
browser, and tabs for editing local files. Open files from chat, preview Markdown
and tables, run custom actions, and attach questions about selected lines.

## Install

Add [opencode-flattree-editor](https://www.npmjs.com/package/opencode-flattree-editor)
to the `plugins` array in your global OpenCode config, `~/.config/opencode/opencode.jsonc`:

```jsonc
{
  "$schema": "https://opencode.ai/config.json",
  "plugins": ["opencode-flattree-editor@latest"]
}
```

Keep the other entries in your `plugins` array. If you already use a local
checkout, replace its entry. Use `opencode-flattree-editor@1.4.0` to pin this
release instead of following the npm `latest` tag.

Open the panel with **+ → File Editor**, `/flattree`, or `Cmd/Ctrl+Shift+E`.
The original `opencode-file-editor` uses the same shortcut.

## What's new in 1.4.0

- Quick Open keeps the same size while you type. Space for ten results is
  reserved below the search field.
- Start a search with `/` or `\` to list only folders, for example `/src`.
  A selected folder opens in Browse. This works in Quick Open and above Recent.

## What's new in 1.3.0

- Quick Open and the search field above Recent now share file masks such as
  `Adjustment*.java` and `src/**/Test?.java`.
- Click ▼ or press ↓ in an empty field to reuse one of the last ten searches
  in the current session. Closing the session clears its search history.
- Both fields show focus with a darker border instead of an outer blue ring.
  The dropdown arrow stays in place when the list opens.

## What's new in 1.2.0

- Tap `Shift` twice to search the session folder by file name or path.
  Select text in the editor or chat first to use it as the search query.
- Selecting a Source tab or clicking it again returns keyboard focus to the
  editor. Restoring a session keeps focus in the chat if you are typing there.

## What's new in 1.1.0

- Return to a Source tab and continue typing at the previous cursor position or selection.
- Find and replace now selects the correct occurrence when matches touch. Search
  navigation and replacement reuse the same results.
- Word wrap reuses measurements for unchanged lines. Editing CSV or TSV in
  Source mode skips table parsing.
- Closing saved files releases their text. Unsaved drafts remain available
  during the session. Saving skips an extra filesystem lookup.

## Attribution

This project is an adaptation of
[opencode-file-editor](https://github.com/cheejiayuan512/opencode-file-editor)
by JIAYUAN, released under the MIT License.

| | |
|---|---|
| Upstream repository | https://github.com/cheejiayuan512/opencode-file-editor |
| Imported revision | `ad1c3bcfcf021a0d696e15d75255c369b6c2b376` (upstream 0.5.2, 2026-11-19) |
| Upstream license | MIT, `Copyright (c) 2026 JIAYUAN` — kept unchanged in [LICENSE](LICENSE) |

The editor, its filesystem layer, syntax highlighting, conflict protection,
Markdown and table views, find and replace, and the original tests are based on
the upstream project. The upstream Git history is not included.

## Open and navigate

- **Quick Open.** Tap `Shift` twice in a local session, even with the editor
  panel closed. Selected text fills the search field. Type part of a file name
  or path to see up to ten matches under the session folder. Use ↑/↓ and Enter
  or click a result to open it. Esc or Enter without a selection closes the dialog.
  The dialog reserves room for results so it stays in place while you type.
- **Folder search.** In Quick Open or the field above Recent, start with `/` or
  `\` to search only folders in the session. A session opened at the filesystem
  root reads such text as an absolute path instead. For example, try `/src`, `\tests`
  or `/src/**/adj*`. Select a folder to open it in Browse.

- **File Editor.** Open it from the session panel's **+ → File Editor**, run
  `/flattree`, or use `Cmd/Ctrl+Shift+E`. Matching text-file links in local chats
  open directly in editor tabs, including names with no extension. `src/main.ts:42`
  and `src/main.ts#L42` go to line 42; `src/main.ts:42-58` and
  `src/main.ts#L42-L58` both select lines 42 through 58.
  Local `file:///` links also work, such as
  `file:///home/me/project/src/main.ts#L42`. Use `#L42-L58` or `:42-58` to
  select a range. Percent-encoded filenames, including spaces, are decoded.
  Folder links open in Browse. Other URL schemes, remote `file://` links,
  and files the editor cannot display go to OpenCode's other handlers.
- **File Editor path field.** Search by name, including in collapsed folders.
  Click a suggestion or use ↑/↓ and Enter. Esc dismisses the suggestions.
  Enter without a selection opens a literal path unless it is a mask or folder query. The dropdown shows
  up to ten matches after exclusions. You can also paste a path outside the session.
  An absolute path inside the session still searches files, and Enter opens it.
  Use **Open typed path** for absolute paths outside the session that start with
  `/` or `\`, and for literal names containing `*` or `?`.
- **Search masks.** Quick Open and the path field above Recent share the same search.
  `Adjustment*.java` matches file names at any depth, ignoring case. `*` matches
  zero or more characters, `?` matches one, and neither crosses a folder boundary.
  Use `src/**/Test?.java` to include any number of folders under `src`.
  Masks filter the first 200 fuzzy candidates from OpenCode. Refine broad searches
  if a file is missing.
- **Recent searches.** Click the arrow in either field or press ↓ in an empty
  field. Click a query or use ↑/↓ and Enter to search again. The ten most recent
  distinct queries stay in memory until you close the session.
- **Tabs and Recent.** The **File Editor** tab returns after the last file
  closes. It shows the last eight successfully opened files and a **Clear**
  button. Recent and file breadcrumbs show paths relative to the session for
  files inside it and use absolute paths for files outside it. Load and save
  messages in the status bar follow the same rule. Long breadcrumbs are
  shortened in the header. Tabs mark unsaved edits with a dot.
  Switching tabs keeps the current draft. Returning to a Source tab restores
  keyboard focus without moving the cursor or scrolling the editor.
- **Browse files.** Open a folder from the launcher, a file breadcrumb, or
  **⋯ → Browse this folder**. A separate tab shows the folder name and icon.
  Use the parent button or breadcrumbs to navigate. Click to open a file or
  folder, right-click for actions, or use **+** to create a file in the current
  folder. Browse lists folders first, then files, in natural order. It loads up
  to 2,000 entries at a time and shows the visible and loaded counts when capped.
- **Icons.** The tree, search results, Recent, file tabs and Browse use file-type
  icons from Material Icon Theme. The tree header shows the session project's
  avatar. The Browse tab uses a folder icon.

## File tree

- **Shared tree.** Click a folder to toggle it. Double-click a file or press Enter or Space to open it.
  Click a filter result once to open it. Switching files reveals the active
  file in the tree. With no file open, the **File Editor** tab restores the last
  folder expanded there in that session. Drag the inner edge to resize it,
  or focus the edge and press `Left`/`Right`. The tree toolbar can refresh, switch sides, hide the
  tree, toggle **Flat**, or show excluded files. Hover or focus for a tooltip.
- **Session scope.** The tree and file searches show the active session's
  folder only. A session in a parent folder sees every nested repository; a
  session in one service sees that service only; a worktree is its own root.
- **One exclusion list.** `tree.exclude` holds glob patterns for files and
  folders. A matching folder hides its subtree in the tree and file searches.
  Browse uses the same rules, with an [exception when a folder is opened directly](#settings).
- **Selective compaction.** Below the folders that match
  `compactDirectories.include`, a chain of folders that each hold exactly one
  visible folder and no visible file shows as one row, such as
  `com.acme.backend`. Everywhere else the tree is unchanged.
- **Git marks.** Modified tracked files and their parent folders are blue.
  New files are green, whether or not they are staged. Ignored untracked
  files and folders containing only new files stay neutral.
  Browse uses the same colors for files and folders inside the session.
  The tree compares saved files with each repository's current `HEAD`. It
  discovers repositories as you expand folders or open files. The marks
  update after a save, on **Refresh**, when the window regains focus, and when
  OpenCode delivers a filesystem or branch update. There is no background
  polling. Use **Refresh** if an external edit does not produce an event.

```text
Before                         After (compaction below **/src/**/java)
src/                           src/
  main/                          main/
    java/                          java/
      com/                           com.acme.backend/
        acme/                          repository/
          backend/                     service/
            repository/            resources/
            service/                 db/
    resources/                         migration/
      db/
        migration/
```

## Edit and preview

- **Source editor.** Syntax highlighting, optional line numbers and word wrap,
  undo and redo. Use `Tab` and `Shift+Tab` to indent and outdent, and
  `Cmd/Ctrl+/` to toggle line comments in supported file types. Use the status
  bar to switch or convert indentation and change the [text encoding](#settings).
- **Git gutter.** The source editor compares the buffer, including unsaved edits,
  with the file in `HEAD`. Blue bars mark added or modified lines; short gray
  marks show where lines were deleted. Files absent from `HEAD` have no line marks.
  Very large or expensive comparisons also omit the marks.
- **Find and replace.** `Cmd/Ctrl+F` opens literal search. Use **Aa** to match
  case, Enter and Shift+Enter to jump between matches, or replace one match or
  all matches.
- **Previews.** Switch between **Source** and rendered **Preview** for
  Markdown, or between **Source** and **Table** for CSV and TSV.
- **Saving.** Auto save runs after a pause. `Cmd/Ctrl+S` saves immediately.
  The file menu also offers **Save as…**, **Discard changes**, and **Reload
  from disk**. If the file changed on disk, choose **Compare** for a read-only
  line diff, **Reload** to use the disk version, or **Overwrite** to keep your
  edits. **Compare with disk** is also available without a conflict.
- **Paths and diagnostics.** The file menu can copy the session-relative path,
  copy the absolute path, reveal the file in the system file manager, or copy a
  diagnostic report with the current GUI version and editor status.

## File and folder actions

The tree header **⋯** targets the session directory. Right-click a folder to
use the same menu for that folder instead. The last two actions open the
folder in the system file manager and copy its absolute path.

**New file…** and **New folder…** create a single entry in the selected directory
or session root. Existing names are never overwritten. New files open immediately.
**Delete file…** and **Delete folder…** require confirmation and delete permanently,
including all contents of a selected folder. The session root cannot be deleted.
Save or discard affected drafts first. These operations reject symlinks in the target path.
The checks and filesystem operations are separate: concurrent directory replacement
can still race them. Deleting a compact row removes only its deepest folder.

### Custom actions

Right-click a file or directory in the tree or Browse tab, or use **⋯** on an open file. A compact
row targets its deepest folder. Edit **Settings → Flattree editor → Custom actions JSON**.
The editor stores its own array, independent of Flat Review. Invalid JSON disables
all custom commands until corrected. Use `[]` to disable them. The file and
folder actions include the system file manager and **Copy path** (absolute path).

```json
[
  { "label": "Open file in VS Code", "command": ["code", "{repository}", "{path}"], "local": true },
  { "label": "Open file in JetBrains IDEA", "command": ["idea", "{repository}", "{path}"], "local": true },
  { "label": "-" },
  { "label": "Open repository in smerge", "command": ["smerge", "{repository}"], "local": true },
  { "label": "Open repository in VS Code", "command": ["code", "{repository}"], "local": true },
  { "label": "Open repository in JetBrains IDEA", "command": ["idea", "{repository}"], "local": true }
]
```

- Commands containing `{path}` apply to files only. All others appear on folders
  and after a separator in the file menu. Use `{"label":"-"}`
  for extra separators. Each command item is one argument, without shell quotes.
- `{path}` is the absolute target; `{folder}` is the selected folder or a file's parent.
  `{repository}` is the nearest ancestor including that folder with a `.git` file or
  directory, falling back to the session directory. It is also the working directory.
- `{prompt}`, `{message}` and `{description}` each ask once when used. Cancel runs nothing.
  `confirm: true` adds a final confirmation. Actions operate on disk without saving drafts.
- `local: true` launches an application directly on Desktop without a shell and checks
  startup only. Otherwise a temporary OpenCode session runs a POSIX command without
  sending a prompt. Success removes that session. Inspect it on failure or timeout
  (120 seconds) before retrying. Actions are limited to existing targets in the local session.

Action handling is adapted from [opencode-flat-review](https://github.com/kiakimov/opencode-flat-review),
Copyright (c) 2026 Konstantin Yakimov, under the same [MIT license terms](LICENSE).

## Settings

**Use tabs instead of spaces** sets the default for files with no clear style.
Existing files use the majority of indented nonblank lines. **Spaces per tab**
sets both the insertion width and tab stops (1–8, default 4). Width is not inferred
from the file. In the lower-right
status bar, change the input mode or explicitly convert existing leading whitespace.

The encoding menu shows the current save format. UTF-8 with or without BOM and
UTF-16LE/BE with BOM are detected on open. Use **Reopen as Windows-1251** for
legacy files. Valid non-ASCII UTF-8 takes precedence even when reloading a legacy
file. Ambiguous Windows-1251 output that would reopen as Unicode is refused.
Changing the save format marks the file dirty and follows Auto save. Unsupported
characters block the save rather than being replaced. UTF-16 output includes a BOM.

Open **Settings → Flattree editor** for line numbers, word wrap,
autosave, Flat, tree position and all tree rules. The tree toolbar toggles
Flat and switches sides (right by default). Turning Flat off preserves the rules.
The eye button shows or hides excluded files and folders in the tree, Browse, and
both file searches. It preserves all patterns and starts with exclusions applied.
Switches persist in `localStorage` under `flattree-editor:<name>`.
Changes apply at once, without a restart. **Reset tree rules** restores the
defaults below. The rules are global for the plugin and are stored in the
window's `localStorage` under `flattree-editor:tree`; they are not OpenCode
config keys.

```json
{
  "exclude": [
    "**/.*", "**/build", "**/target", "**/node_modules", "**/*.class", "**/*.log"
  ],
  "compactDirectories": {
    "include": ["**/src/**/java", "**/src/**/kotlin"],
    "exclude": [],
    "separator": "."
  }
}
```

- An empty exclusion list shows everything the host lists.
- `**/.*` hides dotfiles and dot directories at every depth, including in Browse.
  Use **Reset tree rules** to apply this default if you have an older saved list.
- If you open an excluded folder directly in Browse, its children are filtered
  by their own session-relative paths. If the current folder disappears on
  refresh, Browse opens the nearest existing parent, stopping at the session
  root when browsing inside the session.
- An empty `include` list turns compaction off.
- `compactDirectories.exclude` holds exceptions: a matching folder and its
  subtree keep the normal tree, and no chain merges across it.
- The separator only changes the label. Line breaks and slashes are removed.

### Glob syntax

Patterns match session-relative paths with `/` separators. Matching is
**case-sensitive**.

| Pattern | Matches |
|---|---|
| `*` | any characters inside one path segment |
| `?` | one character inside one path segment |
| `**` (a whole segment) | zero or more segments |
| `**/build` | `build` at the root and at any depth |
| `**/*.log` | `.log` files at the root and at any depth |
| `service-a/docs` | that exact relative path only |
| `docs/**` | `docs` and everything below it |

Negation (`!`), character classes (`[...]`) and braces (`{...}`) are not
supported. The settings page lists such lines as ignored instead of matching
them literally. Tree rules do not import `.gitignore`; Git marks respect Git's
own ignores.

## How the tree loads

- The tree loads the session root first. It loads a subfolder when you expand
  it or when it follows the path to the active file or remembered folder.
  The tree does not load every folder or read file contents.
- An expanded compact row probes its chain one folder at a time and stops at a
  branch, a visible file, an empty or failed folder, an exception, or 24
  folders. Collapsed rows and other branches are not probed.
- Excluded folders are never expanded or listed by the tree.
- The upstream row cap (3,000 rows) still applies.

## Safety rules

- **Session root.** The tree, quick open and code questions use the host's file
  model, rooted at `screen.file.root`. The tree shows only when that root equals
  the session's directory. Otherwise it shows a message instead of a tree.
- **Symlinks.** Before the tree opens a file or expands a folder, the main
  process resolves both paths with `realpath` and checks containment. A path
  that resolves outside the session folder is refused with a message. Any
  failure also refuses. Files are checked on every open. A folder's positive
  answer is kept until **Refresh** or a session switch, so a folder replaced by
  an outward symlink after its first check is not caught until then.
- **Remote sessions.** The editor reads and writes this computer's disk. For a
  session on a remote server it shows a message and edits nothing, and chat
  file links stay with the app's own viewer.
- **Questions use the saved file.** A buffer with unsaved changes or a conflict
  cannot ask a question: the agent reads the file on disk. At **Attach to
  chat** the plugin reads the file again and refuses when it changed, when the
  buffer changed, or when the chat now shows another session.
- **Conflict guard.** Unchanged from upstream: writes go through a temporary
  file and a rename, and refuse when the file changed on disk since it was
  read. This does not remove every write race with another program.

## Ask about code

Select lines in a saved file. Click the speech bubble or **⋯ → Ask about selected
lines…**, type a question, and choose **Attach to chat**. The editor adds a native
file comment to the current session's composer. Send it from chat when ready.

- They work on any text file inside the session folder, changed or not, tracked
  or not. Files outside the session folder cannot be attached.
- The plugin calls `screen.comment.add` and then `screen.composer.attach` with a
  `file` part, `commentOrigin: "file"`, and a two-line preview. This is what the
  app's own file viewer does. The plugin never calls `composer.send`.
- The selection is line based, as in the app: lines are 1-based and inclusive,
  and the server forwards only the line numbers. A caret selects its own line. A
  selection that ends right after a line break does not include the next line.
- The editor header shows how many comments the chat holds for the open file.
  You remove or edit them in the chat, as with any native comment.

## Build from source

Use Node.js 24 or newer to build and test the checkout.

1. Build the bundle:

   ```sh
   npm ci
   npm run build
   ```

2. Add the absolute path of this folder to `plugins` in
   `~/.config/opencode/opencode.jsonc`:

   ```jsonc
   {
     "plugins": ["/absolute/path/to/opencode-flattree-editor"]
   }
   ```

3. Use **+ → File Editor** in the session panel.

## Compatibility

| | |
|---|---|
| Built against | `@opencode/plugin` 2.5.1 (native settings layout and searchable rows) |
| Target app | OpenCode Desktop 2.5.1 |

The `Files`, `Comments` and `ComposerFile` types are identical in
`@opencode/plugin` 2.2.5 and 2.5.1. The plugin does not depend on
`opencode-tab-layout` or Flat Review.

The project avatar and context menus use Desktop 2.5.1 theme selectors
(`project-avatar-*` and `menu-v2-*`). Check their appearance after updating Desktop.

## Limitations

- **Desktop coverage.** Automated tests check the source, bundle and plugin
  entry points. A full Desktop smoke test, with and without
  `opencode-tab-layout`, is still pending; see [Manual checks](#manual-checks).
- **Tab Layout shows each file as a header tab.** File tabs are host panel tabs,
  as upstream. `opencode-tab-layout` moves the host's tab strip into the session
  header, so every open file appears there next to Chat. Grouping them into one
  Editor tab needs an internal tab strip, which is not a small change.
- **File model root.** If the host's file model is not rooted at the session
  folder, the tree is hidden. The plugin does not translate paths.
- **Quick open truncation.** The host returns at most 200 matches. Exclusions
  apply after that, so a query can show fewer results; the rail then says how
  many matches the exclusions hid. Refine the query to see more.
- **Host-side ignores.** The tree shows what the host lists. Files the host
  never lists cannot be restored by clearing the exclusions.
- **Exclusions are local.** They affect this editor's tree, Browse, and file searches only.
  They do not hide changes in Flat Review or restrict agent tools.
- **Files with lone `CR` line breaks.** The editor converts them to `LF`
  (upstream behaviour), so a question's line numbers can differ from the file on
  disk.
- **A question can still go stale.** The plugin checks the file at attach time.
  If the file changes after that and before the agent reads it, the line
  numbers can point at other code.
- **Remote sessions** are not supported.
- 2 MB per file, measured in bytes including the encoding marker.

## Manual checks

Use OpenCode Desktop 2.5.1 for these checks:

- [ ] The panel loads; **Settings → Extensions → Plugins**
      shows `flattree-editor` active.
- [ ] Resize on both sides, toggle Flat, check the Flattree editor settings page and reopen the tree.
- [ ] Open two files, switch between them, check reveal and close both to restore Recent.
- [ ] Select text in a Source tab, switch to another file and return. Check
      that the editor has focus and the selection and scroll position are intact.
- [ ] Move focus to chat. Click the active file tab's label, then repeat on its
      padding. Both clicks should return focus to the editor at the previous cursor.
- [ ] Restore a session with an open Source tab while typing in chat. Check that
      typing stays in chat. Clicking the tab's close button must not focus that editor.
- [ ] With the editor panel closed, select text in chat and tap `Shift` twice.
      Check that Quick Open uses the selection and lists at most ten session files.
      Repeat with a selection in the editor. Check ↑/↓ and Enter, Esc, and
      Enter without a selected result. Only the selected result should open.
- [ ] Search for `*.java` in Quick Open, clear the field and press ↓. Select
      the query and check that the search runs again. Open ▼ above Recent and
      verify the same history. Check that the arrow stays centered in both fields.
- [ ] Switch sessions and verify that each has its own search history. Close
      and reopen a session and check that its history is empty.
- [ ] Type quickly in Quick Open, clear the field and open history. Check that
      the dialog keeps its size and position.
- [ ] Search `/src` in Quick Open and above Recent. Check that only folders are
      listed and that a selected folder opens in Browse. Paste an absolute path
      to a session file above Recent and press Enter; the file should open.
- [ ] Single-click a tree file (highlight only), then double-click it. Check Enter and Space too.
- [ ] Find Word wrap and Tree exclusions in Settings search. Verify row focus and scrolling.
- [ ] With Auto save off, edit a file, switch sessions and return. Check that the draft remains and disk is unchanged.
- [ ] A session in a parent folder and a session in a subfolder show their own
      roots only; a worktree session shows the worktree.
- [ ] Exclusions hide matching folders and files in the tree, Browse, and file searches.
      Open an excluded folder directly in Browse and check its visible children.
- [ ] A Java project shows `com.example.app` rows; `resources` stays a tree.
- [ ] Ask about lines in an unchanged file; the chip appears in the composer;
      two questions from two files send together; nothing sends by itself.
- [ ] Switching sessions with the question dialog open refuses the attach.
- [ ] Editing, autosave, conflict bar, Markdown preview and file tabs behave as
      upstream.
- [ ] The same steps with `opencode-tab-layout` in Tabbed mode: switch between
      Chat and the editor without losing dirty buffers.

## Development

```sh
npm ci
npm run typecheck
npm run lint         # ESLint, --max-warnings=0
npm run build        # gui-experimental.cjs at the package root
npm test             # builds, then runs every test
npm run test:fuzz    # property tests only; FUZZ_RUNS / FUZZ_SEED override
npm run test:coverage
```

Tests import TypeScript directly from `src/` and run with Node's built-in test
runner. The build in `npm test` and `npm run test:coverage` produces the GUI
bundle for the bundle and package checks. Automated checks do not need a
running Desktop app. Use **⋯ → Copy diagnostics** in Desktop to check its loaded
GUI version against `GUI_VERSION` in `src/gui.tsx`.

The same package layout supports installations from npm and from a local
checkout. OpenCode resolves the server entry point from `.` and the built
GUI from `./gui-experimental`.

| Module | Role |
|---|---|
| `src/gui.tsx` | panel, editor, tree rail, settings page, Ipc contract |
| `src/fs-core.ts` | the only filesystem access, main process only |
| `src/tree.ts` | tree rows, exclusion filter, compact chains |
| `src/glob.ts` | the glob matcher |
| `src/settings.ts` | tree settings: defaults and parsing |
| `src/question.ts` | selection to line range for code questions |
| `src/actions.ts`, `src/session-action.ts` | custom action configuration and execution, adapted from Flat Review |
| `src/file-icons.ts`, `build-icons.ts` | file icon lookup and embedded catalog, adapted from Flat Review |

[AGENTS.md](AGENTS.md) holds the rules the tests enforce.

## License

The file icon resolver and build integration are adapted from opencode-flat-review,
Copyright (c) 2026 Konstantin Yakimov. The embedded SVGs and associations are from
Material Icon Theme 5.41.0, Copyright (c) 2025 Material Extensions. Both are
distributed under the same MIT terms included in [LICENSE](LICENSE).

[MIT](LICENSE). The license retains JIAYUAN's notice for the original source
and includes notices for Konstantin Yakimov's changes and the bundled
Material Icon Theme assets.
