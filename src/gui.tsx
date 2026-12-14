import { readdir, stat } from "node:fs/promises";
import { spawn } from "node:child_process";
import {
  ErrorBoundary,
  For,
  Show,
  createEffect,
  createMemo,
  createSignal,
  onCleanup,
  onMount,
  on,
  type JSX,
} from "solid-js";
import { Schema } from "effect";
import {
  Command,
  Ipc,
  LinkHandler,
  MenuItem,
  Panel,
  Plugin,
  SettingsPage,
  Store,
  usePanel,
  type Link,
  type Files,
  type Dialogs,
  type MountedSession,
  type PanelFrame,
  type PanelTab,
  type Persisted,
  type SessionRef,
  type SessionScreen,
  type System,
  type Ui,
  type UiMenuEntry,
} from "@opencode/plugin/gui";
import {
  actionPaths,
  createEntry,
  deleteEntry,
  deletionIdentity,
  FsError,
  gitHead,
  gitChanges,
  gitRoot,
  inspectLinkTarget,
  isContained,
  isTextFile,
  readTextFile,
  resolvePath,
  samePath,
  writeTextFile,
  type GitChanges,
  type GitRoot,
  type LinkTarget,
  type ReadResult,
} from "./fs-core";
import { actionArgs, actionsFor, defaultActionsJSON, isFileAction, parseActionsJSON, shellCommand, type Action, type Target } from "./actions";
import { runSessionAction } from "./session-action";
import {
  canonicalPath,
  insideRoot,
  isAbsolutePath,
  isInsideRelative,
  relativeTo,
  sameDirectory,
} from "./paths";
import {
  basenameOf,
  fileLinkLocation,
  folderOf,
  isFileLink,
  isMarkdown,
  isTextPath,
  linkBase,
} from "./links";
import {
  LAUNCHER,
  EDITOR_TITLE,
  BROWSER,
  PLUGIN,
  editorIds,
  hasFiles,
  legacyFiles,
  launcherTab,
  keyFor,
  pathFromId,
  pickShown,
  tabId,
  tabKey,
  trackDraft,
  type Draft,
} from "./tabs";
import { explain, isExternalChange } from "./status";
import { fsCode } from "./codes";
import { formatReport } from "./report";
import { MAX_DISPLAY, counts, diffLines, gitLineMarks, toDisplay, visualGitMarks, type DiffLine, type GitMark } from "./diff";
import { findMatches, matchAt, matchIndexAt, replaceAll, stepMatch } from "./find";
import {
  commentToken,
  indentLines,
  outdentLines,
  toggleComment,
  detectIndentation,
  convertIndentation,
  type Indentation,
  type EditResult,
} from "./edit";
import { encodings, type Encoding } from "./encoding";
import { fileIcon } from "./file-icons";
import iconCatalog from "virtual:flattree-icons";
import {
  detectLanguage,
  highlight,
  type TokenKind,
} from "./highlight";

// One palette for the source view. The host may define its own syntax colours;
// these fallbacks are mid-tone so they read on a light and a dark panel alike.
const SYNTAX_COLOURS: Record<TokenKind, JSX.CSSProperties | undefined> = {
  plain: undefined,
  comment: { opacity: "0.6" },
  keyword: { color: "var(--color-syntax-keyword, #a15ce8)" },
  string: { color: "var(--color-syntax-string, #3f9142)" },
  number: { color: "var(--color-syntax-number, #b0741b)" },
  literal: { color: "var(--color-syntax-literal, #2b7fd4)" },
};
import {
  createRowMeasure,
  crumbTrail,
  delimiterFor,
  gutterText,
  isTablePath,
  lineOffsets,
  parseTable,
} from "./view";
import { parseRecent, pushRecent, rememberSearch, searchHistories, serializeRecent } from "./recent";
import { listenForDoubleShift, searchFolders, searchQuery, selectedText } from "./quick-open";
import { filterBrowseEntries, limitEntries, parentOf, readBrowseFolder, sortEntries, type Entry } from "./browse";
import {
  MAX_TREE_ROWS,
  ancestorsOf,
  revealStep,
  flattenTree,
  gitTreeMarks,
  folderOfTreePath,
  nextItem,
  pendingChainExpansions,
  sameTreePath,
  type TreeRow,
} from "./tree";
import { revealCommand } from "./reveal";
import {
  compileGlobs,
  fileMask,
  fileMatches,
  hasFileMask,
  globProblem,
  matchesAncestor,
  matchesSelfOrAncestor,
} from "./glob";
import {
  DEFAULT_TREE_SETTINGS,
  parseTreeSettings,
  patternLines,
  type TreeSettings,
} from "./settings";
import {
  composerSelection,
  lineSpanOf,
  linesOf,
  spanLabel,
  type LineSpan,
} from "./question";

// The startup log and Copy diagnostics report the same build marker.
const GUI_VERSION = "gui v51";
const EDITOR_ICON = "file-tree";
const GIT_BLUE = "var(--flattree-git-modified, light-dark(#2463b5, #82adff))";
const GIT_GREEN = "var(--flattree-git-added, light-dark(#1a7138, #71cf91))";
const GIT_REFRESH_DELAY = 400;
const EncodingSchema = Schema.Literals(encodings);

// The window cannot touch the filesystem, so every read and write crosses IPC.
// `write` takes the content the panel believes is on disk and refuses when it
// no longer matches: the agent edits these same files while the panel is open.
const Fs = Ipc.define({
  // Bumped when methods are added: the host keeps the contract registered under
  // an id across plugin reloads, so an old id would answer with the old methods.
  id: "flattree-editor.fs.v7",
  methods: {
    read: {
      input: Schema.Struct({ path: Schema.String, base: Schema.String, legacy: Schema.optional(Schema.Boolean) }),
      output: Schema.Struct({
        text: Schema.String,
        encoding: EncodingSchema,
        eol: Schema.String,
        bom: Schema.Boolean,
        mtimeMs: Schema.Number,
        size: Schema.Number,
      }),
    },
    write: {
      input: Schema.Struct({
        path: Schema.String,
        base: Schema.String,
        text: Schema.String,
        expected: Schema.String,
        original: EncodingSchema,
        encoding: EncodingSchema,
      }),
      output: Schema.Boolean,
    },
    forceWrite: {
      input: Schema.Struct({
        encoding: Schema.optional(EncodingSchema),
        original: Schema.optional(EncodingSchema),
        path: Schema.String,
        base: Schema.String,
        text: Schema.String,
      }),
      output: Schema.Boolean,
    },
    resolve: {
      input: Schema.Struct({ path: Schema.String, base: Schema.String }),
      output: Schema.String,
    },
    reveal: {
      input: Schema.Struct({ path: Schema.String, base: Schema.String }),
      output: Schema.Boolean,
    },
    list: {
      input: Schema.Struct({ path: Schema.String, base: Schema.String }),
      output: Schema.Struct({
        entries: Schema.Array(
          Schema.Struct({ name: Schema.String, dir: Schema.Boolean }),
        ),
        total: Schema.Number,
      }),
    },
    exists: {
      input: Schema.Struct({ path: Schema.String, base: Schema.String }),
      output: Schema.Boolean,
    },
    isText: {
      input: Schema.Struct({ path: Schema.String, base: Schema.String }),
      output: Schema.Boolean,
    },
    linkTarget: {
      input: Schema.Struct({ path: Schema.String, base: Schema.String, inspectText: Schema.optional(Schema.Boolean) }),
      output: Schema.NullOr(Schema.Struct({
        path: Schema.String,
        kind: Schema.Literals(["directory", "file", "preview"]),
      })),
    },
    sameFile: {
      input: Schema.Struct({ a: Schema.String, b: Schema.String }),
      output: Schema.Boolean,
    },
    contained: {
      input: Schema.Struct({ path: Schema.String, root: Schema.String }),
      output: Schema.Boolean,
    },
    gitRoot: {
      input: Schema.String,
      output: Schema.NullOr(Schema.Struct({ path: Schema.String, physical: Schema.String })),
    },
    gitChanges: {
      input: Schema.Struct({ root: Schema.String, scope: Schema.String }),
      output: Schema.NullOr(Schema.Struct({
        modified: Schema.Array(Schema.String),
        added: Schema.Array(Schema.String),
      })),
    },
    gitHead: {
      input: Schema.Struct({ root: Schema.String, path: Schema.String }),
      output: Schema.NullOr(Schema.String),
    },
  },
});

const Preferences = Schema.Struct({ actionsJSON: Schema.String });
const defaults = { actionsJSON: defaultActionsJSON };
const TreePosition = Schema.Struct({ folder: Schema.String });
type TreePositionStore = Persisted<typeof TreePosition.Type>;
const entryFields = { root: Schema.String, path: Schema.String, folder: Schema.Boolean };
const Actions = Ipc.define({
  id: "flattree-editor.actions.v3",
  methods: {
    create: { input: Schema.Struct({ ...entryFields, name: Schema.String }), output: Schema.String },
    inspect: { input: Schema.Struct(entryFields), output: Schema.String },
    remove: { input: Schema.Struct({ ...entryFields, expected: Schema.String }) },
    checkFolder: {
      input: Schema.Struct({ root: Schema.String, path: Schema.String }),
      output: Schema.Boolean,
    },
    prepare: {
      input: Schema.Struct({
        configuration: Schema.String, index: Schema.Number, root: Schema.String, path: Schema.String,
        folder: Schema.Boolean, prompt: Schema.String, message: Schema.String, description: Schema.String,
      }),
      output: Schema.String,
    },
  },
});

type ActionItem = { label: string; onSelect: () => void } | { type: "separator" };
type ActionMenu = (path: string, target: Target) => ActionItem[];

type FsClient = {
  read(input: { path: string; base: string; legacy?: boolean }): Promise<ReadResult>;
  write(input: {
    path: string;
    base: string;
    text: string;
    expected: string;
    original: Encoding;
    encoding: Encoding;
  }): Promise<boolean>;
  forceWrite(input: {
    encoding?: Encoding;
    original?: Encoding;
    path: string;
    base: string;
    text: string;
  }): Promise<boolean>;
  resolve(input: { path: string; base: string }): Promise<string>;
  reveal(input: { path: string; base: string }): Promise<boolean>;
  list(input: {
    path: string;
    base: string;
  }): Promise<{ entries: readonly Entry[]; total: number }>;
  exists(input: { path: string; base: string }): Promise<boolean>;
  isText(input: { path: string; base: string }): Promise<boolean>;
  linkTarget(input: { path: string; base: string; inspectText?: boolean }): Promise<LinkTarget | null>;
  sameFile(input: { a: string; b: string }): Promise<boolean>;
  contained(input: { path: string; root: string }): Promise<boolean>;
  gitRoot(directory: string): Promise<GitRoot | null>;
  gitChanges(input: { root: string; scope: string }): Promise<GitChanges | null>;
  gitHead(input: { root: string; path: string }): Promise<string | null>;
};

// Only drafts need to outlive their editor. Clean files are read again on open.
const drafts = new Map<string, Draft>();
const legacyPaths = legacyFiles();
type LineNavigation = { path: string; session: MountedSession; lines: LineSpan; focus: boolean };
const [tick, setTick] = createSignal(0);

function preference(name: string, fallback: boolean) {
  const key = `${PLUGIN}:${name}`;
  let initial = fallback;
  try {
    const stored = localStorage.getItem(key);
    if (stored === "true" || stored === "false") initial = stored === "true";
  } catch { /* Storage is optional. */ }
  const [value, set] = createSignal(initial);
  return [value, (next: boolean) => {
    set(next);
    try {
      localStorage.setItem(key, String(next));
    } catch { /* Keep the in-memory preference. */ }
  }] as const;
}

const [lineNumbers, setLineNumbers] = preference("lineNumbers", true);
const [wordWrap, setWordWrap] = preference("wordWrap", false);
const [autoSave, setAutoSave] = preference("autoSave", true);
const [flat, setFlat] = preference("flat", true);
const [showExcluded, setShowExcluded] = preference("showExcluded", false);
const [left, setLeft] = preference("treeLeft", false);
const [useTabs, setUseTabs] = preference("useTabs", false);
const widthKey = `${PLUGIN}:tabWidth`;
const widths = Array.from({ length: 8 }, (_, i) => String(i + 1));
function readWidth() {
  try {
    const value = localStorage.getItem(widthKey);
    if (value && widths.includes(value)) return value;
  } catch { /* Storage is optional. */ }
  return "4";
}
const [tabWidth, setTabWidth] = createSignal(readWidth());
const [light, setLight] = createSignal(false);
function FileIcon(props: { path: string }) {
  return <img width={16} height={16} alt="" style={{ "flex-shrink": "0" }} src={fileIcon(props.path, iconCatalog, light())} />;
}

// The launcher's recent list. Stored in the window so it survives restarts.
const RECENT_KEY = "flattree-editor:recent";

// The tree's exclusion and compaction rules, stored like the recent list.
const TREE_SETTINGS_KEY = "flattree-editor:tree";

function readTreeSettings() {
  try {
    return parseTreeSettings(localStorage.getItem(TREE_SETTINGS_KEY));
  } catch {
    return parseTreeSettings(null);
  }
}

const [treeSettings, setTreeSettings] = createSignal<TreeSettings>(
  readTreeSettings(),
);

function saveTreeSettings(next: TreeSettings) {
  // Round-trip through the parser so the live value is exactly what is stored.
  const text = JSON.stringify(next);
  setTreeSettings(parseTreeSettings(text));
  try {
    localStorage.setItem(TREE_SETTINGS_KEY, text);
  } catch {
    // A blocked or full storage keeps the rules for this session only.
  }
}

function readRecent() {
  try {
    return parseRecent(localStorage.getItem(RECENT_KEY));
  } catch {
    return [];
  }
}

const [recent, setRecent] = createSignal<string[]>(readRecent());

function rememberRecent(path: string) {
  const next = pushRecent(recent(), path);
  setRecent(next);
  try {
    localStorage.setItem(RECENT_KEY, serializeRecent(next));
  } catch {
    // A blocked or full storage keeps the list for this session only.
  }
}

function forgetRecent() {
  setRecent([]);
  try {
    localStorage.removeItem(RECENT_KEY);
  } catch {
    // Nothing to clear.
  }
}

// The folder the single Browse tab shows; navigating inside it does not add tabs.
type BrowseRequest = { path: string };
const [browsePaths, setBrowsePaths] = createSignal<ReadonlyMap<string, {
  path: string;
  request?: BrowseRequest;
}>>(new Map());

function browseKey(session: MountedSession) {
  return `${session.key}\n${session.directory}`;
}

function browsePath(session: MountedSession) {
  return browsePaths().get(browseKey(session))?.path ?? session.directory;
}

function setBrowsePath(session: MountedSession, path: string, request?: BrowseRequest) {
  const key = browseKey(session);
  setBrowsePaths((paths) => {
    const current = paths.get(key);
    if (!request && current?.path === path) return paths;
    return new Map(paths).set(key, { path, request: request ?? current?.request });
  });
}

// Fallbacks for a host that predates the shared panel sidebar.
const [railFallbackOpen, setRailFallbackOpen] = createSignal(true);
const [railFallbackWidth, setRailFallbackWidth] = createSignal(240);

function bump() {
  setTick((value) => value + 1);
}

function activeExclusions() {
  return compileGlobs(showExcluded() ? [] : treeSettings().exclude);
}

function createGitDecorations(session: MountedSession, fs: FsClient, visible: () => boolean) {
  const [marked, setMarked] = createSignal({ modified: new Set<string>(), added: new Set<string>() });
  const [headVersion, updateHead] = createSignal(0);
  const directories = new Map<string, Promise<GitRoot | null>>();
  const repositories = new Map<string, {
    aliases: Set<string>;
    changes: GitChanges;
    timer?: ReturnType<typeof setTimeout>;
    running?: boolean;
    again?: boolean;
  }>();
  let disposed = false;
  let headTimer: ReturnType<typeof setTimeout> | undefined;

  function schedule(root: string) {
    const state = repositories.get(root);
    if (!state || !visible() || disposed) return;
    if (state.running) {
      state.again = true;
      return;
    }
    if (state.timer) return;
    state.timer = setTimeout(() => {
      state.timer = undefined;
      if (!visible()) return;
      state.running = true;
      void fs.gitChanges({ root, scope: session.directory }).then((changes) => {
        if (disposed || changes === null) return;
        state.changes = changes;
        const states = [...repositories.values()];
        setMarked({
          modified: gitTreeMarks(states.flatMap(({ changes }) => changes.modified)),
          added: new Set(states.flatMap(({ changes }) => changes.added)),
        });
      }).catch(() => undefined).finally(() => {
        state.running = false;
        if (!state.again) return;
        state.again = false;
        schedule(root);
      });
    }, GIT_REFRESH_DELAY);
  }

  function discover(directory: string) {
    let pending = directories.get(directory);
    if (!pending) {
      pending = fs.gitRoot(directory).then((root) => {
        if (disposed || !root) return null;
        const physical = canonicalPath(root.physical, "");
        const path = canonicalPath(root.path, "");
        if (sameDirectory(session.directory, directory) || insideRoot(session.directory, directory)) {
          const known = repositories.get(physical);
          if (known) known.aliases.add(path);
          else {
            repositories.set(physical, { aliases: new Set([physical, path]), changes: { modified: [], added: [] } });
            schedule(physical);
          }
        }
        return { physical, path };
      }).catch(() => null);
      directories.set(directory, pending);
    }
    return pending;
  }

  function repositoryFor(path: string) {
    let nearest: { physical: string; alias: string } | undefined;
    for (const [physical, { aliases }] of repositories) {
      for (const alias of aliases) {
        if (alias.length > (nearest?.alias.length ?? 0) && (sameDirectory(alias, path) || insideRoot(alias, path))) {
          nearest = { physical, alias };
        }
      }
    }
    return nearest;
  }

  function refresh(path?: string) {
    if (!visible() || disposed) return;
    if (path) {
      const repository = repositoryFor(path);
      if (repository) schedule(repository.physical);
      else void directories.get(parentOf(path))?.then((root) => {
        if (root) schedule(root.physical);
      });
      return;
    }
    for (const root of repositories.keys()) schedule(root);
    clearTimeout(headTimer);
    headTimer = undefined;
    updateHead((value) => value + 1);
  }

  async function readHead(path: string) {
    const root = await discover(parentOf(path));
    if (disposed || !root) return null;
    return fs.gitHead({ root: root.physical, path }).catch(() => null);
  }

  createEffect(on(() => visible() ? session.server.client : undefined, (client) => {
    if (!client) return;
    refresh();
    const controller = new AbortController();
    onCleanup(() => controller.abort());
    void (async () => {
      for await (const event of client.event.subscribe({
        types: ["filesystem.changed", "vcs.branch.updated"],
        signal: controller.signal,
      })) {
        if (controller.signal.aborted) break;
        if (event.type !== "filesystem.changed" && event.type !== "vcs.branch.updated") continue;
        const directory = event.location?.directory;
        const file = event.type === "filesystem.changed" ? event.data.file : directory;
        if (!file || (!isAbsolutePath(file) && !directory)) continue;
        const path = canonicalPath(file, directory ?? "");
        const repository = repositoryFor(path);
        if (!repository) continue;
        schedule(repository.physical);
        const relative = insideRoot(repository.alias, path);
        if (!headTimer && (event.type === "vcs.branch.updated" || relative === ".git" || relative?.startsWith(".git/"))) {
          headTimer = setTimeout(() => {
            headTimer = undefined;
            updateHead((value) => value + 1);
          }, GIT_REFRESH_DELAY);
        }
      }
    })().catch(() => { /* Refresh and focus still work if the live stream closes. */ });
  }));
  const focus = () => refresh();
  window.addEventListener("focus", focus);
  onCleanup(() => {
    disposed = true;
    window.removeEventListener("focus", focus);
    for (const state of repositories.values()) clearTimeout(state.timer);
    clearTimeout(headTimer);
  });
  function color(path: string, chain?: readonly string[]) {
    const { modified, added } = marked();
    if (chain) return chain.some((dir) => modified.has(dir)) ? GIT_BLUE : undefined;
    if (added.has(path)) return GIT_GREEN;
    return modified.has(path) ? GIT_BLUE : undefined;
  }
  return { color, discover, headVersion, readHead, refresh };
}

function Browser(props: {
  root: string;
  git: ReturnType<typeof createGitDecorations>;
  actions: ActionMenu;
  visible: () => boolean;
  revision: () => number;
  fs: FsClient;
  ui: Ui;
  start: () => string;
  navigation: () => BrowseRequest | undefined;
  updatePath: (path: string) => void;
  open: (path: string) => void;
  dialogs: Dialogs;
}) {
  // The initial folder is a snapshot; every later move goes through read().
  // eslint-disable-next-line solid/reactivity -- initialization, not a tracked read
  const [cwd, setCwd] = createSignal(props.start());
  const { Popup, pressActions, showActions, closeActions } = createRowMenu(
    () => props.visible(), (path, target) => props.actions(path, target),
  );
  const [entries, setEntries] = createSignal<readonly Entry[]>([]);
  const exclusions = createMemo(activeExclusions);
  const visibleEntries = createMemo(() => filterBrowseEntries(entries(), props.root, cwd(), exclusions()));
  const [total, setTotal] = createSignal(0);
  const [status, setStatus] = createSignal("");
  const [busy, setBusy] = createSignal(false);
  let seq = 0;
  let pending: string | undefined;

  /** Create an empty file in the folder being browsed and open it. */
  function newFile() {
    props.dialogs.open((dialog) => {
      const [name, setName] = createSignal("");
      const [message, setMessage] = createSignal("");
      const create = async () => {
        const value = name().trim();
        if (!value) {
          setMessage("Enter a file name.");
          return;
        }
        try {
          const absolute = await props.fs.resolve({
            path: value,
            base: cwd(),
          });
          // Creating over an existing file would truncate it.
          if (await props.fs.exists({ path: absolute, base: cwd() })) {
            setMessage("That file already exists. Choose another name.");
            return;
          }
          await props.fs.forceWrite({ path: absolute, base: cwd(), text: "" });
          props.git.refresh(absolute);
          dialog.close();
          props.open(absolute);
          // The listing is a snapshot; show the new file in it too.
          void read(pending ?? cwd(), true);
        } catch (error) {
          setMessage(`Could not create it: ${explain(error)}`);
        }
      };

      return (
        <props.ui.Dialog
          title="New file"
          description={`Created in ${cwd() || "the workspace"}.`}
          footer={
            <>
              <props.ui.Button onClick={() => dialog.close()}>
                Cancel
              </props.ui.Button>
              <props.ui.Button
                variant="contrast"
                onClick={() => void create()}
              >
                Create
              </props.ui.Button>
            </>
          }
        >
          <props.ui.TextInput
            label="File name"
            value={name()}
            onInput={setName}
            placeholder="notes.md"
            onSubmit={() => void create()}
            autofocus
          />
          <Show when={message()}>
            <div style={{ "font-size": "11.5px", opacity: "0.7" }}>
              {message()}
            </div>
          </Show>
        </props.ui.Dialog>
      );
    });
  }

  async function read(dir: string, recover = false) {
    closeActions();
    const run = ++seq;
    pending = dir;
    setBusy(true);
    const current = () => run === seq;
    const root = props.root;
    const fs = props.fs;
    try {
      const recoveryRoot = sameDirectory(root, dir) || insideRoot(root, dir) ? root : "";
      const result = await readBrowseFolder(dir, (path) => fs.list({ path, base: "" }),
        current, recover ? recoveryRoot : undefined);
      if (!result || !current()) return;
      setEntries(result.entries);
      setTotal(result.total);
      setCwd(result.dir);
      props.updatePath(result.dir);
      if (sameDirectory(root, result.dir) || insideRoot(root, result.dir)) {
        void props.git.discover(result.dir);
      }
      setStatus("");
    } catch (error) {
      if (run !== seq) return;
      setEntries([]);
      setTotal(0);
      setStatus(explain(error));
    } finally {
      if (current()) {
        pending = undefined;
        setBusy(false);
      }
    }
  }

  function go(dir: string) {
    if (!dir) return;
    void read(dir);
  }

  createEffect(on(() => props.revision(), () => void read(pending ?? cwd(), true)));
  const navigation = createMemo(() => props.navigation());
  createEffect(on(navigation, (request) => {
    if (request && request.path !== (pending ?? cwd())) void read(request.path);
  }, { defer: true }));
  onCleanup(() => { seq++; });

  return (
    <div
      style={{
        display: "flex",
        "flex-direction": "column",
        height: "100%",
        "box-sizing": "border-box",
      }}
    >
      <div
        style={{
          display: "flex",
          gap: "4px",
          "align-items": "center",
          padding: "4px 8px",
          "border-bottom":
            "1px solid color-mix(in srgb, currentColor 12%, transparent)",
          overflow: "hidden",
          "white-space": "nowrap",
        }}
      >
        <props.ui.IconButton
          icon="arrow-up"
          label="Parent folder"
          size="small"
          disabled={!parentOf(cwd())}
          onClick={() => go(parentOf(cwd()))}
        />
        <For each={crumbTrail(cwd())}>
          {(crumb, index) => (
            <>
              <Show when={index() > 0}>
                <span style={{ opacity: "0.3" }}>›</span>
              </Show>
              <props.ui.Button
                size="small"
                variant="ghost-muted"
                onClick={() => go(crumb.path)}
              >
                {crumb.name}
              </props.ui.Button>
            </>
          )}
        </For>
        <span style={{ flex: "1" }} />
        <props.ui.IconButton
          icon="plus"
          label="New file here"
          size="small"
          onClick={newFile}
        />
        <Show when={busy()}>
          <props.ui.Loader size="small" />
        </Show>
      </div>

      <div
        style={{
          flex: "1",
          "min-height": "0",
          "overflow-y": "auto",
          padding: "4px",
        }}
      >
        <Popup />
        <For each={visibleEntries()}>
          {(entry) => {
            const target = () => canonicalPath(entry.name, cwd());
            const gitColor = () => {
              const path = insideRoot(props.root, target());
              return path ? props.git.color(path, entry.dir ? [path] : undefined) : undefined;
            };
            const kind = entry.dir ? "folder" : "file";
            return (
              <button type="button" class="flattree-row"
                on:mousedown={(event) => pressActions(event, target(), kind)}
                on:contextmenu={(event) => showActions(event, target(), kind)}
                onClick={(event) => {
                  if (secondaryClick(event)) return;
                  if (entry.dir) go(target());
                  else props.open(target());
                }}
              >
                <span
                  style={{
                    display: "flex",
                    gap: "8px",
                    width: "100%",
                    "min-width": "0",
                    "align-items": "center",
                    "text-align": "left",
                  }}
                >
                  <span
                    style={{
                      display: "flex",
                      // Folders read as amber, files stay neutral: the usual
                      // file-tree colour code, without inventing a palette.
                      color: entry.dir
                        ? "var(--color-folder, #d9a441)"
                        : undefined,
                      opacity: entry.dir ? undefined : "0.65",
                    }}
                  >
                    {entry.dir ? <props.ui.Icon name="folder" size="small" /> : <FileIcon path={entry.name} />}
                  </span>
                  <span
                    style={{
                      overflow: "hidden",
                      "text-overflow": "ellipsis",
                      "white-space": "nowrap",
                      color: gitColor(),
                      "font-weight": entry.dir ? "600" : undefined,
                    }}
                  >
                    {entry.name}
                  </span>
                </span>
              </button>
            );
          }}
        </For>
        <Show when={entries().length > 0 && entries().length < total()}>
          <div
            style={{
              padding: "6px 10px",
              "font-size": "11.5px",
              opacity: "0.6",
            }}
          >
            Showing {visibleEntries().length} visible entries. Loaded the first {entries().length} of {total()}.
          </div>
        </Show>
        <Show when={visibleEntries().length === 0}>
          <div style={{ padding: "10px", "font-size": "12px", opacity: "0.6" }}>
            {busy()
              ? "Loading…"
              : status()
                ? `Could not read this folder: ${status()}`
                : entries().length ? "All listed entries are excluded." : "This folder is empty."}
          </div>
        </Show>
      </div>

      <Show when={status()}>
        <div
          style={{
            padding: "4px 10px",
            "font-size": "11.5px",
            opacity: "0.6",
            "border-top":
              "1px solid color-mix(in srgb, currentColor 10%, transparent)",
          }}
        >
          {status()}
        </div>
      </Show>
    </div>
  );
}

/**
 * The facts a bug report needs and a screenshot cannot carry. `GUI_VERSION` and
 * the contract id say whether the report is about a build that already has the
 * fix; the status line is where the actual error message ends up.
 */
function buildReport(
  facts: Record<string, string | number | boolean>,
): string {
  return formatReport({
    version: GUI_VERSION,
    contract: Fs.id,
    platform: navigator.platform || "",
    userAgent: navigator.userAgent,
    facts,
  });
}

/**
 * What a code question needs from the panel: the screen whose comments and
 * composer take it, and a check that the chat still shows the session the
 * question was asked in.
 */
type QuestionHost = {
  /** The session screen that owns this panel; its composer follows the route. */
  screen: SessionScreen;
  /** The session this panel shows now. */
  session: () => MountedSession;
  /** Whether the routed session and screen are still the ones with this key. */
  routed: (key: string) => boolean;
};

const SEARCH_LIMIT = 200;

function createFileSearch(model: () => Files, query: () => string, session?: () => MountedSession) {
  const [found, setFound] = createSignal<readonly string[]>([]);
  const [searching, setSearching] = createSignal(false);
  const [searchError, setSearchError] = createSignal("");
  const [highlight, setHighlight] = createSignal<string>();
  let completed = "";
  const exclusions = createMemo(activeExclusions);
  const search = createMemo(() => {
    const typed = query();
    if (!typed) return undefined;
    return session ? searchQuery(typed, session().directory) : { typed, folders: false, text: typed };
  });
  const folders = () => !!search()?.folders;
  const text = () => search()?.text ?? "";
  const mask = createMemo(() => session ? fileMask(text()) : undefined);
  const results = createMemo(() => fileMatches(found(), text(), exclusions(), mask()));
  const picked = () => {
    const value = highlight();
    return value && results().includes(value) ? value : results()[0];
  };

  createEffect(() => {
    const input = search();
    setFound([]);
    setHighlight(undefined);
    setSearchError("");
    setSearching(!!input);
    if (!input) return;
    const needle = mask()?.query ?? text();
    const directorySession = folders() ? session?.() : undefined;
    const file = model();
    const request = new AbortController();
    const timer = setTimeout(() => {
      const pending = directorySession
        ? searchFolders(directorySession, needle, SEARCH_LIMIT, request.signal)
        : file.search(needle, { kind: "file", limit: SEARCH_LIMIT, signal: request.signal });
      void pending
        .then((paths) => {
          if (request.signal.aborted) return;
          completed = input.typed;
          setFound(paths);
        })
        .catch((error) => { if (!request.signal.aborted) setSearchError(explain(error)); })
        .finally(() => { if (!request.signal.aborted) setSearching(false); });
    }, 120);
    onCleanup(() => {
      clearTimeout(timer);
      request.abort();
    });
  });
  function takeCompleted() {
    const text = completed;
    completed = "";
    return text;
  }
  return { found, results, searching, searchError, highlight, setHighlight, picked, exclusions, takeCompleted, folders, search };
}

function PathSearch(props: {
  ui: Ui;
  history: string[];
  file: Files;
  session: MountedSession;
  browse: (path: string) => void;
  fs: FsClient;
  value: string;
  change: (value: string) => void;
  submit: () => void;
  open: (path: string) => void;
  dialog?: { close: () => void; resolve: (absolute: string) => Promise<string> };
}) {
  const [shown, setShown] = createSignal(false);
  const [historyOpen, setHistoryOpen] = createSignal(false);
  const [error, setError] = createSignal("");
  const query = () => shown() && !historyOpen() && sameDirectory(props.file.root, props.session.directory)
    ? props.value.trim() : "";
  const { results, searching, searchError, highlight, setHighlight, exclusions, found, takeCompleted, folders, search } =
    createFileSearch(() => props.file, query, () => props.session);
  const options = createMemo(() => historyOpen() ? props.history : results().slice(0, 10));
  const expanded = () => historyOpen() || !!search();
  const message = () => {
    if (historyOpen()) return options().length ? "" : "No recent searches.";
    if (error() || searchError()) return error() || searchError();
    if (searching()) return "Searching…";
    if (found().length >= SEARCH_LIMIT || results().length > options().length) return "More results possible. Refine your search.";
    if (options().length) return "";
    return props.dialog || folders() || hasFileMask(props.value) ? "No matches." : "No matches. Enter opens the typed path.";
  };
  const selected = () => options().indexOf(highlight() ?? "");
  const listId = `flattree-${crypto.randomUUID()}`;
  let list: HTMLDivElement | undefined;
  let input: HTMLInputElement | undefined;
  onMount(() => {
    if (!props.dialog) return;
    setShown(true);
    const frame = requestAnimationFrame(() => {
      input?.focus();
      input?.select();
    });
    onCleanup(() => cancelAnimationFrame(frame));
  });
  let generation = 0;
  onCleanup(dismiss);

  function remember() {
    const completed = takeCompleted();
    rememberSearch(props.history, search()?.typed ?? completed);
  }

  function dismiss() {
    generation++;
    remember();
    setShown(false);
    setHistoryOpen(false);
    setHighlight(undefined);
  }

  function showHistory() {
    generation++;
    remember();
    input?.focus();
    setShown(true);
    setHistoryOpen(true);
    setHighlight(undefined);
  }

  async function choose(path: string) {
    const run = ++generation;
    if (historyOpen()) {
      setError("");
      props.change(path);
      setHistoryOpen(false);
      rememberSearch(props.history, path);
      setHighlight(undefined);
      input?.focus();
      input?.select();
      return;
    }
    const root = props.session.directory;
    const visit = props.session.visit;
    const folder = folders();
    const absolute = canonicalPath(path, root);
    const contained = (candidate: string) => props.fs.contained({ path: candidate, root }).catch(() => false);
    const inside = await contained(absolute);
    if (run !== generation) return;
    if (folder) {
      const entry = inside && await props.fs.linkTarget({ path: absolute, base: root }).catch(() => null);
      if (run !== generation || props.session.visit !== visit || !folders() ||
          !options().includes(path) || !sameDirectory(props.session.directory, root)) return;
      if (!entry || entry.kind !== "directory") {
        setError("Cannot open this folder inside the session.");
        return;
      }
      dismiss();
      props.browse(absolute);
      return;
    }
    const target = props.dialog && inside ? await props.dialog.resolve(absolute).catch(() => undefined) : absolute;
    const allowed = inside && target && (target === absolute || (insideRoot(root, target) && await contained(target)));
    if (run !== generation || !query() || !options().includes(path) || matchesSelfOrAncestor(exclusions(), path)) return;
    if (!allowed) {
      setError("Cannot open this file inside the session folder.");
      return;
    }
    dismiss();
    props.open(props.dialog ? target : path);
  }

  return (
    <div style={{ flex: "1", "min-width": "0", position: "relative" }}>
      <style>{`
        .flattree-path-search:focus {
          outline: none !important;
          box-shadow: none !important;
          border-color: color-mix(in srgb, currentColor 65%, transparent) !important;
        }
      `}</style>
      <div style={{ position: "relative" }}>
      <input
        class="flattree-path-search"
        ref={(element) => (input = element)}
        role="combobox" aria-label={folders() ? "Search folders" : props.dialog ? "Search files" : "File path"} aria-autocomplete="list"
        aria-expanded={expanded()} aria-controls={expanded() ? listId : undefined}
        aria-activedescendant={selected() >= 0 ? `${listId}-${selected()}` : undefined}
        placeholder={props.dialog ? "File name or path, / for folders…" : "Search files, / for folders, or enter a path…"} spellcheck={false} autocomplete="off"
        style={{
          width: "100%", "box-sizing": "border-box", padding: "5px 32px 5px 8px",
          border: "1px solid color-mix(in srgb, currentColor 20%, transparent)", "border-radius": "6px",
          background: "transparent", color: "inherit", font: "inherit",
        }}
        value={props.value}
        onInput={(event) => {
          generation++;
          setError("");
          const value = event.currentTarget.value;
          if (!value.trim()) rememberSearch(props.history, takeCompleted());
          props.change(value);
          setHistoryOpen(false);
          setShown(true);
        }}
        onFocus={() => setShown(true)}
        onBlur={dismiss}
        onKeyDown={(event) => {
          if (event.isComposing) return;
          if (event.key === "Escape" && shown()) {
            event.preventDefault();
            event.stopPropagation();
            dismiss();
            props.dialog?.close();
          } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
            event.preventDefault();
            if (!props.value.trim() && !historyOpen() && event.key === "ArrowDown") showHistory();
            setShown(true);
            setHighlight(nextItem(options(), highlight(), event.key === "ArrowDown" ? 1 : -1));
            list?.children[selected()]?.scrollIntoView({ block: "nearest" });
          } else if (event.key === "Enter") {
            event.preventDefault();
            if (props.dialog) event.stopPropagation();
            // Only an explicit keyboard selection overrides the typed path.
            const path = options()[selected()];
            if (expanded() && path) void choose(path);
            else {
              const submit = props.dialog || (!historyOpen() && !folders() && !hasFileMask(props.value));
              dismiss();
              if (submit) props.submit();
            }
          }
        }}
      />
      <button type="button" aria-label="Recent searches" title="Recent searches" aria-expanded={historyOpen()}
        onMouseDown={(event) => event.preventDefault()}
        onClick={() => historyOpen() ? setHistoryOpen(false) : showHistory()}
        style={{ position: "absolute", right: "3px", top: "0", bottom: "0", width: "26px", display: "grid",
          "place-items": "center", padding: "0", color: "inherit", background: "transparent", border: "none", cursor: "pointer" }}>
        <props.ui.Icon name="fill-triangle-down" size="small" />
      </button>
      </div>
      {/* Keep the centered dialog fixed across empty, loading, history and result states. */}
      <div style={props.dialog ? { height: "min(438px, 52vh)", overflow: "auto" } : undefined}>
      <Show when={expanded()}>
        <div style={{ position: props.dialog ? "static" : "absolute", top: "100%", left: "0", right: "0", "z-index": "5", padding: "4px", "border-radius": "8px", background: "var(--background-stronger, Canvas)", color: "var(--text-base, CanvasText)", "box-shadow": props.dialog ? "none" : "0 4px 18px #0003", "font-size": "12px" }}>
          <div id={listId} role="listbox" aria-label={historyOpen() ? "Recent searches" : folders() ? "Session folders" : "Session files"} ref={(el) => (list = el)}
            style={{ "max-height": props.dialog ? "min(410px, 52vh - 28px)" : "min(320px, 45vh)", overflow: "auto", "line-height": "15px" }}>
            <For each={options()}>{(path, index) => (
              <div role="option" id={`${listId}-${index()}`} aria-selected={highlight() === path}
                title={path} onMouseDown={(event) => event.preventDefault()}
                onClick={() => void choose(path)}
                style={{ cursor: "pointer", padding: "5px 8px", "border-radius": "5px", background: highlight() === path ? "color-mix(in srgb, currentColor 12%, transparent)" : undefined }}>
                <Show when={!historyOpen()} fallback={<span style={{ "overflow-wrap": "anywhere" }}>{path}</span>}>
                  <span style={{ display: "flex", gap: "6px" }}>
                    <Show when={folders()} fallback={<FileIcon path={path} />}><props.ui.Icon name="folder" size="small" /></Show>
                    <strong>{basenameOf(path)}</strong>
                  </span>
                  <div style={{ opacity: "0.65", "overflow-wrap": "anywhere" }}>{folderOfTreePath(path) || "."}</div>
                </Show>
              </div>
            )}</For>
          </div>
          <div role="status">{message()}</div>
        </div>
      </Show>
      </div>
    </div>
  );
}

function Editor(props: {
  history: string[];
  actions: ActionMenu;
  fs: FsClient;
  git: ReturnType<typeof createGitDecorations>;
  visible: () => boolean;
  base: () => string;
  path: string;
  registerFocus: (field: HTMLTextAreaElement) => void;
  lineNavigation: () => LineNavigation | undefined;
  didNavigate: (target: LineNavigation) => void;
  open: (path: string, afterOpen?: () => void) => void;
  browseFolder: (path: string) => void;
  ui: Ui;
  system: System;
  dialogs: Dialogs;
  /** Close this tab, for an action that moved the buffer elsewhere. */
  discard: () => void;
  /** Where questions about the selected lines go. */
  question: QuestionHost;
}) {
  // This component is mounted once per tab and `props.path` is that tab's
  // identity, so these reads initialize the signals for this mount. A different
  // path arrives as a different tab, not as a changed prop.
  /* eslint-disable solid/reactivity -- per-tab initialization */
  const launcher = !props.path;
  const draft = trackDraft(drafts, props.path);

  const [pathInput, setPathInput] = createSignal(props.path);
  const [text, setText] = createSignal("");
  const [status, setStatus] = createSignal("");
  const [busy, setBusy] = createSignal(false);
  const [dirty, setDirty] = createSignal(false);
  const [loaded, setLoaded] = createSignal(false);
  const [legacyRetry, setLegacyRetry] = createSignal(false);
  const [encoding, setEncoding] = createSignal<Encoding>("UTF-8");
  const [indentation, setIndentation] = createSignal<Indentation>();
  const mode = () => indentation() ?? (useTabs() ? "tabs" : "spaces");
  const unit = () => mode() === "tabs" ? "\t" : " ".repeat(Number(tabWidth()));
  let original: Encoding = "UTF-8";
  const [conflict, setConflict] = createSignal(false);
  // The diff currently on screen, if any: the disk version against the buffer.
  const [compare, setCompare] = createSignal<{
    rows: DiffLine[];
    added: number;
    removed: number;
  } | null>(null);
  const [findOpen, setFindOpen] = createSignal(false);
  const [findQuery, setFindQuery] = createSignal("");
  const [findReplace, setFindReplace] = createSignal("");
  const [findCase, setFindCase] = createSignal(false);
  const [findAt, setFindAt] = createSignal(0);
  // A path that was opened but does not exist: offered as a file to create.
  const [missing, setMissing] = createSignal<string | null>(null);
  // While an input method composes, the textarea must show its own text.
  const [composing, setComposing] = createSignal(false);
  let findInput: HTMLInputElement | undefined;
  let paint: HTMLPreElement | undefined;
  const [view, setView] = createSignal<"source" | "preview" | "table">(
    isTablePath(props.path)
      ? "table"
      : isMarkdown(props.path)
        ? "preview"
        : "source",
  );
  /* eslint-enable solid/reactivity */

  const autosaveMs = 900;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let saving = false;
  let queued = false;
  let version = 0;
  let fileSeq = 0;
  let baseline = "";
  let history: string[] = [""];
  let historyIndex = 0;
  let lastChangeAt = 0;

  const stamp = () =>
    new Date().toLocaleTimeString(undefined, {
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hour12: false,
    });

  function cancelAutosave() {
    clearTimeout(timer);
    timer = undefined;
  }

  function scheduleAutosave() {
    cancelAutosave();
    // A conflict is a decision for the user, not something to retry on a timer.
    if (!dirty() || conflict()) return;
    if (!autoSave()) return;
    timer = setTimeout(() => { if (autoSave() && draft.current()) void save(true); }, autosaveMs);
  }

  function persist() {
    if (!props.path) return;
    const next = text();
    const nextDirty = next !== baseline || encoding() !== original;
    const previous = drafts.get(props.path);
    if (nextDirty) {
      draft.set({ text: next, baseline, encoding: encoding(), original, indentation: indentation() });
    } else {
      if (!draft.current()) return;
      legacyPaths.remember(props.path, original);
      draft.set(undefined);
    }
    if (!!previous !== nextDirty) bump();
  }

  function resetHistory(value: string) {
    history = [value];
    historyIndex = 0;
    lastChangeAt = 0;
  }

  function recordHistory(value: string, big: boolean) {
    const now = Date.now();
    const coalesce =
      !big && now - lastChangeAt < 500 && historyIndex === history.length - 1;

    if (coalesce) {
      history[historyIndex] = value;
    } else {
      history = history.slice(0, historyIndex + 1);
      history.push(value);
      historyIndex = history.length - 1;
      if (history.length > 100) {
        history.shift();
        historyIndex -= 1;
      }
    }

    lastChangeAt = now;
  }

  function applyHistory(value: string) {
    version += 1;
    setText(value);
    lastChangeAt = 0;
    const changed = value !== baseline || encoding() !== original;
    setDirty(changed);
    setStatus(changed ? "Unsaved changes…" : "Saved state");
    persist();
    if (changed) scheduleAutosave();
  }

  function undo() {
    if (historyIndex <= 0) return;
    historyIndex -= 1;
    applyHistory(history[historyIndex] ?? "");
  }

  function redo() {
    if (historyIndex >= history.length - 1) return;
    historyIndex += 1;
    applyHistory(history[historyIndex] ?? "");
  }

  function edit(value: string) {
    if (!loaded()) return;
    if (value === text()) return;
    const big = Math.abs(value.length - text().length) > 20;
    version += 1;
    setText(value);
    recordHistory(value, big);
    setDirty(value !== baseline || encoding() !== original);
    setStatus("Unsaved changes…");
    persist();
    scheduleAutosave();
  }

  function changeEncoding(next: Encoding) {
    if (!loaded() || busy() || next === encoding()) return;
    version++;
    setEncoding(next);
    const changed = text() !== baseline || next !== original;
    setDirty(changed);
    persist();
    setStatus(changed ? `Save as ${next} on next write` : "Saved state");
    scheduleAutosave();
  }

  function changeIndent(next: Indentation, convert = false) {
    setIndentation(next);
    if (convert) {
      lastChangeAt = 0;
      edit(convertIndentation(text(), next, Number(tabWidth())));
      lastChangeAt = 0;
    }
    persist();
  }

  // Closing a manual-save editor must not write a draft.
  async function flushCurrent() {
    const target = props.path;
    const content = text();
    if (!autoSave() || saving || !target || !dirty() || !loaded() || !draft.current()) return;
    // Never flush an empty buffer over a file that had content.
    if (content.length === 0 && baseline.length > 0) return;
    // An unresolved conflict stays unresolved; the user decides.
    if (conflict()) return;

    cancelAutosave();
    try {
      const output = encoding();
      await props.fs.write({
        encoding: output, original,
        path: target,
        base: props.base(),
        text: content,
        expected: baseline,
      });
      props.git.refresh(target);
      if (!draft.current()) return;
      baseline = content;
      original = output;
      if (text() === content && encoding() === output) setDirty(false);
      persist();
    } catch (error) {
      if (isExternalChange(error)) {
        setConflict(true);
        setStatus("The file changed on disk. Reload or Overwrite.");
        return;
      }
      // A failed flush must not block opening another file.
    }
  }

  async function load(target = props.path, base = props.base(), force = false, legacy = original === "Windows-1251") {
    if (!target) {
      setStatus("Enter a file path first.");
      return;
    }

    // Opening a different file would discard the edits the conflict is about.
    if (conflict() && !force) {
      setStatus("Resolve the change to this file first — Reload or Overwrite.");
      return;
    }

    // Abandon any pending autosave and stop reporting results for the previous file.
    cancelAutosave();
    const seq = ++fileSeq;
    setLegacyRetry(false);
    setBusy(true);
    try {
      if (!isTextPath(target)) {
        if (seq === fileSeq)
          setStatus("Not a text file — open it through the normal preview.");
        return;
      }

      // Distinguish "gone" from "not text": a path the user typed is often a
      // file that does not exist yet, and offering to create it is the only way
      // this panel can produce a new file.
      if (!(await props.fs.exists({ path: target, base }))) {
        if (seq === fileSeq) {
          setMissing(target);
          setStatus("That file does not exist yet.");
        }
        return;
      }

      if (!(await props.fs.isText({ path: target, base }))) {
        if (seq === fileSeq)
          setStatus("Not a text file — open it through the normal preview.");
        return;
      }
      const result = await props.fs.read({ path: target, base, legacy });
      if (seq !== fileSeq) return;
      original = result.encoding;
      setEncoding(original);
      setIndentation(detectIndentation(result.text));
      setLoaded(true);
      setText(result.text);
      // A diff of the text we just replaced would be a lie.
      setCompare(null);
      setMissing(null);
      setPathInput(target);
      baseline = result.text;
      resetHistory(result.text);
      setDirty(false);
      setConflict(false);
      version = 0;
      persist();
      rememberRecent(target);
      const shape = result.eol === "crlf" ? "CRLF" : "LF";
      setStatus(`Loaded ${insideRoot(base, target) ?? target} — ${shape}`);
    } catch (error) {
      if (seq === fileSeq) {
        setLegacyRetry(fsCode(error) === "INVALID_UTF8" && !legacy);
        setStatus(`Load failed: ${explain(error)}`);
      }
    } finally {
      if (seq === fileSeq) {
        setBusy(false);
        const target = props.lineNavigation();
        if (target && !loaded()) props.didNavigate(target);
      }
    }
  }

  async function save(auto = false, force = false) {
    if (!loaded()) return;
    if (auto && (!dirty() || conflict())) return;

    const target = props.path;
    if (!target) {
      if (!auto) setStatus("Enter a file path first.");
      return;
    }

    if (saving) {
      queued = true;
      return;
    }

    const seq = fileSeq;
    const base = props.base();
    const content = text();
    const changed = version;
    const output = encoding();

    // A paste that inserted nothing, then a save, must not erase the file.
    if (auto && content.length === 0 && baseline.length > 0) {
      setStatus("Autosave paused: the file is empty. Ctrl+S saves anyway.");
      return;
    }

    saving = true;
    setBusy(true);
    try {
      await (force
        ? props.fs.forceWrite({
            original, encoding: output,
            path: target,
            base,
            text: content,
          })
        : props.fs.write({
            original, encoding: output,
            path: target,
            base,
            text: content,
            expected: baseline,
          }));
      props.git.refresh(target);
      if (seq !== fileSeq || !draft.current()) return;

      baseline = content;
      original = output;
      setConflict(false);
      persist();
      // The write made disk and buffer the same text, so a diff on screen now
      // says "no differences" instead of describing the previous state.
      if (compare()) setCompare({ rows: [], added: 0, removed: 0 });
      if (version === changed) {
        setDirty(false);
        cancelAutosave();
        setStatus(auto ? `Autosaved ${stamp()}` : `Saved ${insideRoot(base, target) ?? target}`);
      } else {
        setStatus("Unsaved changes…");
        scheduleAutosave();
      }
    } catch (error) {
      if (seq === fileSeq) {
        if (!force && isExternalChange(error)) {
          setConflict(true);
          cancelAutosave();
          setStatus("The file changed on disk. Reload or Overwrite.");
        } else {
          setStatus(`${auto ? "Autosave" : "Save"} failed: ${explain(error)}`);
        }
      }
    } finally {
      saving = false;
      if (seq === fileSeq) setBusy(false);
      if (queued) {
        queued = false;
        if (draft.current()) scheduleAutosave();
      }
    }
  }

  async function submitPath() {
    const target = pathInput().trim();
    if (!target) return;
    setBusy(true);
    try {
      // `~` and Windows drive rules need the main process; the window has no
      // path module of its own.
      const absolute = await props.fs.resolve({
        path: target,
        base: props.base(),
      });
      props.open(absolute);
    } catch (error) {
      setStatus(`Cannot resolve path: ${explain(error)}`);
    } finally {
      setBusy(false);
    }
  }

  // The one decision a user cannot take back blind: Reload drops the buffer,
  // Overwrite drops the disk. Showing both sides makes it an informed choice.
  async function compareWithDisk() {
    if (!props.path) {
      setStatus("Open a file first.");
      return;
    }
    setBusy(true);
    try {
      const disk = await props.fs.read({
        legacy: original === "Windows-1251",
        path: props.path,
        base: props.base(),
      });
      const rows = diffLines(disk.text, text());
      const { added, removed } = counts(rows);
      setCompare({ rows: toDisplay(rows), added, removed });
      setStatus(
        added + removed === 0
          ? "No differences: the disk matches this buffer."
          : `On disk vs this buffer: ${added} added, ${removed} removed.`,
      );
    } catch (error) {
      setCompare(null);
      setStatus(`Could not compare: ${explain(error)}`);
    } finally {
      setBusy(false);
    }
  }

  // Preview, navigation and replacement share one scan of the current text.
  const matches = createMemo(() =>
    findOpen() && view() === "source" && !compare() && findQuery()
      ? findMatches(text(), findQuery(), { caseSensitive: findCase() })
      : [],
  );

  const matchLabel = () => {
    if (findQuery() === "") return "";
    const list = matches();
    if (list.length === 0) return "No matches";
    return `${Math.min(findAt(), list.length - 1) + 1} of ${list.length}`;
  };

  /** Select a range, and scroll its first line to the middle of the view. */
  function revealSelection(match: { start: number; end: number }, focus = true, visualRow?: number) {
    const field = area();
    if (!field) return;
    if (focus) field.focus();
    field.setSelectionRange(match.start, match.end);

    // A textarea cannot scroll a range into view, so the target is computed:
    // the visual row of the line, using the wrap measurements the gutter already
    // takes. With wrap off every line is one row.
    let visual = visualRow ?? 0;
    if (visualRow === undefined) {
      const line = text().slice(0, match.start).split("\n").length - 1;
      const rows = wrappedRows();
      for (let index = 0; index < line; index += 1)
        visual += Math.max(1, rows[index] ?? 1);
    }
    const lineHeight =
      Number.parseFloat(getComputedStyle(field).lineHeight) || 20;
    field.scrollTop = Math.max(
      0,
      visual * lineHeight - field.clientHeight / 2,
    );
  }

  function openFind() {
    // Find only exists in the source view, so opening it there is the least
    // surprising thing to do from a preview or a diff.
    setCompare(null);
    if (view() !== "source") setView("source");
    setFindOpen(true);
    requestAnimationFrame(() => {
      findInput?.focus();
      findInput?.select();
    });
  }

  function closeFind() {
    setFindOpen(false);
    area()?.focus();
  }

  /** Typing keeps the caret in the field but previews the first match. */
  function changeQuery(value: string) {
    setFindQuery(value);
    setFindAt(0);
    const first = matches()[0];
    if (first) revealSelection(first, false);
  }

  function findStep(backwards = false) {
    const list = matches();
    if (list.length === 0) return;

    const field = area();
    const from = field?.selectionStart ?? 0;
    const current = matchAt(list, from);
    // Step past the match the caret is in, or inside of, so one press moves one
    // match in either direction.
    const match = stepMatch(
      list,
      current
        ? backwards
          ? current.start
          : current.end
        : backwards
          ? from + 1
          : from,
      backwards,
    );
    if (!match) return;
    setFindAt(Math.max(0, matchIndexAt(list, match.start)));
    revealSelection(match);
  }

  function replaceCurrent() {
    const list = matches();
    if (list.length === 0) {
      setStatus("Nothing to replace.");
      return;
    }
    const field = area();
    const from = field?.selectionStart ?? 0;
    // `list` is non-empty here; findAt is kept >= 0 wherever it is set.
    const match =
      matchAt(list, from) ?? list[Math.min(findAt(), list.length - 1)]!;
    applyEdit({
      text: text().slice(0, match.start) + findReplace() + text().slice(match.end),
      start: match.start + findReplace().length,
      end: match.start + findReplace().length,
    });
    // The replacement may match the query again; start after it.
    requestAnimationFrame(() => {
      const refreshed = matches();
      const next = stepMatch(refreshed, match.start + findReplace().length);
      setFindAt(next ? matchIndexAt(refreshed, next.start) : 0);
      if (next) revealSelection(next);
    });
    setStatus("Replaced 1 match.");
  }

  function replaceEvery() {
    const result = replaceAll(text(), matches(), findReplace());
    if (result.count === 0) {
      setStatus("Nothing to replace.");
      return;
    }
    edit(result.text);
    setFindAt(0);
    setStatus(
      `Replaced ${result.count} ${result.count === 1 ? "match" : "matches"}.`,
    );
  }

  /** Apply a pure edit result and put the caret where the edit says it goes. */
  function applyEdit(result: EditResult) {
    edit(result.text);
    requestAnimationFrame(() => {
      const field = area();
      if (!field) return;
      field.focus();
      field.setSelectionRange(result.start, result.end);
    });
  }

  /**
   * Turn a path that does not exist into a file. This is the only way to create
   * one from the panel; the main process writes it empty and the tab reloads.
   */
  async function createMissing() {
    const target = missing();
    if (!target) return;
    setBusy(true);
    try {
      await props.fs.forceWrite({
        path: target,
        base: props.base(),
        text: "",
      });
      props.git.refresh(target);
      setMissing(null);
      await load(target, props.base(), true);
      setStatus(`Created ${relativeTo(props.base(), target)}.`);
    } catch (error) {
      setStatus(`Could not create the file: ${explain(error)}`);
    } finally {
      setBusy(false);
    }
  }

  /** Write this buffer to another path and move the tab with it. */
  function saveAs() {
    // The host invokes this callback; the props it reads are current then.
    // eslint-disable-next-line solid/reactivity -- host-invoked dialog callback
    props.dialogs.open((dialog) => {
      const [target, setTarget] = createSignal(props.path);
      const [message, setMessage] = createSignal("");
      const [confirmed, setConfirmed] = createSignal(false);
      const write = async () => {
        const value = target().trim();
        if (!value) {
          setMessage("Enter a path.");
          return;
        }
        try {
          const absolute = await props.fs.resolve({
            path: value,
            base: props.base(),
          });

          // Writing over another file is a real Save As, but it must not happen
          // because someone typed the wrong name.
          if (
            absolute !== props.path &&
            !confirmed() &&
            (await props.fs.exists({ path: absolute, base: props.base() }))
          ) {
            setMessage("That file already exists. Save again to replace it.");
            setConfirmed(true);
            return;
          }

          const content = text();
          const output = encoding();
          if (absolute === props.path) {
            dialog.close();
            await save();
            return;
          }
          await props.fs.forceWrite({
            path: absolute, encoding: output,
            base: props.base(),
            text: content,
          });
          props.git.refresh(absolute);
          dialog.close();

          // The tab no longer has anything pending for its old path.
          if (content !== text() || output !== encoding()) return;
          if (draft.current()) draft.set(undefined);
          legacyPaths.remember(absolute, output);
          setDirty(false);
          setConflict(false);
          cancelAutosave();
          bump();

          // Open first, then close: the order that leaves the strip populated
          // if either call fails.
          props.open(absolute, props.discard);
          setStatus(`Saved as ${relativeTo(props.base(), absolute)}.`);
        } catch (error) {
          setMessage(`Could not write: ${explain(error)}`);
        }
      };

      return (
        <props.ui.Dialog
          title="Save as"
          description="Writes this buffer to another file and moves the tab there."
          footer={
            <>
              <props.ui.Button onClick={() => dialog.close()}>
                Cancel
              </props.ui.Button>
              <props.ui.Button variant="contrast" onClick={() => void write()}>
                Save
              </props.ui.Button>
            </>
          }
        >
          <props.ui.TextInput
            label="New file path"
            value={target()}
            onInput={setTarget}
            onSubmit={() => void write()}
            autofocus
          />
          <Show when={message()}>
            <div style={{ "font-size": "11.5px", opacity: "0.7" }}>
              {message()}
            </div>
          </Show>
        </props.ui.Dialog>
      );
    });
  }

  // The session-relative path the chat knows this file by; undefined outside it.
  const workspaceFile = () =>
    sameDirectory(
      props.question.screen.file.root,
      props.question.session().directory,
    )
      ? insideRoot(props.question.screen.file.root, props.path)
      : undefined;

  // Line comments the chat holds for this file until the next prompt is sent.
  const pendingQuestions = () => {
    const file = workspaceFile();
    return file ? props.question.screen.comment.list(file).length : 0;
  };

  const canAsk = () =>
    !launcher &&
    view() === "source" &&
    !compare() &&
    props.question.screen.composer.quotable();

  /**
   * Ask about the selected lines (or the caret's line) in the chat. The agent
   * reads the file on disk, so the buffer must be saved and unchanged, and the
   * question is attached to the session it was asked in, never sent.
   */
  function askAboutSelection() {
    const host = props.question;
    const session = host.session();
    const file = workspaceFile();
    if (launcher || !props.path) return;
    if (!file) {
      setStatus(
        "Only files inside this session's folder can be attached to its chat.",
      );
      return;
    }
    if (dirty() || conflict()) {
      setStatus(
        "Save the file first (Ctrl+S): the agent reads the version on disk.",
      );
      return;
    }
    if (!host.routed(session.key)) {
      setStatus("Open this session in the chat first.");
      return;
    }
    if (!host.screen.composer.quotable()) {
      setStatus("The chat cannot take attachments right now.");
      return;
    }

    const field = area();
    const snapshot = text();
    const span = lineSpanOf(
      snapshot,
      field?.selectionStart ?? 0,
      field?.selectionEnd ?? 0,
    );
    const target = props.path;
    const base = props.base();
    const root = host.screen.file.root;
    openQuestion({ file, span, snapshot, target, base, root, key: session.key });
  }

  function openQuestion(input: {
    file: string;
    span: LineSpan;
    snapshot: string;
    target: string;
    base: string;
    /** The file model root `file` is relative to; a moved session has another. */
    root: string;
    key: string;
  }) {
    const host = props.question;
    const shown = linesOf(input.snapshot, input.span, 8);
    const more = input.span.end - input.span.start + 1 - shown.length;

    props.dialogs.open((dialog) => {
      const [question, setQuestion] = createSignal("");
      const [message, setMessage] = createSignal("");
      const [sending, setSending] = createSignal(false);

      const attach = async () => {
        const comment = question().trim();
        if (!comment) {
          setMessage("Type a question first.");
          return;
        }
        const stale = () => {
          if (!host.routed(input.key))
            return "The chat shows another session now. Switch back to attach this question.";
          if (!sameDirectory(host.screen.file.root, input.root))
            return "The session moved to another folder. Select the lines again.";
          if (!host.screen.composer.quotable())
            return "The chat cannot take attachments right now.";
          if (dirty() || conflict() || text() !== input.snapshot)
            return "The file changed in the editor. Save it and select the lines again.";
          return "";
        };
        const before = stale();
        if (before) {
          setMessage(before);
          return;
        }

        setSending(true);
        try {
          // The agent reads the disk, not this buffer: a changed file would make
          // the line numbers point at other code.
          const disk = await props.fs.read({
            legacy: original === "Windows-1251",
            path: input.target,
            base: input.base,
          });
          if (disk.text !== input.snapshot) {
            setMessage(
              "The file changed on disk. Reload it and select the lines again.",
            );
            return;
          }
          const after = stale();
          if (after) {
            setMessage(after);
            return;
          }

          const added = host.screen.comment.add({
            file: input.file,
            selection: { start: input.span.start, end: input.span.end },
            comment,
          });
          host.screen.composer.attach({
            type: "file",
            path: input.file,
            selection: composerSelection(input.span),
            comment,
            commentID: added.id,
            commentOrigin: "file",
            preview: linesOf(input.snapshot, input.span, 2).join("\n"),
          });
          dialog.close();
          setStatus(
            `Attached a question about ${spanLabel(input.span)} to the chat. Send it from the chat.`,
          );
        } catch (error) {
          setMessage(`Could not attach the question: ${explain(error)}`);
        } finally {
          setSending(false);
        }
      };

      return (
        <props.ui.Dialog
          title="Ask about code"
          description={`${input.file}, ${spanLabel(input.span)}. The question is attached to the chat; nothing is sent.`}
          footer={
            <>
              <props.ui.Button onClick={() => dialog.close()}>
                Cancel
              </props.ui.Button>
              <props.ui.Button
                variant="contrast"
                disabled={sending()}
                onClick={() => void attach()}
              >
                Attach to chat
              </props.ui.Button>
            </>
          }
        >
          <pre
            style={{
              margin: "0",
              padding: "6px 8px",
              "max-height": "160px",
              overflow: "auto",
              "border-radius": "6px",
              background: "color-mix(in srgb, currentColor 6%, transparent)",
              "font-family":
                "var(--font-mono, ui-monospace, SFMono-Regular, Menlo, Consolas, monospace)",
              "font-size": "12px",
              "line-height": "1.5",
              "white-space": "pre",
            }}
          >
            {shown.join("\n")}
            {more > 0 ? `\n… ${more} more line${more === 1 ? "" : "s"}` : ""}
          </pre>
          <textarea
            aria-label="Question about the selected lines"
            placeholder="What do you want to know about these lines?"
            value={question()}
            autofocus
            rows={4}
            onInput={(event) => setQuestion(event.currentTarget.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
                event.preventDefault();
                void attach();
              }
            }}
            style={{
              width: "100%",
              "box-sizing": "border-box",
              padding: "6px 8px",
              border:
                "1px solid color-mix(in srgb, currentColor 20%, transparent)",
              "border-radius": "6px",
              background: "transparent",
              color: "inherit",
              outline: "none",
              font: "inherit",
              resize: "vertical",
            }}
          />
          <Show when={message()}>
            <div style={{ "font-size": "11.5px", opacity: "0.7" }}>
              {message()}
            </div>
          </Show>
        </props.ui.Dialog>
      );
    });
  }

  // A clean buffer is re-read so changes made while the tab was closed show up;
  // a dirty one is restored so switching tabs never costs typing.
  onMount(() => {
    // When the coloured layer is showing, the textarea's text is invisible and
    // a normal selection would paint over it. A translucent band keeps both.
    if (document.getElementById("flattree-editor-painted-style")) return;
    const style = document.createElement("style");
    style.id = "flattree-editor-painted-style";
    style.textContent =
      ".flattree-editor-painted::selection { background: rgba(110, 160, 255, 0.35); -webkit-text-fill-color: transparent; }";
    document.head.append(style);
  });

  onMount(() => {
    if (launcher) return;
    const cached = drafts.get(props.path);
    if (cached) {
      original = cached.original;
      setEncoding(cached.encoding);
      setIndentation(cached.indentation);
      setLoaded(true);
      setText(cached.text);
      baseline = cached.baseline;
      resetHistory(cached.text);
      setDirty(true);
      setStatus("Restored unsaved changes.");
      return;
    }
    void load(props.path, props.base(), true, legacyPaths.has(props.path));
  });

  // Closing the panel between a keystroke and the autosave timer must not drop it.
  onCleanup(() => {
    cancelAutosave();
    void flushCurrent();
  });

  const primaryView = () => (isTablePath(props.path) ? "table" : "preview");
  // Highlighting is skipped for a format we cannot colour, a file past the size
  // cap, and while an IME composes, because the textarea has to show that text.
  const tokens = createMemo(() => {
    if (composing() || text() === "") return undefined;
    return highlight(text(), detectLanguage(props.path));
  });
  const table = createMemo(() =>
    view() === "table" && !compare() && isTablePath(props.path)
      ? parseTable(text(), delimiterFor(props.path))
      : undefined,
  );
  const trail = () => {
    const all = crumbTrail(props.path, props.base());
    if (all.length <= 4) return all;
    return [
      all[0]!,
      all[1]!,
      { name: "…", path: "" },
      all[all.length - 2]!,
      all[all.length - 1]!,
    ];
  };
  const [wrappedRows, setWrappedRows] = createSignal<number[]>([]);
  const [headText, setHeadText] = createSignal<string | null>(null);
  const [gitMarks, setGitMarks] = createSignal<GitMark[]>([]);
  const showGutter = createMemo(() => lineNumbers() || headText() !== null);
  const gutterMarks = createMemo(() => visualGitMarks(gitMarks(), wordWrap() ? wrappedRows() : []));
  createEffect(() => {
    if (!props.visible() || !props.path || !loaded() || view() !== "source") return;
    props.git.headVersion();
    const path = props.path;
    let active = true;
    onCleanup(() => { active = false; });
    void props.git.readHead(path).then((result) => {
      if (active) setHeadText(result);
    });
  });
  createEffect(() => {
    const before = headText();
    if (!props.visible() || before === null || view() !== "source") {
      setGitMarks([]);
      return;
    }
    const after = text();
    const timer = setTimeout(() => setGitMarks(gitLineMarks(before, after)), 250);
    onCleanup(() => clearTimeout(timer));
  });
  const [area, setArea] = createSignal<HTMLTextAreaElement>();
  const [mirror, setMirror] = createSignal<HTMLDivElement>();

  // Each open tab keeps its textarea, including its selection and scroll position.
  createEffect(() => {
    if (launcher || !props.visible() || view() !== "source" || compare() || props.lineNavigation()) return;
    const field = area();
    if (field) props.registerFocus(field);
  });

  const numbers = () => {
    const lines = Math.max(1, text().split("\n").length);
    return gutterText(lines, wordWrap() ? wrappedRows() : []);
  };
  let gutter: HTMLDivElement | undefined;
  let measureTimer: ReturnType<typeof setTimeout> | undefined;

  // A wrapped line spans several rows. Measure each logical line in a hidden box
  // with the textarea's own styles so the gutter can leave a blank row for every
  // continuation, keeping the numbers beside the first row of their line.
  function scheduleMeasure() {
    clearTimeout(measureTimer);
    measureTimer = setTimeout(measure, 120);
  }

  function measurePaint() {
    const field = area();
    if (!field || !paint) return;
    paint.style.width = `${field.clientWidth}px`;
    paint.style.height = `${field.clientHeight}px`;
  }

  function sizeMirror(box: HTMLDivElement, field: HTMLTextAreaElement) {
    const style = getComputedStyle(field);
    const width =
      field.clientWidth -
      parseFloat(style.paddingLeft) -
      parseFloat(style.paddingRight) -
      1;
    if (width <= 0) return undefined;
    box.style.width = `${width}px`;
    return parseFloat(style.lineHeight) || 20;
  }

  let measureRows = createRowMeasure();
  function measure() {
    const box = mirror();
    const field = area();
    // The painted layer must wrap at the textarea's client width, without the scrollbar.
    measurePaint();
    if (!wordWrap() || !showGutter() || view() !== "source" || compare()) {
      measureRows = createRowMeasure();
      setWrappedRows([]);
      return;
    }
    if (!props.visible() || !box || !field) return;
    const lineHeight = sizeMirror(box, field);
    if (!lineHeight) return;

    const style = getComputedStyle(box);
    const layout = `${box.style.width}:${style.fontFamily}:${style.fontSize}:${style.fontWeight}:${style.letterSpacing}:${style.tabSize}:${lineHeight}`;
    const rows = measureRows(text(), layout, (line) => {
      box.textContent = line || "\u00a0";
      return Math.max(1, Math.round(box.getBoundingClientRect().height / lineHeight));
    });

    setWrappedRows(rows);
    if (gutter) gutter.scrollTop = field.scrollTop;
  }

  function wrappedPrefixRows(field: HTMLTextAreaElement, offset: number) {
    const box = mirror();
    if (!wordWrap() || !box) return undefined;
    if (offset === 0) return 0;
    const lineHeight = sizeMirror(box, field);
    if (!lineHeight) return undefined;
    const lineStart = field.value.lastIndexOf("\n", offset - 1) + 1;
    // The sentinel preserves the final visual row. Measure the prefix in one layout pass.
    box.textContent = field.value.slice(0, lineStart) + "\u00a0";
    return Math.max(0, Math.round(box.getBoundingClientRect().height / lineHeight) - 1);
  }

  createEffect(() => {
    const target = props.lineNavigation();
    if (!target || !props.visible() || !loaded() || composing()) return;
    if (compare()) setCompare(null);
    if (view() !== "source") setView("source");
    const field = area();
    if (!field) return;
    const frame = requestAnimationFrame(() => {
      if (!props.visible() || props.lineNavigation() !== target || area() !== field) return;
      const selection = lineOffsets(field.value, target.lines);
      revealSelection(selection, target.focus, wrappedPrefixRows(field, selection.start));
      props.didNavigate(target);
    });
    onCleanup(() => cancelAnimationFrame(frame));
  });

  createEffect(() => {
    props.visible();
    compare();
    view();
    text();
    wordWrap();
    tabWidth();
    showGutter();
    tokens();
    // The paint box mounts with the tokens, so size it now rather than waiting
    // for the debounce: a wrong width means the two layers wrap differently.
    requestAnimationFrame(measurePaint);
    scheduleMeasure();
  });

  createEffect(() => {
    const field = area();
    if (!field) return;
    const observer = new ResizeObserver(() => scheduleMeasure());
    observer.observe(field);
    onCleanup(() => observer.disconnect());
    scheduleMeasure();
  });

  onCleanup(() => clearTimeout(measureTimer));

  // Both diagnostics actions read the same block, so a copy and a report can
  // never disagree about what happened.
  const report = () =>
    buildReport({
      file: props.path,
      base: props.base(),
      view: view(),
      state: conflict() ? "conflict" : dirty() ? "dirty" : "clean",
      size: `${text().length} chars`,
      status: status(),
    });

  const menuItems = (): UiMenuEntry[] => {
    const custom = props.actions(props.path, "file");
    return [
    { label: "Save file", disabled: !loaded(), onSelect: () => void save() },
    {
      label: "Save as…",
      disabled: !loaded() || busy(),
      onSelect: saveAs,
    },
    {
      label: "Discard changes",
      disabled: !dirty(),
      onSelect: () => void load(props.path, props.base(), true),
    },
    {
      label: "Reload from disk",
      disabled: busy(),
      onSelect: () => void load(props.path, props.base(), true),
    },
    {
      label: "Compare with disk",
      disabled: !props.path || busy(),
      onSelect: () => void compareWithDisk(),
    },
    { type: "separator" },
    {
      label: "Copy relative path",
      onSelect: () => {
        void props.system.copy(relativeTo(props.base(), props.path));
        setStatus("Copied path.");
      },
    },
    {
      // The plugin had no way to answer "what version, on what machine, with
      // what error" without a round trip through the reporter.
      label: "Copy diagnostics",
      onSelect: () => {
        void props.system.copy(report()).then(
          () => setStatus("Copied diagnostics - paste them into the report."),
          () =>
            setStatus("Could not copy diagnostics: the clipboard is blocked."),
        );
      },
    },
    {
      label: "Ask about selected lines…",
      disabled: !canAsk(),
      onSelect: askAboutSelection,
    },
    {
      label: "Find in file…",
      disabled: !props.path,
      onSelect: openFind,
    },
    {
      label: "Browse this folder",
      onSelect: () => props.browseFolder(folderOf(props.path)),
    },
    ...(custom.length ? [{ type: "separator" as const }, ...custom] : []),
    ];
  };

  const cell = {
    padding: "4px 10px",
    "border-bottom":
      "1px solid color-mix(in srgb, currentColor 10%, transparent)",
    "white-space": "nowrap" as const,
  };
  const head = {
    ...cell,
    "text-align": "left" as const,
    "font-weight": "600" as const,
    "font-size": "11.5px",
    "letter-spacing": "0.02em",
    "border-bottom":
      "1px solid color-mix(in srgb, currentColor 20%, transparent)",
  };
  const num = {
    ...cell,
    width: "1%",
    "text-align": "right" as const,
    opacity: "0.45",
    "font-variant-numeric": "tabular-nums" as const,
  };

  return (
    <div
      style={{
        display: "flex",
        "flex-direction": "column",
        height: "100%",
        "box-sizing": "border-box",
      }}
    >
      <Show
        when={!launcher}
        fallback={
          <div
            style={{
              display: "flex",
              "flex-direction": "column",
              gap: "10px",
              padding: "10px",
            }}
          >
            <div
              style={{ display: "flex", gap: "6px", "align-items": "center" }}
            >
              <PathSearch ui={props.ui} history={props.history} file={props.question.screen.file}
                session={props.question.session()} browse={props.browseFolder} fs={props.fs}
                value={pathInput()} change={setPathInput} open={props.open} submit={() => void submitPath()} />
              <props.ui.IconButton
                icon="open-file"
                label="Open typed path"
                onClick={() => void submitPath()}
                disabled={busy()}
              />
            </div>
            <Show when={status()}><div role="status">{status()}</div></Show>
            <div style={{ display: "flex", "align-items": "center" }}>
              <props.ui.Button
                size="small"
                variant="ghost-muted"
                icon="folder"
                onClick={() => props.browseFolder(props.base())}
              >
                Browse files
              </props.ui.Button>
            </div>
            <Show
              when={recent().length > 0}
              fallback={
                <div
                  style={{
                    flex: "1",
                    display: "flex",
                    "flex-direction": "column",
                    "align-items": "center",
                    "justify-content": "center",
                    gap: "10px",
                    "text-align": "center",
                    opacity: "0.7",
                  }}
                >
                  <props.ui.Icon name="open-file" size="large" />
                  <div style={{ "font-size": "13px" }}>
                    Open a file to start editing
                  </div>
                  <div
                    style={{
                      "font-size": "12px",
                      "max-width": "34ch",
                      "line-height": "1.6",
                    }}
                  >
                    Click a file path in chat, or paste one above. Each file
                    opens in its own tab.
                  </div>
                </div>
              }
            >
              <div
                style={{
                  flex: "1",
                  "min-height": "0",
                  display: "flex",
                  "flex-direction": "column",
                  gap: "2px",
                  "overflow-y": "auto",
                }}
              >
                <div
                  style={{
                    display: "flex",
                    "align-items": "center",
                    "font-size": "11px",
                    "text-transform": "uppercase",
                    "letter-spacing": "0.06em",
                    opacity: "0.5",
                    padding: "2px 4px",
                  }}
                >
                  <span style={{ flex: "1" }}>Recent</span>
                  <props.ui.Button
                    size="small"
                    variant="ghost-muted"
                    onClick={forgetRecent}
                  >
                    Clear
                  </props.ui.Button>
                </div>
                <For each={recent()}>
                  {(path) => (
                    <props.ui.Button
                      variant="ghost"
                      size="small"
                      class="w-full"
                      onClick={() => props.open(path)}
                    >
                      <span
                        style={{
                          display: "flex",
                          gap: "10px",
                          width: "100%",
                          "min-width": "0",
                          "text-align": "left",
                          "align-items": "center",
                        }}
                      >
                        <FileIcon path={path} />
                        <span
                          style={{
                            overflow: "hidden",
                            "text-overflow": "ellipsis",
                            "white-space": "nowrap",
                          }}
                        >
                          {basenameOf(path)}
                        </span>
                        <span
                          style={{
                            flex: "1",
                            "min-width": "0",
                            opacity: "0.45",
                            "font-size": "11px",
                            "text-align": "right",
                            overflow: "hidden",
                            "text-overflow": "ellipsis",
                            "white-space": "nowrap",
                          }}
                        >
                          {folderOf(insideRoot(props.base(), path) ?? path)}
                        </span>
                      </span>
                    </props.ui.Button>
                  )}
                </For>
              </div>
            </Show>
          </div>
        }
      >
        <div
          style={{
            display: "flex",
            gap: "8px",
            "align-items": "center",
            padding: "6px 10px",
            "border-bottom":
              "1px solid color-mix(in srgb, currentColor 12%, transparent)",
          }}
        >
          <div
            style={{
              flex: "1",
              "min-width": "0",
              display: "flex",
              "align-items": "center",
              gap: "4px",
              "font-size": "12px",
              "white-space": "nowrap",
              overflow: "hidden",
            }}
          >
            <FileIcon path={props.path} />
            <For each={trail()}>
              {(crumb, index) => (
                <>
                  <Show when={index() > 0}>
                    <span style={{ opacity: "0.3" }}>›</span>
                  </Show>
                  <Show
                    when={crumb.path !== "" && index() !== trail().length - 1}
                    fallback={
                      <span
                        style={{
                          opacity:
                            index() === trail().length - 1 ? "1" : "0.55",
                          overflow: "hidden",
                          "text-overflow": "ellipsis",
                        }}
                      >
                        {crumb.name}
                      </span>
                    }
                  >
                    <props.ui.Button
                      size="small"
                      variant="ghost-muted"
                      onClick={() => props.browseFolder(crumb.path)}
                    >
                      {crumb.name}
                    </props.ui.Button>
                  </Show>
                </>
              )}
            </For>
          </div>

          <Show when={isMarkdown(props.path) || isTablePath(props.path)}>
            <div style={{ display: "flex", gap: "2px" }}>
              <props.ui.Button
                size="small"
                variant={view() === primaryView() ? "neutral" : "ghost"}
                onClick={() => {
                  setCompare(null);
                  setView(primaryView());
                }}
              >
                {primaryView() === "table" ? "Table" : "Preview"}
              </props.ui.Button>
              <props.ui.Button
                size="small"
                variant={view() === "source" ? "neutral" : "ghost"}
                onClick={() => {
                  setCompare(null);
                  setView("source");
                }}
              >
                Source
              </props.ui.Button>
            </div>
          </Show>

          <Show when={busy()}>
            <props.ui.Loader size="small" />
          </Show>

          <Show when={pendingQuestions() > 0}>
            <span
              title="Comments on this file that the chat will send with the next prompt"
              style={{ "font-size": "11px", opacity: "0.6", "white-space": "nowrap" }}
            >
              {pendingQuestions()} pending
            </span>
          </Show>
          <Show when={view() === "source" && !compare()}>
            <props.ui.IconButton
              icon="comment"
              label="Ask about the selected lines"
              size="small"
              disabled={!canAsk()}
              onClick={askAboutSelection}
            />
          </Show>

          <props.ui.Menu label="File actions" items={menuItems()} />
        </div>

        <Show when={missing()}>
          <div
            style={{
              display: "flex",
              gap: "8px",
              "align-items": "center",
              padding: "8px 10px",
              "border-bottom":
                "1px solid color-mix(in srgb, currentColor 20%, transparent)",
              background: "color-mix(in srgb, currentColor 6%, transparent)",
              "font-size": "12px",
            }}
          >
            <FileIcon path={props.path} />
            <span
              style={{
                flex: "1",
                "min-width": "0",
                overflow: "hidden",
                "text-overflow": "ellipsis",
                "white-space": "nowrap",
              }}
            >
              No file at {relativeTo(props.base(), missing()!)}. Create it?
            </span>
            <props.ui.Button
              size="small"
              variant="ghost"
              onClick={() => void createMissing()}
            >
              Create file
            </props.ui.Button>
            <props.ui.Button
              size="small"
              variant="ghost-muted"
              onClick={() => setMissing(null)}
            >
              Dismiss
            </props.ui.Button>
          </div>
        </Show>

        <Show when={findOpen() && view() === "source" && !compare()}>
          <div
            style={{
              display: "flex",
              gap: "6px",
              "align-items": "center",
              "flex-wrap": "wrap",
              padding: "6px 10px",
              "border-bottom":
                "1px solid color-mix(in srgb, currentColor 12%, transparent)",
              "font-size": "12px",
            }}
          >
            <input
              ref={(element) => (findInput = element)}
              value={findQuery()}
              aria-label="Find in this file"
              placeholder="Find"
              onInput={(event) => changeQuery(event.currentTarget.value)}
              onKeyDown={(event) => {
                if (event.key === "Escape") {
                  event.preventDefault();
                  closeFind();
                  return;
                }
                if (event.key === "Enter") {
                  event.preventDefault();
                  findStep(event.shiftKey);
                }
              }}
              style={{
                flex: "1",
                "min-width": "90px",
                padding: "3px 8px",
                border:
                  "1px solid color-mix(in srgb, currentColor 20%, transparent)",
                "border-radius": "6px",
                background: "transparent",
                color: "inherit",
                outline: "none",
                font: "inherit",
              }}
            />
            <span
              style={{
                opacity: "0.55",
                "font-size": "11px",
                "min-width": "54px",
                "font-variant-numeric": "tabular-nums",
              }}
            >
              {matchLabel()}
            </span>
            <props.ui.IconButton
              icon="arrow-left"
              label="Previous match"
              size="small"
              onClick={() => findStep(true)}
            />
            <props.ui.IconButton
              icon="arrow-right"
              label="Next match"
              size="small"
              onClick={() => findStep(false)}
            />
            <props.ui.Button
              size="small"
              variant={findCase() ? "neutral" : "ghost"}
              onClick={() => {
                setFindCase((value) => !value);
                // Recompute now: the count and the preview match both depend on
                // the flag, and waiting for the next keystroke looks broken.
                changeQuery(findQuery());
              }}
            >
              Aa
            </props.ui.Button>
            <input
              value={findReplace()}
              aria-label="Replace with"
              placeholder="Replace with"
              onInput={(event) => setFindReplace(event.currentTarget.value)}
              onKeyDown={(event) => {
                if (event.key === "Escape") {
                  event.preventDefault();
                  closeFind();
                }
                if (event.key === "Enter") {
                  event.preventDefault();
                  replaceCurrent();
                }
              }}
              style={{
                flex: "1",
                "min-width": "90px",
                padding: "3px 8px",
                border:
                  "1px solid color-mix(in srgb, currentColor 20%, transparent)",
                "border-radius": "6px",
                background: "transparent",
                color: "inherit",
                outline: "none",
                font: "inherit",
              }}
            />
            <props.ui.Button
              size="small"
              variant="ghost"
              onClick={replaceCurrent}
            >
              Replace
            </props.ui.Button>
            <props.ui.Button size="small" variant="ghost" onClick={replaceEvery}>
              All
            </props.ui.Button>
            <props.ui.IconButton
              icon="close"
              label="Close find"
              size="small"
              onClick={closeFind}
            />
          </div>
        </Show>

        <Show when={conflict()}>
          <div
            style={{
              display: "flex",
              gap: "8px",
              "align-items": "center",
              padding: "8px 10px",
              "border-bottom":
                "1px solid color-mix(in srgb, currentColor 20%, transparent)",
              background: "color-mix(in srgb, currentColor 6%, transparent)",
              "font-size": "12px",
            }}
          >
            <props.ui.Icon name="warning" size="small" />
            <span style={{ flex: "1" }}>
              Changed on disk since you opened it.
            </span>
            <props.ui.Button
              size="small"
              variant="ghost"
              disabled={busy()}
              onClick={() => void compareWithDisk()}
            >
              Compare
            </props.ui.Button>
            <props.ui.Button
              size="small"
              variant="ghost"
              onClick={() => void load(props.path, props.base(), true)}
            >
              Reload
            </props.ui.Button>
            <props.ui.Button
              size="small"
              variant="danger"
              onClick={() => void save(false, true)}
            >
              Overwrite
            </props.ui.Button>
          </div>
        </Show>

        <div
          style={{
            flex: "1",
            display: "flex",
            "min-height": "0",
            position: "relative",
          }}
        >
          <Show when={compare()}>
            {(result) => (
              <div
                style={{
                  flex: "1",
                  "min-width": "0",
                  "min-height": "0",
                  display: "flex",
                  "flex-direction": "column",
                }}
              >
                <div
                  style={{
                    display: "flex",
                    gap: "8px",
                    "align-items": "center",
                    padding: "4px 10px",
                    "border-bottom":
                      "1px solid color-mix(in srgb, currentColor 12%, transparent)",
                    "font-size": "11.5px",
                  }}
                >
                  <span style={{ flex: "1", "min-width": "0" }}>
                    <span style={{ opacity: "0.6" }}>On disk → buffer:</span>{" "}
                    <span style={{ color: "var(--color-success, #3fb950)" }}>
                      +{result().added}
                    </span>{" "}
                    <span style={{ color: "var(--color-danger, #f85149)" }}>
                      −{result().removed}
                    </span>
                  </span>
                  <props.ui.Button
                    size="small"
                    variant="ghost"
                    onClick={() => setCompare(null)}
                  >
                    Close
                  </props.ui.Button>
                </div>

                <Show
                  when={result().added + result().removed > 0}
                  fallback={
                    <div
                      style={{
                        padding: "10px 12px",
                        "font-size": "12px",
                        opacity: "0.7",
                      }}
                    >
                      No differences: the file on disk matches this buffer.
                    </div>
                  }
                >
                  <div
                    style={{
                      flex: "1",
                      "min-height": "0",
                      overflow: "auto",
                      "font-family":
                        "var(--font-mono, ui-monospace, SFMono-Regular, Menlo, Consolas, monospace)",
                      "font-size": "12.5px",
                      "line-height": "1.65",
                    }}
                  >
                    <For each={result().rows.slice(0, MAX_DISPLAY)}>
                      {(row) =>
                        row.kind === "gap" ? (
                          <div
                            style={{
                              padding: "1px 10px",
                              "font-size": "11px",
                              opacity: "0.45",
                              "border-top":
                                "1px solid color-mix(in srgb, currentColor 8%, transparent)",
                              "border-bottom":
                                "1px solid color-mix(in srgb, currentColor 8%, transparent)",
                            }}
                          >
                            ⋯ {row.count} unchanged line
                            {row.count === 1 ? "" : "s"}
                          </div>
                        ) : (
                          <div
                            style={{
                              display: "flex",
                              "min-width": "fit-content",
                              background:
                                row.kind === "added"
                                  ? "color-mix(in srgb, var(--color-success, #3fb950) 14%, transparent)"
                                  : row.kind === "removed"
                                    ? "color-mix(in srgb, var(--color-danger, #f85149) 14%, transparent)"
                                    : undefined,
                            }}
                          >
                            <span
                              style={{
                                width: "46px",
                                "flex-shrink": "0",
                                "text-align": "right",
                                padding: "0 6px",
                                opacity: "0.35",
                                "user-select": "none",
                                "font-variant-numeric": "tabular-nums",
                              }}
                            >
                              {row.oldNo ?? ""}
                            </span>
                            <span
                              style={{
                                width: "46px",
                                "flex-shrink": "0",
                                "text-align": "right",
                                padding: "0 6px",
                                opacity: "0.35",
                                "user-select": "none",
                                "font-variant-numeric": "tabular-nums",
                              }}
                            >
                              {row.newNo ?? ""}
                            </span>
                            <span
                              style={{
                                width: "18px",
                                "flex-shrink": "0",
                                "text-align": "center",
                                "user-select": "none",
                                opacity: "0.7",
                              }}
                            >
                              {row.kind === "added"
                                ? "+"
                                : row.kind === "removed"
                                  ? "-"
                                  : ""}
                            </span>
                            <span
                              style={{
                                "white-space": "pre",
                                "padding-right": "12px",
                              }}
                            >
                              {row.text === "" ? " " : row.text}
                            </span>
                          </div>
                        )
                      }
                    </For>
                    <Show when={result().rows.length > MAX_DISPLAY}>
                      <div
                        style={{
                          padding: "6px 10px",
                          "font-size": "11px",
                          opacity: "0.6",
                        }}
                      >
                        Showing the first {MAX_DISPLAY} rows. Use Copy
                        diagnostics if the report needs the rest.
                      </div>
                    </Show>
                  </div>
                </Show>
              </div>
            )}
          </Show>

          <Show when={!compare() && view() === "source"}>
            <Show when={showGutter()}>
              <div
                ref={(element) => (gutter = element)}
                aria-hidden="true"
                style={{
                  "flex-shrink": "0",
                  "overflow-y": "hidden",
                  padding: lineNumbers() ? "10px 8px 10px 10px" : "10px 5px",
                  "text-align": "right",
                  // Newlines in the numbers string must stay newlines.
                  "white-space": "pre",
                  "border-right":
                    "1px solid color-mix(in srgb, currentColor 8%, transparent)",
                  "font-family":
                    "var(--font-mono, ui-monospace, SFMono-Regular, Menlo, Consolas, monospace)",
                  "font-size": "12.5px",
                  "line-height": "1.65",
                  "user-select": "none",
                  "font-variant-numeric": "tabular-nums",
                }}
              >
                <div style={{
                  position: "relative",
                  height: lineNumbers() ? undefined :
                    `${(wordWrap() && wrappedRows().length ? wrappedRows().reduce((sum, rows) => sum + rows, 0) : text().split("\n").length) * 1.65}em`,
                }}>
                  <Show when={lineNumbers()}><span style={{ opacity: "0.35" }}>{numbers()}</span></Show>
                  <For each={gutterMarks()}>{(mark) => (
                    <span class={`flattree-git-${mark.kind}`} style={{
                      position: "absolute",
                      right: lineNumbers() ? "-6px" : "-4px",
                      top: `${mark.start * 1.65}em`,
                      width: mark.kind === "deleted" ? "6px" : "3px",
                      height: mark.kind === "deleted" ? "4px" : `${(mark.end - mark.start) * 1.65}em`,
                      transform: mark.kind === "deleted" ? "translateY(-50%)" : undefined,
                      "border-radius": "2px",
                      background: mark.kind === "deleted" ? "var(--flattree-git-deleted, #858995)" : GIT_BLUE,
                    }} />
                  )}</For>
                </div>
              </div>
            </Show>
            <div
              style={{
                flex: "1",
                "min-width": "0",
                "min-height": "0",
                position: "relative",
                display: "flex",
              }}
            >
              <Show when={tokens()}>
                {(list) => (
                  <pre
                    ref={(element) => {
                      paint = element;
                      // Size it now: the debounce would leave one frame with the
                      // wrong wrap width.
                      measurePaint();
                    }}
                    aria-hidden="true"
                    style={{
                      position: "absolute",
                      top: "0",
                      left: "0",
                      width: "100%",
                      height: "100%",
                      margin: "0",
                      padding: "10px 12px",
                      "box-sizing": "border-box",
                      overflow: "hidden",
                      "pointer-events": "none",
                      "font-family":
                        "var(--font-mono, ui-monospace, SFMono-Regular, Menlo, Consolas, monospace)",
                      "font-size": "12.5px",
                      "line-height": "1.65",
                      "tab-size": tabWidth(),
                      "white-space": wordWrap() ? "pre-wrap" : "pre",
                      // Match the textarea's own wrapping: it breaks at spaces,
                      // not inside a word, so the layer must not break earlier.
                      "overflow-wrap": "normal",
                      color: "inherit",
                    }}
                  >
                    <For each={list()}>
                      {(token) => (
                        <span style={SYNTAX_COLOURS[token.kind]}>
                          {token.text}
                        </span>
                      )}
                    </For>
                    {/* Keeps the last, empty line as tall as the textarea's. */}
                    <span>{"\u200b"}</span>
                  </pre>
                )}
              </Show>

              <textarea
                ref={setArea}
                readOnly={!loaded() || (busy() && !saving)}
                value={text()}
                onInput={(event) => edit(event.currentTarget.value)}
                onCompositionStart={() => setComposing(true)}
                onCompositionEnd={() => setComposing(false)}
                onScroll={(event) => {
                  const field = event.currentTarget;
                  if (gutter) gutter.scrollTop = field.scrollTop;
                  // The painted text is not scrollable, so it follows by hand.
                  if (paint) {
                    paint.scrollTop = field.scrollTop;
                    paint.scrollLeft = field.scrollLeft;
                  }
                }}
              onPaste={(event) => {
                const pasted = event.clipboardData?.getData("text/plain").replace(/\r\n?/g, "\n");
                // An empty paste must never delete a selection (or the whole file).
                event.preventDefault();
                if (!pasted) {
                  setStatus("Clipboard has no text to paste.");
                  return;
                }

                const area = event.currentTarget;
                const start = area.selectionStart ?? text().length;
                const end = area.selectionEnd ?? start;
                edit(text().slice(0, start) + pasted + text().slice(end));
                requestAnimationFrame(() => {
                  area.selectionStart = area.selectionEnd =
                    start + pasted.length;
                });
              }}
              onKeyDown={(event) => {
                if (event.key === "Escape" && findOpen()) {
                  event.preventDefault();
                  closeFind();
                  return;
                }

                // Tab must indent, not move focus out of the editor.
                if (event.key === "Tab") {
                  event.preventDefault();
                  const field = event.currentTarget;
                  applyEdit(
                    event.shiftKey
                      ? outdentLines(text(), field.selectionStart, field.selectionEnd, " ".repeat(Number(tabWidth())))
                      : indentLines(text(), field.selectionStart, field.selectionEnd, unit()),
                  );
                  return;
                }

                const mod = event.ctrlKey || event.metaKey;
                if (!mod) return;

                const key = event.key.toLowerCase();
                if (key === "f") {
                  event.preventDefault();
                  openFind();
                  return;
                }
                if (key === "/") {
                  // Taken whatever happens: on a Mac the keystroke otherwise
                  // types a "/" into a JSON or CSS file.
                  event.preventDefault();
                  const token = commentToken(props.path);
                  if (!token) {
                    setStatus("This file type has no line comment.");
                    return;
                  }
                  const field = event.currentTarget;
                  applyEdit(
                    toggleComment(
                      text(),
                      field.selectionStart,
                      field.selectionEnd,
                      token,
                    ),
                  );
                  return;
                }
                if (key === "s") {
                  event.preventDefault();
                  void save();
                  return;
                }
                if (key === "z") {
                  event.preventDefault();
                  if (event.shiftKey) redo();
                  else undo();
                  return;
                }
                if (key === "y") {
                  event.preventDefault();
                  redo();
                }
              }}
              spellcheck={false}
              placeholder="Changes autosave after a pause; Ctrl+S saves now."
              class={tokens() ? "flattree-editor-painted" : undefined}
              style={{
                flex: "1",
                "min-width": "0",
                "min-height": "0",
                resize: "none",
                // Above the painted text: the caret and the selection belong to
                // the textarea, and must not be covered by coloured glyphs.
                position: "relative",
                padding: "10px 12px",
                border: "none",
                outline: "none",
                background: "transparent",
                color: "inherit",
                // The coloured text is painted underneath. Hiding only the fill
                // keeps the caret and the selection background, which a
                // transparent `color` would take with it.
                "-webkit-text-fill-color": tokens() ? "transparent" : "inherit",
                "font-family":
                  "var(--font-mono, ui-monospace, SFMono-Regular, Menlo, Consolas, monospace)",
                "font-size": "12.5px",
                "line-height": "1.65",
                "tab-size": tabWidth(),
                "white-space": wordWrap() ? "pre-wrap" : "pre",
                "overflow-x": wordWrap() ? "hidden" : "auto",
              }}
            />
            </div>
            <div
              ref={setMirror}
              aria-hidden="true"
              style={{
                position: "absolute",
                top: "0",
                left: "0",
                visibility: "hidden",
                "pointer-events": "none",
                "box-sizing": "content-box",
                margin: "0",
                padding: "0",
                border: "0",
                "white-space": "pre-wrap",
                "overflow-wrap": "break-word",
                "font-family":
                  "var(--font-mono, ui-monospace, SFMono-Regular, Menlo, Consolas, monospace)",
                "font-size": "12.5px",
                "line-height": "1.65",
                "tab-size": tabWidth(),
              }}
            />
          </Show>

          <Show when={!compare() && view() === "preview"}>
            <div
              style={{
                flex: "1",
                "min-height": "0",
                "overflow-y": "auto",
                padding: "10px 12px",
              }}
            >
              {props.ui.Markdown({ text: text() })}
            </div>
          </Show>

          <Show when={!compare() && view() === "table" && table()}>
            <div style={{ flex: "1", "min-height": "0", overflow: "auto" }}>
              <table
                style={{
                  "border-collapse": "collapse",
                  width: "100%",
                  "font-size": "12.5px",
                }}
              >
                <thead>
                  <tr>
                    <th style={num}>#</th>
                    <For each={table()!.header}>
                      {(value) => <th style={head}>{value}</th>}
                    </For>
                  </tr>
                </thead>
                <tbody>
                  <For each={table()!.rows}>
                    {(row, index) => (
                      <tr
                        style={{
                          background:
                            index() % 2 === 0
                              ? undefined
                              : "color-mix(in srgb, currentColor 3%, transparent)",
                        }}
                      >
                        <td style={num}>{index() + 1}</td>
                        <For each={row}>
                          {(value) => <td style={cell}>{value}</td>}
                        </For>
                      </tr>
                    )}
                  </For>
                </tbody>
              </table>
              <Show when={table()!.truncated}>
                <div
                  style={{
                    padding: "8px 10px",
                    "font-size": "11.5px",
                    opacity: "0.6",
                  }}
                >
                  Showing the first {table()!.rows.length} rows.
                </div>
              </Show>
            </div>
          </Show>
        </div>

        <Show when={status() || loaded()}>
          <div
            style={{
              display: "flex",
              gap: "6px",
              "align-items": "center",
              padding: "4px 10px",
              "border-top":
                "1px solid color-mix(in srgb, currentColor 10%, transparent)",
              "font-size": "11.5px",
              "flex-wrap": "wrap",
            }}
          >
            <Show when={dirty()}>
              <span style={{ color: "var(--color-warning, #d19a3f)" }}>●</span>
            </Show>
            <span
              title={status()}
              style={{
                flex: "1",
                "min-width": "0",
                overflow: "hidden",
                "text-overflow": "ellipsis",
                "white-space": "nowrap",
              }}
            >
              {status()}
            </span>
            <Show when={loaded()}>
              <div class="flattree-status-menus" style={{ display: "flex", gap: "8px", "margin-left": "auto" }}>
              <style>{`
                .flattree-status-menus button {
                  flex-direction: row-reverse;
                  gap: 3px;
                  padding: 0 2px;
                  min-height: 0;
                  height: 20px;
                  font-size: 11px;
                  font-weight: 400;
                  background: transparent;
                  border: none;
                  box-shadow: none;
                }
                .flattree-status-menus button:enabled { cursor: pointer; }
                .flattree-status-menus button:focus-visible { outline: 1px solid currentColor; }
                .flattree-status-menus button svg { width: 12px; height: 12px; }
              `}</style>
              <props.ui.Menu label={mode() === "tabs" ? `Tabs: ${tabWidth()}` : `Spaces: ${tabWidth()}`}
                trigger="button" icon="chevron-down" placement="top-end" disabled={busy()} items={[
                  { label: "Indent with tabs", onSelect: () => changeIndent("tabs") },
                  { label: `Indent with ${tabWidth()} spaces`, onSelect: () => changeIndent("spaces") },
                  { type: "separator" },
                  { label: "Convert indentation to tabs", onSelect: () => changeIndent("tabs", true) },
                  { label: "Convert indentation to spaces", onSelect: () => changeIndent("spaces", true) },
                ]} />
              <props.ui.Menu label={encoding()} trigger="button" icon="chevron-down" placement="top-end" disabled={busy()} items={[
                ...encodings.map((value) => ({ label: `Save as ${value}`, disabled: value === encoding(), onSelect: () => changeEncoding(value) })),
                { type: "separator" },
                { label: "Reopen as Windows-1251", disabled: dirty() || conflict(), onSelect: () => void load(props.path, props.base(), false, true) },
                { label: "Reopen with auto-detection", disabled: dirty() || conflict(), onSelect: () => void load(props.path, props.base(), false, false) },
              ]} />
              </div>
            </Show>
            <Show when={legacyRetry()}>
              <props.ui.Button size="small" disabled={busy() || dirty()} onClick={() => void load(props.path, props.base(), false, true)}>
                Reopen as Windows-1251
              </props.ui.Button>
            </Show>
          </div>
        </Show>
      </Show>
    </div>
  );
}

const RAIL_MIN = 160;
const RAIL_MAX = 520;
// Keyboard resizing moves the rail edge by this many pixels per arrow press.
const RAIL_STEP = 16;

function clampRailWidth(width: number) {
  return Math.max(RAIL_MIN, Math.min(RAIL_MAX, Math.round(width)));
}

/**
 * The workspace rail is shared by the grouped tabs, so the tree stays while
 * files switch. The width and open state are the host's shared inner sidebar,
 * which every side panel uses; the fallbacks keep a build that predates it working.
 */
function Workspace(props: {
  session: MountedSession;
  actions: ActionMenu;
  ui: Ui;
  panel: PanelFrame;
  file: Files;
  fs: FsClient;
  git: ReturnType<typeof createGitDecorations>;
  launcher: () => boolean;
  treePosition: TreePositionStore;
  active: string;
  open: (path: string) => void;
  /** The session's own folder; the tree shows only this folder. */
  sessionDirectory: () => string;
  children: JSX.Element;
}) {
  const sidebar = () => (props.panel as Partial<PanelFrame>).sidebar;
  const opened = () => sidebar()?.opened?.() ?? railFallbackOpen();
  const width = () =>
    clampRailWidth(sidebar()?.width?.() ?? railFallbackWidth());
  const resize = (value: number) => {
    const next = clampRailWidth(value);
    const shared = sidebar();
    if (shared?.resize) shared.resize(next);
    else setRailFallbackWidth(next);
  };
  const toggle = () => {
    const shared = sidebar();
    if (shared?.toggle) shared.toggle();
    else setRailFallbackOpen((value) => !value);
  };

  let drag: { x: number; width: number } | undefined;
  const edge = () => left() ? 1 : -1;
  const border = "1px solid color-mix(in srgb, currentColor 10%, transparent)";

  return (
    <div
      style={{
        display: "flex",
        "flex-direction": left() ? "row-reverse" : "row",
        height: "100%",
        "min-height": "0",
        "box-sizing": "border-box",
      }}
    >
      <div
        style={{
          flex: "1",
          "min-width": "0",
          "min-height": "0",
          display: "flex",
          "flex-direction": "column",
        }}
      >
        <RowStyles />
        {props.children}
      </div>

      <Show when={props.panel.placement?.() !== "mobile"}>
        <Show
          when={opened()}
          fallback={
            <div
              style={{
                display: "flex",
                "flex-direction": "column",
                "align-items": "center",
                gap: "6px",
                padding: "4px 3px",
                "flex-shrink": "0",
                "border-left": left() ? undefined : border,
                "border-right": left() ? border : undefined,
              }}
            >
              <props.ui.Tooltip value="Show file tree">
                <props.ui.IconButton icon="file-tree" label="Show file tree" size="small" onClick={toggle} />
              </props.ui.Tooltip>
            </div>
          }
        >
          <div
            role="separator"
            aria-orientation="vertical"
            aria-label="Resize file tree"
            aria-valuemin={RAIL_MIN}
            aria-valuemax={RAIL_MAX}
            aria-valuenow={width()}
            tabIndex={0}
            title="Resize file tree"
            style={{
              width: "5px",
              "flex-shrink": "0",
              cursor: "col-resize",
              "user-select": "none",
              "touch-action": "none",
            }}
            onKeyDown={(event) => {
              if (event.key === "ArrowLeft") resize(width() - edge() * RAIL_STEP);
              else if (event.key === "ArrowRight") resize(width() + edge() * RAIL_STEP);
              else return;
              event.preventDefault();
            }}
            onPointerDown={(event) => {
              drag = { x: event.clientX, width: width() };
              event.currentTarget.setPointerCapture(event.pointerId);
              event.preventDefault();
            }}
            onPointerMove={(event) => {
              if (!drag) return;
              resize(drag.width + edge() * (event.clientX - drag.x));
            }}
            onPointerUp={(event) => {
              drag = undefined;
              if (event.currentTarget.hasPointerCapture(event.pointerId))
                event.currentTarget.releasePointerCapture(event.pointerId);
            }}
            onPointerCancel={() => {
              drag = undefined;
            }}
          />
          <div
            style={{
              width: `${width()}px`,
              // A narrow panel keeps room for the editor.
              "max-width": "60%",
              "flex-shrink": "0",
              display: "flex",
              "flex-direction": "column",
              "min-height": "0",
              "border-left": left() ? undefined : border,
              "border-right": left() ? border : undefined,
            }}
          >
            <TreeRail
              session={props.session}
              actions={props.actions}
              ui={props.ui}
              file={props.file}
              fs={props.fs}
              git={props.git}
              launcher={props.launcher}
              treePosition={props.treePosition}
              active={props.active}
              open={props.open}
              toggle={toggle}
              visible={() => props.panel.visible()}
              sessionDirectory={props.sessionDirectory}
            />
          </div>
        </Show>
      </Show>
    </div>
  );
}

function ProjectAvatar(props: { session: MountedSession }) {
  const project = () => props.session.listedProject ?? props.session.project;
  const icon = () => project()?.icon;
  const image = () => icon()?.override || (!icon()?.color && icon()?.url);
  const name = () => project()?.name || basenameOf(project()?.worktree || props.session.directory);
  const color = () => {
    const value = icon()?.color;
    return value === "mint" ? "cyan" : value === "lime" ? "green" : value || "gray";
  };
  const [failed, setFailed] = createSignal<string>();
  return (
    <span data-component="project-avatar-v2" aria-hidden="true" style={{ "margin-right": "4px" }}>
      <span data-slot="project-avatar-surface" data-variant={color()}>
        <Show when={image() && image() !== failed()} fallback={
          <span data-slot="project-avatar-initial">{Array.from(name())[0]}</span>
        }>
          <img src={image() || undefined} alt="" width={16} height={16} onError={() => setFailed(image() || undefined)} />
        </Show>
      </span>
    </span>
  );
}

function RowStyles() {
  return <style>{`
    .flattree-row {
      display: flex; align-items: center; width: 100%; min-height: 24px;
      box-sizing: border-box; padding: 0 9px; border: 0; border-radius: 6px;
      background: transparent; color: inherit; font: inherit; font-size: 13px;
      cursor: pointer; user-select: none;
    }
    .flattree-row:hover { background: color-mix(in srgb, currentColor 6%, transparent); }
    .flattree-row[data-picked] { background: color-mix(in srgb, currentColor 9%, transparent); }
    .flattree-row[aria-current=true] { background: color-mix(in srgb, currentColor 17%, transparent); }
    .flattree-row:focus-visible { outline: 1px solid var(--v2-border-border-focus, currentColor); outline-offset: -1px; }
    .flattree-context {
      position: fixed; inset: auto; margin: 0; padding: 0; border: none;
      background: transparent; overflow: visible; outline: none;
    }
    .flattree-context [data-component=menu-v2-content] {
      max-height: calc(100vh - 8px); max-width: calc(100vw - 8px);
      overflow-x: hidden; overflow-y: auto;
    }
    .flattree-context button { border: 0; font: inherit; text-align: left; }
    .flattree-context button:is(:hover, :focus-visible) { background: var(--menu-v2-hover); }
    .flattree-context [data-slot=menu-v2-separator] { flex-shrink: 0; width: auto; margin-inline: 0; }
    .flattree-context [data-slot=menu-v2-item-content] { display: block; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
  `}</style>;
}

function secondaryClick(event: MouseEvent) {
  return event.button === 2 || (event.button === 0 && event.ctrlKey && navigator.platform.startsWith("Mac"));
}

function createRowMenu(visible: () => boolean, actions: ActionMenu, select?: (path: string) => void) {
  const [contextItems, setContextItems] = createSignal<ActionItem[]>([]);
  let popup!: HTMLDivElement;
  let trigger: HTMLElement | undefined;

  function closeActions(restoreFocus = false) {
    if (!popup?.matches(":popover-open")) return;
    popup.hidePopover();
    if (restoreFocus) trigger?.focus({ preventScroll: true });
    trigger = undefined;
  }

  // A macOS secondary tap can arrive as contextmenu alone or as a secondary press first.
  // Listen directly on the row, before the host handles bubbling events.
  function pressActions(event: MouseEvent, path: string, target: Target) {
    if (secondaryClick(event)) {
      showActions(event, path, target);
    }
  }

  function showActions(event: MouseEvent, path: string, target: Target) {
    const items = actions(path, target);
    if (!items.length) return;
    event.preventDefault();
    event.stopPropagation();
    const row = event.currentTarget as HTMLElement;
    if (trigger === row && popup.matches(":popover-open")) return;
    trigger = row;
    select?.(path);
    setContextItems(items);
    if (!popup.matches(":popover-open")) popup.showPopover();
    const rect = row.getBoundingClientRect();
    const keyboard = event.clientX === 0 && event.clientY === 0;
    const x = keyboard ? rect.left : event.clientX;
    const y = keyboard ? rect.bottom : event.clientY;
    popup.style.left = `${Math.max(4, Math.min(x, innerWidth - popup.offsetWidth - 4))}px`;
    popup.style.top = `${Math.max(4, Math.min(y, innerHeight - popup.offsetHeight - 4))}px`;
    popup.focus({ preventScroll: true });
  }
  function menuKey(event: KeyboardEvent) {
    if (event.key === "Tab") return closeActions(true);
    if (!["Escape", "ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) return;
    event.preventDefault();
    event.stopPropagation();
    if (event.key === "Escape") return closeActions(true);
    const buttons = Array.from(popup.querySelectorAll("button"));
    const current = buttons.findIndex((button) => button === document.activeElement);
    const last = buttons.length - 1;
    const next = event.key === "Home" ? 0 : event.key === "End" ? last :
      event.key === "ArrowUp" ? (current <= 0 ? last : current - 1) : (current + 1) % buttons.length;
    buttons[next]?.focus();
  }
  onMount(() => {
    // Dismiss on the next press, never on the release that opened the menu.
    const outside = (event: PointerEvent) => { if (!event.composedPath().includes(popup)) closeActions(); };
    const blur = () => closeActions();
    document.addEventListener("pointerdown", outside, true);
    window.addEventListener("blur", blur);
    onCleanup(() => {
      document.removeEventListener("pointerdown", outside, true);
      window.removeEventListener("blur", blur);
    });
  });
  createEffect(() => { if (!visible()) closeActions(); });

  const Popup = () => (
    <div ref={popup} class="flattree-context" popover="manual" role="menu" aria-label="Actions"
      tabIndex={-1} on:keydown={menuKey} on:contextmenu={(event) => event.preventDefault()}>
      <div data-component="menu-v2-content">
        <For each={contextItems()}>{(item) => "label" in item ? (
          <button type="button" role="menuitem" tabIndex={-1} data-component="menu-v2-item"
            onClick={() => { closeActions(true); item.onSelect(); }}>
            <span data-slot="menu-v2-item-content" title={item.label}>{item.label}</span>
          </button>
        ) : <div role="separator" data-slot="menu-v2-separator" />}</For>
      </div>
    </div>
  );
  return { Popup, pressActions, showActions, closeActions };
}

function TreeRail(props: {
  session: MountedSession;
  actions: ActionMenu;
  ui: Ui;
  file: Files;
  fs: FsClient;
  git: ReturnType<typeof createGitDecorations>;
  launcher: () => boolean;
  treePosition: TreePositionStore;
  active: string;
  open: (relative: string) => void;
  toggle: () => void;
  /** Only search while the shared workspace is visible. */
  visible: () => boolean;
  /** The session's own folder; the file model must be rooted there. */
  sessionDirectory: () => string;
}) {
  const [railQuery, setRailQuery] = createSignal("");
  const flatHint = () => flat() ? "Disable compact folders" : "Enable compact folders";
  const excludeHint = () => showExcluded() ? "Hide excluded files and folders" : "Show excluded files and folders";
  const sideHint = () => left() ? "Move tree right" : "Move tree left";
  const [selectedFile, setSelectedFile] = createSignal("");
  const [rootError, setRootError] = createSignal("");
  const [rootBusy, setRootBusy] = createSignal(false);
  const [rootLoaded, setRootLoaded] = createSignal(false);
  // A path the rail refused to follow, said once instead of failing silently.
  const [notice, setNotice] = createSignal("");
  // Folders that resolve outside the session folder; never expanded or merged.
  const [blocked, setBlocked] = createSignal<ReadonlySet<string>>(new Set());

  // The tree is shown only when the host's file model is rooted at the
  // session's own folder; anything else could list paths outside it.
  const scoped = () =>
    sameDirectory(props.file.root, props.sessionDirectory());

  const { found, results, searching, searchError, highlight, setHighlight, picked, exclusions } =
    createFileSearch(() => props.file, () => props.visible() && scoped() ? railQuery().trim() : "");

  const rules = createMemo(() => {
    const settings = treeSettings();
    return {
      include: compileGlobs(settings.compactDirectories.include),
      exceptions: compileGlobs(settings.compactDirectories.exclude),
      separator: settings.compactDirectories.separator,
    };
  });
  const excluded = (path: string) =>
    matchesSelfOrAncestor(exclusions(), path);
  function treeActions(path: string, target: Target) {
    if (!scoped() || !isInsideRelative(path) || excluded(path)) return [];
    return props.actions(canonicalPath(path, props.file.root), target);
  }
  const visible = () => props.visible();
  const { Popup, pressActions, showActions } = createRowMenu(visible, treeActions, setSelectedFile);
  const compactable = (path: string) =>
    flat() &&
    matchesAncestor(rules().include, path) &&
    !matchesSelfOrAncestor(rules().exceptions, path) &&
    !blocked().has(path);

  // Matches the exclusion rules removed; out-of-root paths are not counted here.
  const hidden = () =>
    found().filter((path) => isInsideRelative(path) && excluded(path)).length;

  const activeRelative = () =>
    insideRoot(props.file.root, props.active) ?? "";
  const searchingNow = () => railQuery().trim().length > 0;

  // Read the host's loaded folders and their expansion on every render, so a
  // toggle, a finished load or a filesystem change updates the rows.
  // flattenTree calls these callbacks synchronously inside the memo; the rule
  // cannot see through the higher-order call.
  /* eslint-disable solid/reactivity -- callbacks execute inside this memo */
  const tree = createMemo(() => {
    if (!scoped()) return { rows: [] as TreeRow[], truncated: false };
    return flattenTree(
      (path) =>
        (props.file.tree.list(path) ?? []).map((node) => ({
          name: node.name,
          path: node.path,
          dir: node.type === "directory",
          ignored: node.ignored,
        })),
      (path) => props.file.tree.state(path)?.expanded === true,
      (path) => props.file.tree.state(path),
      MAX_TREE_ROWS,
      {
        excluded,
        compactable,
        separator: rules().separator,
      },
    );
  });
  /* eslint-enable solid/reactivity */

  // Canonical containment answers, per root. A folder or file reached through
  // a symlink that leaves the session folder is not followed.
  let guardRoot = "";
  const guard = new Map<string, Promise<boolean>>();
  const inflight = new Set<string>();

  function resetGuard() {
    guard.clear();
    inflight.clear();
    setBlocked(new Set<string>());
    setNotice("");
  }

  // Only folder answers are cached, and only while they are pending or true: a
  // refusal is asked again next time, and opening a file always asks afresh.
  function contained(relative: string, fresh = false) {
    const base = props.file.root;
    if (guardRoot !== base) {
      resetGuard();
      guardRoot = base;
    }
    if (!isInsideRelative(relative)) return Promise.resolve(false);
    const ask = () =>
      props.fs
        .contained({ path: canonicalPath(relative, base), root: base })
        .catch(() => false);
    if (fresh) return ask();
    let answer = guard.get(relative);
    if (!answer) {
      answer = ask();
      guard.set(relative, answer);
      void answer.then((inside) => {
        if (!inside && guard.get(relative) === answer) guard.delete(relative);
      });
    }
    return answer;
  }

  /** Expand a folder after its real path proved to be inside the session folder. */
  async function expandSafely(path: string, wanted?: () => boolean, fromClick = false) {
    const base = props.file.root;
    if (!fromClick && inflight.has(path)) return false;
    if (!fromClick) inflight.add(path);
    try {
      const inside = await contained(path);
      // The session moved while the answer was on its way.
      if (disposed || props.file.root !== base || !scoped() || excluded(path) || wanted?.() === false) return false;
      if (!inside) {
        setBlocked((current) => new Set(current).add(path));
        setNotice(`Not expanded: ${path} resolves outside the session folder.`);
        return false;
      }
      props.file.tree.expand(path);
      return true;
    } finally {
      if (!fromClick) inflight.delete(path);
    }
  }

  async function loadRoot(force = false) {
    const base = props.file.root;
    if (!scoped()) return;
    if (force) {
      resetGuard();
      props.git.refresh();
    }
    void props.git.discover(base);
    setRootBusy(true);
    try {
      // Only the root's own entries: folders load when they are expanded.
      await props.file.tree.sync("", force ? { force: true } : undefined);
      if (props.file.root !== base) return;
      setRootError("");
      setRootLoaded(true);
    } catch (error) {
      if (props.file.root === base) setRootError(explain(error));
    } finally {
      if (props.file.root === base) setRootBusy(false);
    }
  }

  function changeQuery(value: string) {
    setRailQuery(value);
  }

  let disposed = false;
  let listing: HTMLDivElement | undefined;
  const [revealing, setRevealing] = createSignal("");
  const [restoringFolder, setRestoringFolder] = createSignal("");
  let clickedFolder = false;
  let folderClick = 0;
  createEffect(on(activeRelative, (file) => {
    setSelectedFile("");
    if (file) setRailQuery("");
  }));
  createEffect(() => {
    const file = activeRelative();
    if (props.visible() && scoped() && file && !excluded(file)) {
      setRevealing(file);
    } else setRevealing("");
  });

  createEffect(() => {
    const file = revealing();
    if (!file || !rootLoaded() || searchingNow()) return;
    if (tree().rows.some((row) => row.path === file && !row.dir)) {
      const frame = requestAnimationFrame(() => {
        listing?.querySelector('[aria-current="true"]')?.scrollIntoView({ block: "nearest", inline: "nearest" });
        setRevealing("");
      });
      onCleanup(() => cancelAnimationFrame(frame));
      return;
    }
    const treeModel = props.file.tree;
    const next = revealStep(file, (dir) => treeModel.state(dir));
    const wanted = () => revealing() === file;
    if (next && !blocked().has(next)) void expandSafely(next, wanted);
  });

  createEffect(on(
    () => [props.launcher() && props.visible() && scoped(), props.treePosition.ready()] as const,
    ([shown, ready]) => {
      if (!shown) {
        clickedFolder = false;
        setRestoringFolder("");
      } else if (ready && !clickedFolder) {
        const path = props.treePosition.value?.folder ?? "";
        setRestoringFolder(isInsideRelative(path) ? path : "");
      }
    },
  ));

  createEffect(() => {
    const folder = restoringFolder();
    if (!folder || !rootLoaded() || rootError() || searchingNow() || excluded(folder)) return;
    const model = props.file.tree;
    const next = revealStep(folder, (dir) => model.state(dir), true);
    if (!next) {
      const parentsLoaded = ancestorsOf(folder).every((dir) => {
        const state = model.state(dir);
        return state?.expanded && state.loaded && !state.loading && !state.error;
      });
      if (parentsLoaded && model.state(folder)?.expanded) setRestoringFolder("");
      return;
    }
    const parent = folderOfTreePath(next);
    if (!model.list(parent).some((entry) => entry.type === "directory" && sameTreePath(entry.path, next))) {
      setRestoringFolder("");
      return;
    }
    if (!blocked().has(next)) {
      const wanted = () => restoringFolder() === folder && props.launcher() && props.visible();
      void expandSafely(next, wanted);
    }
  });

  // An expanded compact row probes one folder further each time a level loads,
  // until the chain branches or reaches MAX_CHAIN. Only the visible rail asks.
  createEffect(() => {
    if (!props.visible()) return;
    const pending = pendingChainExpansions(
      tree().rows,
      // eslint-disable-next-line solid/reactivity -- called synchronously inside this effect
      (path) => props.file.tree.state(path)?.expanded === true,
    );
    for (const path of pending)
      if (!blocked().has(path)) void expandSafely(path);
  });

  createEffect(() => {
    if (!props.visible() || !scoped()) return;
    const root = props.file.root;
    const git = props.git;
    // The host may restore expanded folders without invoking our click handler.
    for (const row of tree().rows) {
      if (!row.dir || !row.expanded) continue;
      for (const dir of row.chain) void git.discover(canonicalPath(dir, root));
    }
  });

  async function toggleFolder(row: TreeRow) {
    setRevealing("");
    setRestoringFolder("");
    const remember = props.launcher();
    if (remember) clickedFolder = true;
    const click = ++folderClick;
    if (row.expanded) {
      props.file.tree.collapse(row.path);
      if (remember) props.treePosition.update((draft) => {
        if (draft.folder === row.path || draft.folder.startsWith(`${row.path}/`)) {
          draft.folder = folderOfTreePath(row.path);
        }
      });
      return;
    }

    // Expanding loads the folder's entries by default, as the app's own tree does.
    const expanded = await expandSafely(row.path, undefined, true);
    if (expanded && remember && click === folderClick && props.launcher()) {
      props.treePosition.set({ folder: row.end });
    }
  }

  function choose(path: string | undefined) {
    if (!path || !isInsideRelative(path) || excluded(path)) return;
    const base = props.file.root;
    // eslint-disable-next-line solid/reactivity -- reads the current root to drop a stale answer
    void contained(path, true).then((inside) => {
      if (disposed || props.file.root !== base || excluded(path)) return;
      if (!inside) {
        setNotice(`Not opened: ${path} resolves outside the session folder.`);
        return;
      }
      setNotice("");
      setRailQuery("");
      setRevealing(path);
      props.open(path);
    });
  }

  function onFilterKeyDown(event: KeyboardEvent) {
    if (!searchingNow()) return;
    if (event.key === "Escape") {
      event.preventDefault();
      changeQuery("");
      return;
    }
    const files = results();
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      setHighlight(
        nextItem(
          files,
          highlight(),
          event.key === "ArrowDown" ? 1 : -1,
        ),
      );
      return;
    }
    if (event.key === "Enter") {
      event.preventDefault();
      choose(picked());
    }
  }

  // The workspace root changes when a session moves; reload its first level.
  createEffect(
    on(
      () => [props.file.root, scoped()] as const,
      () => {
        setRootLoaded(false);
        setRootError("");
        resetGuard();
        void loadRoot();
      },
    ),
  );

  onCleanup(() => {
    disposed = true;
  });

  const note = (text: string, error = false) => (
    <div
      role={error ? "alert" : "status"}
      style={{
        padding: "8px 10px",
        "font-size": "11.5px",
        opacity: error ? "0.9" : "0.6",
      }}
    >
      {text}
    </div>
  );

  return (
    <div
      style={{
        display: "flex",
        "flex-direction": "column",
        "min-height": "0",
        height: "100%",
      }}
    >
      <div
        style={{
          display: "flex",
          gap: "4px",
          "align-items": "center",
          "flex-wrap": "wrap",
          padding: "4px 6px",
          "border-bottom":
            "1px solid color-mix(in srgb, currentColor 10%, transparent)",
        }}
      >
        <ProjectAvatar session={props.session} />
        <span
          title={props.file.root}
          style={{
            flex: "1",
            "min-width": "0",
            overflow: "hidden",
            "text-overflow": "ellipsis",
            "white-space": "nowrap",
            "font-size": "12px",
            "font-weight": "400",
          }}
        >
          {basenameOf(props.file.root) || props.file.root}
        </span>
        <props.ui.Tooltip value="Session folder actions" placement="bottom">
          <props.ui.Menu label="Session folder actions" disabled={!scoped()}
            items={scoped() ? props.actions(props.sessionDirectory(), "folder") : []} />
        </props.ui.Tooltip>
        <props.ui.Tooltip value="Refresh files" placement="bottom">
          <props.ui.IconButton icon="outline-rotate-clockwise" label="Refresh files" size="small"
            busy={rootBusy()} onClick={() => void loadRoot(true)} />
        </props.ui.Tooltip>
        <props.ui.Tooltip value={excludeHint()} placement="bottom">
          <props.ui.IconButton icon={showExcluded() ? "outline-eye" : "outline-eye-slash"}
            label={excludeHint()} pressed={showExcluded()} size="small" onClick={() => setShowExcluded(!showExcluded())} />
        </props.ui.Tooltip>
        <props.ui.Tooltip value={flatHint()} placement="bottom">
          <props.ui.IconButton icon="collapse" label={flatHint()} pressed={flat()} size="small" onClick={() => setFlat(!flat())} />
        </props.ui.Tooltip>
        <props.ui.Tooltip value={sideHint()} placement="bottom">
          <props.ui.IconButton icon={left() ? "layout-left" : "layout-right"} label={sideHint()}
            pressed={left()} size="small" onClick={() => setLeft(!left())} />
        </props.ui.Tooltip>
        <props.ui.Tooltip value="Hide file tree" placement="bottom">
          <props.ui.IconButton icon={left() ? "chevron-left" : "chevron-right"}
            label="Hide file tree" size="small" onClick={props.toggle} />
        </props.ui.Tooltip>
      </div>

      <Popup />
      <div style={{ padding: "6px" }} onKeyDown={onFilterKeyDown}>
        <props.ui.TextInput
          value={railQuery()}
          onInput={changeQuery}
          label="Filter files in this session"
          placeholder="Filter files"
          type="search"
          class="w-full"
        />
      </div>

      <div
        ref={(element) => (listing = element)}
        style={{
          flex: "1",
          "min-height": "0",
          "overflow-y": "auto",
          padding: "2px 4px 8px",
        }}
      >
        <Show when={notice()}>{note(notice(), true)}</Show>
        <Show
          when={scoped()}
          fallback={note(
            `The file model is rooted at ${props.file.root || "an unknown folder"}, not at this session's folder ${props.sessionDirectory()}. The tree is hidden so it cannot list paths outside the session.`,
            true,
          )}
        >
          <Show
            when={searchingNow()}
            fallback={
              <>
                <Show when={rootBusy() && tree().rows.length === 0}>
                  {note("Loading…")}
                </Show>
                <Show when={rootError()}>
                  {note(`Could not read this folder: ${rootError()}`, true)}
                </Show>
                <Show
                  when={rootLoaded() && !rootError() && tree().rows.length === 0}
                >
                  {note("No files to show. Check Settings → Flattree editor.")}
                </Show>
                <For each={tree().rows}>
                  {(row) => {
                    const selected = () =>
                      !row.dir && sameTreePath(row.path, activeRelative());
                    return (
                      <button type="button" class="flattree-row"
                        aria-current={selected() ? "true" : undefined}
                        data-picked={selectedFile() === row.end ? "" : undefined}
                        aria-expanded={row.dir ? row.expanded : undefined}
                        on:mousedown={(event) => pressActions(event, row.end, row.dir ? "folder" : "file")}
                        on:contextmenu={(event) => showActions(event, row.end, row.dir ? "folder" : "file")}
                          onClick={(event) => {
                            if (secondaryClick(event)) return;
                            if (row.dir) {
                               if (event.detail <= 1) void toggleFolder(row);
                              return;
                            }
                            if (event.detail === 1) setSelectedFile(row.path);
                            // Keyboard activation has no pointer clicks.
                            if (event.detail === 0 || event.detail === 2) choose(row.path);
                          }}
                        >
                          <span
                            title={row.chain.length > 1 ? row.end : undefined}
                            style={{
                              display: "flex",
                              gap: "6px",
                              width: "100%",
                              "min-width": "0",
                              "align-items": "center",
                              "text-align": "left",
                              "padding-left": `${row.depth * 12}px`,
                              opacity: row.ignored ? "0.45" : undefined,
                            }}
                          >
                            <span
                              style={{
                                display: "flex",
                                width: "14px",
                                "flex-shrink": "0",
                                opacity: "0.6",
                              }}
                            >
                              <Show when={row.dir}>
                                <props.ui.Icon
                                  name={
                                    row.expanded
                                      ? "chevron-down"
                                      : "chevron-right"
                                  }
                                  size="small"
                                />
                              </Show>
                            </span>
                            <span
                              style={{
                                display: "flex",
                                "flex-shrink": "0",
                                // Folders read as amber, files stay neutral.
                                color: row.dir
                                  ? "var(--color-folder, #d9a441)"
                                  : undefined,
                              }}
                            >
                              {row.dir ? <props.ui.Icon name="folder" size="small" /> : <FileIcon path={row.path} />}
                            </span>
                            <span
                              style={{
                                overflow: "hidden",
                                "text-overflow": "ellipsis",
                                "white-space": "nowrap",
                                "font-weight": row.dir ? "600" : undefined,
                                color: props.git.color(row.end, row.dir ? row.chain : undefined),
                              }}
                            >
                              {row.name}
                            </span>
                            <Show when={row.loading}>
                              <span style={{ "font-size": "11px", opacity: "0.5" }}>
                                …
                              </span>
                            </Show>
                          </span>
                      </button>
                    );
                  }}
                </For>
                <Show when={tree().truncated}>
                  {note(`Showing the first ${tree().rows.length} entries.`)}
                </Show>
              </>
            }
          >
            <Show when={searching()}>{note("Searching…")}</Show>
            <Show when={searchError()}>
              {note(`Search failed: ${searchError()}`, true)}
            </Show>
            <Show
              when={
                !searching() &&
                !searchError() &&
                results().length === 0 &&
                found().length === 0
              }
            >
              {note(`No files match “${railQuery().trim()}”.`)}
            </Show>
            <Show when={!searching() && hidden() > 0}>
              {note(
                found().length >= SEARCH_LIMIT
                  ? `Tree exclusions hid ${hidden()} of the first ${found().length} matches. Refine the query to see more.`
                  : `Tree exclusions hid ${hidden()} of ${found().length} matches.`,
              )}
            </Show>
            <For each={results()}>
              {(path) => {
                const selected = () => picked() === path;
                return (
                  <button type="button" class="flattree-row"
                    aria-current={sameTreePath(path, activeRelative()) ? "true" : undefined}
                    data-picked={selected() ? "" : undefined}
                    on:mousedown={(event) => pressActions(event, path, "file")}
                    on:contextmenu={(event) => showActions(event, path, "file")}
                    onMouseEnter={() => setHighlight(path)}
                    onClick={(event) => { if (!secondaryClick(event)) choose(path); }}
                  >
                      <span
                        style={{
                          display: "flex",
                          gap: "8px",
                          width: "100%",
                          "min-width": "0",
                          "align-items": "center",
                          "text-align": "left",
                        }}
                      >
                        <FileIcon path={path} />
                        <span
                          style={{
                            overflow: "hidden",
                            "text-overflow": "ellipsis",
                            "white-space": "nowrap",
                          }}
                        >
                          {basenameOf(path)}
                        </span>
                        <span
                          style={{
                            flex: "1",
                            "min-width": "0",
                            opacity: "0.45",
                            "font-size": "11px",
                            "text-align": "right",
                            overflow: "hidden",
                            "text-overflow": "ellipsis",
                            "white-space": "nowrap",
                          }}
                        >
                          {folderOfTreePath(path)}
                        </span>
                      </span>
                  </button>
                );
              }}
            </For>
          </Show>
        </Show>
      </div>
    </div>
  );
}

const settingsInput: JSX.CSSProperties = {
  width: "100%", "box-sizing": "border-box", padding: "6px 8px", resize: "vertical",
  border: "1px solid var(--v2-border-border-base, currentColor)", "border-radius": "6px",
  background: "var(--v2-background-bg-base, Canvas)", color: "var(--v2-text-text-base, CanvasText)",
  "-webkit-text-fill-color": "currentColor", "caret-color": "currentColor", cursor: "text",
  "font-family": "var(--font-family-mono, monospace)", "font-size": "13px", "line-height": "1.5",
};

/** A multiline pattern field for a settings row; one glob per line. */
function PatternField(props: {
  label: string;
  value: string;
  onInput: (value: string) => void;
}) {
  const invalid = () =>
    patternLines(props.value)
      .map((line) => ({ line, problem: globProblem(line) }))
      .filter((entry) => entry.problem);
  return (
    <div style={{ width: "min(240px, 32vw)" }}>
      <textarea
        aria-label={props.label}
        value={props.value}
        rows={5}
        spellcheck={false}
        onInput={(event) => props.onInput(event.currentTarget.value)}
        style={settingsInput}
      />
      <For each={invalid()}>
        {(entry) => (
          <span style={{ "font-size": "11.5px", color: "var(--color-danger, #f85149)" }}>
            Ignored “{entry.line}”: {entry.problem}.
          </span>
        )}
      </For>
    </div>
  );
}

export default Plugin.define({
  stores: {
    preferences: Store.global(Preferences, defaults),
    treePosition: Store.session(TreePosition, { folder: "" }),
  },
  i18n: {
    en: {
      title: EDITOR_TITLE,
      command: "Open Flattree editor",
      menu: EDITOR_TITLE,
    },
  },
  setup(ctx) {
    const [lineNavigation, setLineNavigation] = createSignal<LineNavigation>();
    let lineOrder = 0;

    function cancelLineNavigation() {
      setLineNavigation(undefined);
      return ++lineOrder;
    }

    let browseOrder = 0;
    let openedBrowseOrder = 0;
    function openBrowse(session: MountedSession, path: string, background = false, order = ++browseOrder) {
      if (order < openedBrowseOrder) return;
      openedBrowseOrder = order;
      setBrowsePath(session, path, { path });
      ctx.layout.open(keyFor(BROWSER), session, { tab: "select", background });
    }

    async function existingFilePath(session: MountedSession, absolute: string) {
      // Reuse a known buffer if the link uses a different spelling of the same file.
      const paths = new Set(drafts.keys());
      for (const id of ctx.layout.stored(session)) {
        if (id.startsWith("file:")) paths.add(id.slice("file:".length));
      }
      if (paths.has(absolute)) return absolute;
      for (const path of paths) {
        if (await fs.sameFile({ a: path, b: absolute })) return path;
      }
      return legacyPaths.lookup(absolute, (a) => fs.sameFile({ a, b: absolute }));
    }

    console.log(`[flattree-editor] ${GUI_VERSION}`);
    createEffect(() => { setLight(ctx.appearance.mode() === "light"); });
    const fs = ctx.main(Fs);
    const histories = searchHistories();
    createEffect(() => histories.retain(new Set(ctx.sessions.list().map((session) => session.key))));
    let source: { visit: object; id: string; field: HTMLTextAreaElement } | undefined;
    let focusFrame = 0;
    function activate(session: MountedSession, id: string) {
      cancelAnimationFrame(focusFrame);
      if (!id.startsWith("file:") || !session.server.local) return;
      const previous = document.activeElement;
      const visit = session.visit;
      // The host may focus the tab trigger one frame after selecting the panel.
      focusFrame = requestAnimationFrame(() => {
        focusFrame = requestAnimationFrame(() => {
          if (source?.visit !== visit || source.id !== id || ctx.sessions.current()?.visit !== visit || ctx.dialogs.active()) return;
          const active = document.activeElement;
          if (active !== previous && active !== document.body &&
              active?.querySelector("[data-flattree-tab]")?.getAttribute("data-flattree-tab") !== id) return;
          source.field.focus({ preventScroll: true });
        });
      });
    }

    // Reselecting a tab does not fire Panel.focus. Include the trigger's padding,
    // but ignore nested controls such as the close button.
    function reselect(event: MouseEvent) {
      if (!(event.target instanceof Element) || event.button !== 0) return;
      const trigger = event.target.closest('[role="tab"], button, [role="button"]');
      const label = event.target.closest("[data-flattree-tab]") ?? trigger?.querySelector("[data-flattree-tab]");
      const id = label?.getAttribute("data-flattree-tab");
      const session = ctx.sessions.current();
      if (id && session && source?.id === id && source.visit === session.visit) activate(session, id);
    }
    window.addEventListener("click", reselect, true);
    onCleanup(() => {
      window.removeEventListener("click", reselect, true);
      cancelAnimationFrame(focusFrame);
    });
    onCleanup(listenForDoubleShift(window, () => {
      const session = ctx.sessions.current();
      const screen = ctx.screen.current();
      if (!session?.server.local || !screen || ctx.dialogs.active()) return;
      const root = session.directory;
      const current = () => ctx.sessions.current()?.visit === session.visit &&
        ctx.screen.current() === screen && sameDirectory(screen.file.root, root);
      if (!current()) return;
      const initial = selectedText(document);
      const history = histories.forSession(session.key);
      ctx.dialogs.open((dialog) => {
        const [value, setValue] = createSignal(initial);
        const close = () => dialog.close();
        createEffect(() => { if (!current()) close(); });
        return (
          <ctx.ui.Dialog title="Quick Open" size="fit">
            <PathSearch ui={ctx.ui} history={history}
              file={screen.file} session={session} fs={fs} value={value()} change={setValue}
              browse={(path) => {
                if (!current()) return;
                close();
                cancelLineNavigation();
                openBrowse(session, path);
              }}
              dialog={{ close, resolve: (path) => existingFilePath(session, path) }}
              submit={close}
              open={(path) => {
                if (!current()) return;
                close();
                cancelLineNavigation();
                ctx.layout.open(tabKey(path), session, { tab: "select" });
                activate(session, tabId(path));
              }} />
          </ctx.ui.Dialog>
        );
      });
    }));
    const prefs = ctx.stores.preferences;
    const configuration = createMemo(() => parseActionsJSON(prefs.value.actionsJSON));
    const running = new Set<string>();

    function actionMenu(session: MountedSession, path: string, target: Target, file: Files, open: (path: string) => void, refresh: () => void): ActionItem[] {
      if (!session.server.local || !path) return [];
      const inSession = !!insideRoot(session.directory, path) || (target === "folder" && sameDirectory(session.directory, path));
      const text = prefs.value.actionsJSON;
      const actions = inSession ? configuration().actions : [];
      const run = async (action: Action) => {
        if (running.has(session.key)) throw new Error("Another action is running in this session.");
        const validate = () => {
          const current = ctx.sessions.current();
          if (current?.visit !== session.visit || current.key !== session.key || current.directory !== session.directory ||
            !current.server.local || prefs.value.actionsJSON !== text || ctx.signal.aborted) {
            throw new Error("Session or action settings changed. Reopen the menu.");
          }
        };
        running.add(session.key);
        try {
          validate();
          const subject = target === "file" && !isFileAction(action) ? parentOf(path) : path;
          const inputs = { prompt: "", message: "", description: "" };
          for (const name of ["prompt", "message", "description"] as const) {
            if (!action.command.some((arg) => arg.includes(`{${name}}`))) continue;
            const value = await ctx.dialogs.prompt({ title: `${action.label} — ${name} (${basenameOf(subject)})`, submit: "OK" });
            if (value === undefined) return;
            validate();
            inputs[name] = value;
          }
          if (action.confirm && !await ctx.dialogs.confirm({ title: action.label, description: subject, confirm: "Run", danger: true })) return;
          validate();
          const command = await ctx.main(Actions).prepare({
            configuration: text, index: actions.indexOf(action), path, root: session.directory, folder: target === "folder", ...inputs,
          });
          if (command) {
            validate();
            await runSessionAction(session, action.label, command, ctx.signal, validate);
            refresh();
          }
        } finally {
          running.delete(session.key);
        }
      };
      const custom = actionsFor(actions, target).map<ActionItem>((item) => "command" in item ? {
        label: item.label,
        onSelect: () => { void run(item).catch((error) => ctx.toast.show({ title: item.label, description: String(error), variant: "error" })); },
      } : { type: "separator" });
      const showInManager = async () => {
        const desktop = ctx.desktop;
        if (target === "folder" && (!desktop || !await ctx.main(Actions).checkFolder({ root: session.directory, path }))) {
          throw new Error("Folder unavailable in this session.");
        }
        const current = ctx.sessions.current();
        if (current?.visit !== session.visit || current.directory !== session.directory) {
          throw new Error("Session changed. Reopen the menu.");
        }
        if (target === "folder" && desktop) await desktop.launch(path);
        else if (!await fs.reveal({ path, base: session.directory })) throw new Error("Could not open the file manager.");
      };
      const report = (error: unknown) => ctx.toast.show({ title: "Action failed", description: String(error), variant: "error" });
      const mac = ctx.desktop?.os === "macos";
      const label = target === "file" ? (mac ? "Show in Finder" : "Reveal in file manager") : (mac ? "Open in Finder" : "Open in file manager");
      if (custom.length) custom.push({ type: "separator" });
      const root = session.directory;
      const folder = target === "folder";
      const current = () => {
        const active = ctx.sessions.current();
        return active?.visit === session.visit && active.directory === root && active.server.local &&
          sameDirectory(file.root, root) && !ctx.signal.aborted;
      };
      const manage = async (operation: "file" | "folder" | "delete") => {
        if (!current()) throw new Error("Session changed. Reopen the menu.");
        if (running.has(session.key)) throw new Error("Another action is running in this session.");
        const api = ctx.main(Actions);
        const removing = operation === "delete";
        const parent = removing ? parentOf(path) : path;
        const relative = sameDirectory(root, parent) ? "" : insideRoot(root, parent);
        if (relative === undefined) throw new Error("Folder outside this session.");
        running.add(session.key);
        try {
          if (removing) {
            const affected = (candidate: string) => sameDirectory(path, candidate) || (folder && !!insideRoot(path, candidate));
            const checkDrafts = async () => {
              for (const candidate of drafts.keys()) {
                if (affected(candidate) || (folder
                  ? await fs.contained({ path: candidate, root: path })
                  : await fs.sameFile({ a: candidate, b: path }))) {
                  throw new Error(`Save or discard changes first: ${candidate}`);
                }
              }
            };
            await checkDrafts();
            const expected = await api.inspect({ root, path, folder });
            if (!current()) return;
            const confirmed = await ctx.dialogs.confirm({
              title: folder ? "Delete folder and all its contents?" : "Delete file?",
              description: `Permanently delete ${path}${folder ? " and everything inside it" : ""}. This cannot be undone.`,
              confirm: "Delete", danger: true,
            });
            if (!confirmed || !current()) return;
            await checkDrafts();
            if (!current()) return;
            await api.remove({ root, path, folder, expected });
            if (!current()) return;
            for (const id of ctx.layout.stored(session)) {
              const candidate = pathFromId(id, root);
              if (candidate && affected(candidate) && !drafts.has(candidate)) ctx.layout.close(keyFor(id), session);
            }
            legacyPaths.remove(affected);
          } else {
            const name = await ctx.dialogs.prompt({ title: operation === "folder" ? "New folder" : "New file", description: path, submit: "Create" });
            if (name === undefined || !current()) return;
            const created = await api.create({ root, path, name: name.trim(), folder: operation === "folder" });
            if (!current()) return;
            if (operation === "file") open(created);
            if (relative) file.tree.expand(relative, { list: false });
          }
          refresh();
          await file.tree.sync(relative, { force: true });
        } finally {
          running.delete(session.key);
        }
      };
      if (inSession && sameDirectory(root, file.root)) {
        if (folder) custom.push(
          { label: "New file…", onSelect: () => { void manage("file").catch(report); } },
          { label: "New folder…", onSelect: () => { void manage("folder").catch(report); } },
        );
        if (!sameDirectory(root, path)) custom.push({
          label: folder ? "Delete folder…" : "Delete file…", onSelect: () => { void manage("delete").catch(report); },
        });
        custom.push({ type: "separator" });
      }
      return [
        ...custom,
        { label, onSelect: () => { void showInManager().catch(report); } },
        { label: "Copy path", onSelect: () => { void ctx.system.copy(path).catch(report); } },
      ];
    }

    const switches = [
      { id: "lineNumbers", title: "Line numbers", checked: lineNumbers, change: setLineNumbers },
      { id: "wordWrap", title: "Word wrap", checked: wordWrap, change: setWordWrap },
      { id: "autoSave", title: "Auto save", checked: autoSave, change: setAutoSave, description: "Save after a pause. Ctrl/Cmd+S saves immediately." },
      { id: "useTabs", title: "Use tabs instead of spaces", checked: useTabs, change: setUseTabs, description: "Default when the file has no clear indentation style." },
      { id: "flat", title: "Flat: compact directory chains", checked: flat, change: setFlat },
      { id: "showExcluded", title: "Show excluded files and folders", checked: showExcluded, change: setShowExcluded, description: "Bypass exclusions in the tree, Browse, and file searches without clearing the rules." },
      { id: "treeLeft", title: "Show file tree on the left", checked: left, change: setLeft, keywords: "right position sidebar" },
    ];
    const patterns = [
      { id: "exclude", title: "Tree exclusions", description: "Hide matching files and folders in the tree, Browse, and file searches. One session-relative glob per line." },
      { id: "include", title: "Compact folders below", description: "Merge single-child chains below matching folders. Clear to disable compaction." },
      { id: "exceptions", title: "Never compact", description: "Keep matching folders and their subtrees expanded into separate rows." },
    ] as const;
    const separatorEntry = { id: "separator", title: "Compaction separator" };
    ctx.add(SettingsPage, {
      id: PLUGIN,
      icon: "file-tree",
      title: "Flattree editor",
      entries: [
        ...switches.map(({ id, title, description, keywords }) => ({ id, title, description, keywords })),
        ...patterns,
        separatorEntry,
        { id: "tabWidth", title: "Spaces per tab", keywords: "indentation width" },
        { id: "flattree-actions", title: "Custom actions JSON", keywords: "context menu command folder file" },
      ],
      render: () => {
        const initial = treeSettings();
        const [exclude, setExclude] = createSignal(initial.exclude.join("\n"));
        const [include, setInclude] = createSignal(
          initial.compactDirectories.include.join("\n"),
        );
        const [exceptions, setExceptions] = createSignal(
          initial.compactDirectories.exclude.join("\n"),
        );
        const [separator, setSeparator] = createSignal(
          initial.compactDirectories.separator,
        );
        const fields = {
          exclude: [exclude, setExclude], include: [include, setInclude], exceptions: [exceptions, setExceptions],
        } as const;
        const apply = () =>
          saveTreeSettings({
            exclude: patternLines(exclude()),
            compactDirectories: {
              include: patternLines(include()),
              exclude: patternLines(exceptions()),
              separator: separator(),
            },
          });
        const reset = () => {
          const defaults = DEFAULT_TREE_SETTINGS;
          setExclude(defaults.exclude.join("\n"));
          setInclude(defaults.compactDirectories.include.join("\n"));
          setExceptions(defaults.compactDirectories.exclude.join("\n"));
          setSeparator(defaults.compactDirectories.separator);
          apply();
        };

        return (
          <ctx.ui.SettingsLayout title="Flattree editor">
            <ctx.ui.SettingsSection title="Editor and file tree">
              <For each={switches}>{(item) => (
                <ctx.ui.SettingsRow id={item.id} title={item.title} description={item.description}>
                  <ctx.ui.Switch label={item.title} hideLabel checked={item.checked()} onChange={item.change} />
                </ctx.ui.SettingsRow>
              )}</For>
              <ctx.ui.SettingsRow id="tabWidth" title="Spaces per tab">
                <ctx.ui.Select label="Spaces per tab" value={tabWidth()} options={widths.map(value => ({ value, label: value }))}
                  onChange={(value) => {
                    setTabWidth(value);
                    try { localStorage.setItem(widthKey, value); } catch { /* In-memory preference. */ }
                  }} />
              </ctx.ui.SettingsRow>
            </ctx.ui.SettingsSection>
            <ctx.ui.SettingsSection title="File tree rules" footer={<ctx.ui.Button onClick={reset}>Reset tree rules</ctx.ui.Button>}>
              <For each={patterns}>{(item) => (
                <ctx.ui.SettingsRow id={item.id} title={item.title} description={item.description}>
                  <PatternField label={item.title} value={fields[item.id][0]()} onInput={(value) => {
                    fields[item.id][1](value);
                    apply();
                  }} />
                </ctx.ui.SettingsRow>
              )}</For>
              <ctx.ui.SettingsRow id={separatorEntry.id} title={separatorEntry.title}
                description={separator() !== treeSettings().compactDirectories.separator
                  ? `In effect: “${treeSettings().compactDirectories.separator}”. Line breaks and slashes are removed; empty means “.”.` : undefined}>
                <ctx.ui.TextInput label={separatorEntry.title} value={separator()} placeholder="." onInput={(value) => {
                  setSeparator(value);
                  apply();
                }} />
              </ctx.ui.SettingsRow>
            </ctx.ui.SettingsSection>
            <ctx.ui.SettingsSection title="Custom actions">
              <div data-action="flattree-actions" style={{ padding: "12px", "font-size": "12px" }}>
                <p>One JSON array. Each command item is one argument. Use {"{path}"} for a file and {"{repository}"} for its nearest repository.
                  Commands without {"{path}"} appear in both menus. Use {"{folder}"} for the selected or parent folder.
                  Add <code>{'{"label":"-"}'}</code> for a separator.
                  Variables: {"{path}, {folder}, {repository}, {prompt}, {message}, {description}"}.
                  Set local to true for a Desktop app, confirm to true to ask first. Commands use saved files.</p>
                <textarea aria-label="Custom actions JSON" rows={14} spellcheck={false} value={prefs.value.actionsJSON}
                  aria-invalid={!!configuration().error} style={settingsInput}
                  onInput={(event) => {
                    const value = event.currentTarget.value;
                    prefs.update((draft) => { draft.actionsJSON = value; });
                  }} />
                <Show when={configuration().error}><p role="alert">{configuration().error}</p></Show>
              </div>
            </ctx.ui.SettingsSection>
          </ctx.ui.SettingsLayout>
        );
      },
    });

    const launcherLabel = () => (
      <span style={{ display: "inline-flex", "align-items": "center", gap: "5px" }}>
        <ctx.ui.Icon name={EDITOR_ICON} size="small" />
        {ctx.t("menu")}
      </span>
    );
    ctx.add(Panel, {
      id: "editor",
      region: "side",
      // `wide` is the supported ask for the wider session minimum; `width` was
      // never part of Panel and was silently ignored.
      wide: true,
      focus(input) {
        if (!input.restored) activate(input.session, input.tab.id);
      },
      enter(input) {
        activate(input.session, input.tab.id);
      },
      // Relative and absolute ids are the same file; rewrite them to one form.
      normalize: ({ id, session }) => {
        if (!id.startsWith("file:")) return id;
        return tabId(
          canonicalPath(id.slice("file:".length), session.directory),
        );
      },
      list: (input) => {
        // Subscribed so a dirty dot appears without reopening the panel.
        tick();

        const tab = launcherTab(input.open);
        const launcher = tab && { ...tab, label: launcherLabel };
        const tabs: PanelTab[] = launcher ? [launcher] : [];

        try {
          for (const id of input.open) {
            if (!id.startsWith("file:")) continue;
            const path = pathFromId(id, input.session.directory);
            const dirty = drafts.has(path);
            const title = dirty ? `${basenameOf(path)} ●` : basenameOf(path);
            tabs.push({
              id,
              group: PLUGIN,
              title,
              label: () => (
                <span data-flattree-tab={id}
                  style={{ display: "inline-flex", "align-items": "center", gap: "5px", "min-width": "0" }}>
                  <FileIcon path={path} />
                  <span style={{ overflow: "hidden", "text-overflow": "ellipsis", "white-space": "nowrap" }}>{title}</span>
                </span>
              ),
              file: relativeTo(input.session.directory, path),
              closable: "compact",
            });
          }

          if (input.open.includes(BROWSER)) {
            const title = basenameOf(browsePath(input.session)) || "Browse";
            tabs.push({
              id: BROWSER,
              group: PLUGIN,
              title,
              label: () => (
                <span style={{ display: "inline-flex", "align-items": "center", gap: "5px", "min-width": "0" }}>
                  <span style={{ display: "flex", color: "var(--color-folder, #d9a441)" }}>
                    <ctx.ui.Icon name="folder" size="small" />
                  </span>
                  <span style={{ overflow: "hidden", "text-overflow": "ellipsis", "white-space": "nowrap" }}>{title}</span>
                </span>
              ),
              closable: "compact",
            });
          }
        } catch (error) {
          // One unreadable id from stored state must not take the strip with it;
          // the panel would stop rendering and the app would look hung.
          console.error("[flattree-editor] could not list tabs", error);
          return launcher ? [launcher] : [];
        }

        return tabs;
      },
      close: ({ tab, session }) => {
        if (tab.id.startsWith("file:") && !hasFiles(ctx.layout.stored(session))) {
          ctx.layout.open(keyFor(LAUNCHER), session, { tab: "select" });
        }
      },
      render: (props) => {
        const panel = usePanel();
        // A memo, not a plain const: `render` runs once, so reading the props
        // here directly would freeze the first tab's path into the component.
        const active = createMemo(() =>
          props.tab.id.startsWith("file:")
            ? pathFromId(props.tab.id, props.session.directory)
            : "",
        );
        const openFile = (target: string, afterOpen?: () => void) => {
          cancelLineNavigation();
          const session = props.session;
          const previous = props.tab.id;
          // The rail names workspace-relative paths; a tab is keyed by the
          // absolute file so the same file is one tab from every entry point.
          const absolute = canonicalPath(target, props.screen.file.root);
          void (async () => {
            const key = await existingFilePath(session, absolute);
            const current = ctx.sessions.current();
            if (current?.key !== session.key || !sameDirectory(current.directory, session.directory)) return;
            ctx.layout.open(tabKey(key), current, { tab: "select" });
            if (tabId(key) !== previous) afterOpen?.();
          })();
        };

        // A render error must stay inside the panel. Without a boundary it
        // reaches the host and takes the window with it, which is what a crash
        // report looks like from the outside: no message, nothing to send.
        return (
          <ErrorBoundary
            fallback={(error, reset) => (
              <div
                role="alert"
                style={{
                  display: "flex",
                  "flex-direction": "column",
                  gap: "8px",
                  padding: "14px",
                  "font-size": "12px",
                  "overflow-wrap": "anywhere",
                }}
              >
                <span style={{ "font-weight": "600" }}>
                  The Flattree editor hit an error.
                </span>
                <span style={{ opacity: "0.7", "white-space": "pre-wrap" }}>
                  {String(error)}
                </span>
                <ctx.ui.Button size="small" onClick={() => reset()}>
                  Try again
                </ctx.ui.Button>
              </div>
            )}
          >
            <Show
              when={props.session.server.local && `${props.session.key}\n${props.session.directory}`}
              keyed
              fallback={
                // The main process reads and writes this machine's disk. For a
                // session on another server that would be a different file
                // under the same path, so the editor refuses instead.
                <div
                  role="status"
                  style={{ padding: "14px", "font-size": "12px", opacity: "0.75" }}
                >
                  This session runs on another server. The Flattree editor
                  only edits files on this computer, so it is off here.
                </div>
              }
            >
              {(_scope) => {
                const session = props.session;
                const history = histories.forSession(session.key);
                const treePosition = ctx.stores.treePosition(session);
                const git = createGitDecorations(session, fs, () => panel.visible());
                const [revision, refresh] = createSignal(0);
                const actions: ActionMenu = (path, target) => actionMenu(session, path, target, props.screen.file, openFile,
                  () => {
                    refresh((n) => n + 1);
                    git.refresh(path);
                  });
                return <Workspace
                session={props.session}
                actions={actions}
                ui={ctx.ui}
                panel={panel}
                file={props.screen.file}
                fs={fs}
                git={git}
                launcher={() => props.tab.id === LAUNCHER && !hasFiles(panel.open())}
                treePosition={treePosition}
                active={active()}
                open={openFile}
                sessionDirectory={() => session.directory}
              >
                <Show when={props.tab.id === BROWSER}>
                  <Browser
                    root={session.directory}
                    git={git}
                    actions={actions}
                    visible={() => panel.visible()}
                    revision={revision}
                    fs={fs}
                    ui={ctx.ui}
                    dialogs={ctx.dialogs}
                    start={() => browsePath(session)}
                    navigation={() => browsePaths().get(browseKey(session))?.request}
                    updatePath={(path) => setBrowsePath(session, path)}
                    open={openFile}
                  />
                </Show>
                <For each={editorIds(panel.open(), props.tab.id)}>
                  {(id) => <div style={{ height: "100%", display: props.tab.id === id ? "block" : "none" }}>
                  <Editor
                    history={history}
                    actions={actions}
                    fs={fs}
                    git={git}
                    visible={() => panel.visible() && props.tab.id === id}
                    registerFocus={(field) => {
                      source = { visit: session.visit, id, field };
                      onCleanup(() => { if (source?.field === field) source = undefined; });
                    }}
                    base={() => session.directory}
                    path={pathFromId(id, session.directory)}
                    lineNavigation={() => {
                      const target = lineNavigation();
                      return target?.session.visit === session.visit && sameDirectory(target.session.directory, session.directory) &&
                        target.path === pathFromId(id, session.directory) ? target : undefined;
                    }}
                    didNavigate={(target) => setLineNavigation((pending) => pending === target ? undefined : pending)}
                    open={openFile}
                    discard={() => ctx.layout.close(keyFor(id), session)}
                    browseFolder={(target) => {
                      cancelLineNavigation();
                      openBrowse(session, target);
                    }}
                    ui={ctx.ui}
                    system={ctx.system}
                    dialogs={ctx.dialogs}
                    question={{
                      screen: props.screen,
                      session: () => session,
                      routed: (key) =>
                        ctx.sessions.current()?.key === key &&
                        ctx.screen.current() === props.screen,
                    }}
                  />
                  </div>}
                </For>
              </Workspace>;
              }}
            </Show>
          </ErrorBoundary>
        );
      },
    });

    // `side.toggle` flips the region, and the + menu lives inside the region, so
    // toggling from there closed the pane instead of showing the panel. Both
    // entries now select a tab; only the keybind still closes what it shows.
    const stateOf = (session: SessionRef, id: string) =>
      ctx.layout.state(keyFor(id), session);

    const editorVisible = (session: SessionRef) =>
      ctx.layout.stored(session).some((id) => stateOf(session, id) === "visible");

    const showEditor = (session: SessionRef) => {
      const stored = ctx.layout.stored(session);
      if (stored.length === 0) {
        // Reopen the launcher after the user closed the last editor tab.
        ctx.layout.open(keyFor(LAUNCHER), session, { tab: "select" });
        return;
      }
      const shown = pickShown(stored, (id) => stateOf(session, id));
      if (!shown) return;
      ctx.layout.open(keyFor(shown), session, { tab: "select" });
    };

    ctx.add(MenuItem, (): MenuItem => {
      const session = ctx.sessions.current();

      return {
        menu: "session.panel",
        id: "editor",
        title: ctx.t("menu"),
        icon: EDITOR_ICON,
        opened:
          !!session &&
          ctx.layout
            .stored(session)
            .some((id) => ctx.layout.state(keyFor(id), session) !== "closed"),
        run: () => {
          const current = ctx.sessions.current();
          // The menu asks for the panel; closing it here is what the click
          // appeared to do. Leave it on screen once it is there.
          if (!current || editorVisible(current)) return;
          showEditor(current);
        },
      };
    });

    ctx.add(Command, (): Command => ({
      id: "open",
      title: ctx.t("command"),
      bind: "mod+shift+e",
      slash: { name: "flattree" },
      run: () => {
        const session = ctx.sessions.current();
        if (!session) return;
        // A keybind is a toggle, so it may close the panel. It must not close a
        // region that is showing another panel, which is what it did before.
        if (editorVisible(session)) {
          ctx.layout.side.toggle(session);
          return;
        }
        showEditor(session);
      },
    }));

    function localLinkSession(link: { session?: SessionRef }) {
      const current = ctx.sessions.current();
      if (!current?.server.local || (link.session && link.session.key !== current.key)) return undefined;
      return current;
    }

    async function resolveLink(link: Link, directory: string, inspectText = false) {
      const location = fileLinkLocation(link.href);
      if (!location.path) return { target: null };
      const base = linkBase(link, directory);
      const target = await fs.linkTarget({ path: location.path, base, inspectText }).catch(() => null);
      // A real filename may end in the same characters as a line suffix.
      const literalPath = location.fileUrl ? location.literalPath : location.lines ? link.href.trim() : undefined;
      if (target || !literalPath) return { target, lines: location.lines, fileUrl: location.fileUrl };
      return {
        target: await fs.linkTarget({ path: literalPath, base, inspectText }).catch(() => null),
        fileUrl: location.fileUrl,
      };
    }

    // Let the host choose its next handler when the editor cannot show the target.
    let forwardingLink = false;
    ctx.add(LinkHandler, {
      priority: 1000,
      match: (link) =>
        !forwardingLink && !!localLinkSession(link) && isFileLink(link) && isTextPath(fileLinkLocation(link.href).path),
      exists: async (link) => {
        const session = localLinkSession(link);
        if (!session) return false;
        const { target } = await resolveLink(link, session.directory);
        return target !== null;
      },
      open: (link) => {
        const session = localLinkSession(link);
        if (!session) return;
        const directory = session.directory;
        const order = ++browseOrder;
        const navigation = cancelLineNavigation();
        void resolveLink(link, directory, true).then(async ({ target, lines, fileUrl }) => {
          const absolute = target?.kind === "file" ? canonicalPath(target.path, directory) : undefined;
          const path = absolute ? await existingFilePath(session, absolute) : undefined;
          const current = localLinkSession(link);
          if (current?.visit !== session.visit || !sameDirectory(current.directory, directory)) return;
          if (target?.kind === "directory") {
            openBrowse(current, target.path, link.background, order);
          } else if (path) {
            if (lines && navigation !== lineOrder) return;
            if (lines) setLineNavigation({ path, session: current, lines, focus: !link.background });
            ctx.layout.open(tabKey(path), current, { tab: "select", background: link.background });
          } else {
            forwardingLink = true;
            try {
              const suffix = lines ? `#L${lines.start}${lines.end === lines.start ? "" : `-L${lines.end}`}` : "";
              const fallback = target && !fileUrl
                ? { ...link, href: target.path + suffix, base: undefined, exact: true }
                : link;
              if (!ctx.links.open(fallback)) {
                ctx.toast.show({ title: "No viewer for this path", description: fallback.href, variant: "error" });
              }
            } finally {
              forwardingLink = false;
            }
          }
        }).catch(() => undefined);
      },
    });
  },
  main(ctx) {
    ctx.log.write("info", "flattree-editor main process ready");

    // A failed read or write is the only evidence a bug report can carry: the
    // window may only have room for "Load failed". Keep the detail in the app log
    // as well, and never let logging be the thing that breaks a request.
    const io = async <T,>(method: string, run: () => Promise<T>): Promise<T> => {
      try {
        return await run();
      } catch (error) {
        try {
          ctx.log.write(
            "error",
            `[flattree-editor] ${method} failed: ${String(error)}`,
          );
        } catch {
          // Nothing to add.
        }
        throw error;
      }
    };

    const prefs = ctx.storage.store("preferences", { schema: Preferences, initial: defaults });
    ctx.provide(Actions, {
      create: ({ root, path, name, folder }) => createEntry(root, path, name, folder),
      inspect: ({ root, path, folder }) => deletionIdentity(root, path, folder),
      remove: ({ root, path, folder, expected }) => deleteEntry(root, path, folder, expected),
      checkFolder: async ({ root, path }) => (path === root || await isContained(path, root)) && (await stat(path).catch(() => undefined))?.isDirectory() === true,
      prepare: async (input, caller) => {
        const paths = await actionPaths(input.root, input.path, input.folder);
        caller.signal.throwIfAborted();
        if (input.configuration !== prefs.value.actionsJSON) throw new Error("Action settings changed. Reopen the menu.");
        const action = parseActionsJSON(prefs.value.actionsJSON).actions[input.index];
        if (!action || !("command" in action) || (input.folder && isFileAction(action))) {
          throw new Error("Invalid action for this target.");
        }
        const args = actionArgs(action, { ...input, ...paths });
        if (!action.local) return shellCommand(paths.repository, args);
        await new Promise<void>((resolve, reject) => {
          const child = spawn(args[0]!, args.slice(1), { cwd: paths.repository, detached: true, stdio: "ignore", shell: false });
          child.once("error", reject);
          child.once("spawn", () => { child.unref(); resolve(); });
        });
        return "";
      },
    });

    ctx.provide(Fs, {
      gitRoot: (directory) => gitRoot(directory),
      gitChanges: ({ root, scope }) => gitChanges(root, scope),
      gitHead: ({ root, path }) => gitHead(root, path),
      read: async ({ path, base, legacy }) =>
        io("read", () => readTextFile(resolvePath(path, base), legacy)),
      write: async ({ path, base, text, expected, encoding, original }) =>
        io("write", () =>
          writeTextFile(resolvePath(path, base), text, expected, encoding, original),
        ),
      forceWrite: async ({ path, base, text, encoding, original }) =>
        io("forceWrite", () => writeTextFile(resolvePath(path, base), text, null, encoding, original)),
      resolve: async ({ path, base }) => resolvePath(path, base),
      reveal: async ({ path, base }) => {
        const target = resolvePath(path, base);
        try {
          const [command, args] = revealCommand(process.platform, target);
          const child = spawn(command, args, {
            detached: true,
            stdio: "ignore",
          });
          child.unref();
          return true;
        } catch {
          return false;
        }
      },
      list: async ({ path, base }) => {
        const folder = resolvePath(path, base);
        const entries = await io("list", async () => {
          try {
            return await readdir(folder, { withFileTypes: true });
          } catch (error) {
            const code = (error as NodeJS.ErrnoException).code;
            if (code === "ENOENT" || code === "ENOTDIR") throw new FsError("FOLDER_MISSING");
            throw error;
          }
        });
        return limitEntries(
          sortEntries(
            entries.map((entry) => ({
              name: entry.name,
              dir: entry.isDirectory(),
            })),
          ),
        );
      },
      exists: async ({ path, base }) => {
        try {
          await stat(resolvePath(path, base));
          return true;
        } catch {
          return false;
        }
      },
      isText: async ({ path, base }) =>
        io("isText", () => isTextFile(resolvePath(path, base))),
      linkTarget: ({ path, base, inspectText }) => inspectLinkTarget(resolvePath(path, base), inspectText),
      sameFile: async ({ a, b }) => io("sameFile", () => samePath(a, b)),
      contained: async ({ path, root }) => {
        // A refusal is the only trace a "not opened" report leaves; keep its reason.
        let failure = "";
        const inside = await isContained(
          resolvePath(path, root),
          resolvePath(root, root),
          (error) => {
            failure = String(error);
          },
        );
        if (!inside) {
          try {
            ctx.log.write("warn", "[flattree-editor] contained refused", {
              path,
              root,
              reason: failure || "outside the session folder",
            });
          } catch {
            // Logging must never break the answer.
          }
        }
        return inside;
      },
    });
  },
});
