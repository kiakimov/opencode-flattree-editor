// Workspace tree rows for the editor's file rail. Pure: the window bundle cannot
// call Node, so the host's file model supplies entries and this file only shapes
// them for rendering.

export type TreeEntry = {
  name: string;
  path: string;
  dir: boolean;
  ignored?: boolean;
};

export type TreeRow = {
  /** The row's first directory or the file: the stable key and the expand target. */
  path: string;
  /** The deepest physical directory of a compact row; `path` for any other row. */
  end: string;
  /** Every physical path a compact row merges, from `path` to `end`. */
  chain: string[];
  /** The visual label; a compact row joins its names with the separator. */
  name: string;
  dir: boolean;
  depth: number;
  ignored: boolean;
  expanded: boolean;
  loading: boolean;
};

/** Rows kept at once, so a workspace with tens of thousands of files cannot freeze the rail. */
export const MAX_TREE_ROWS = 3000;

/** Directories one compact row may merge; bounds the probing of a deep or looping chain. */
export const MAX_CHAIN = 24;

/** Exclusion and compaction rules for `flattenTree`. Omitted rules change nothing. */
export type TreeRules = {
  /** The entry is hidden, with its subtree. */
  excluded?: (path: string) => boolean;
  /** The directory may merge into the row of its parent directory. */
  compactable?: (path: string) => boolean;
  /** Text between merged names. */
  separator?: string;
  /** Directories one row may merge. */
  maxChain?: number;
};

type DirState = { loading?: boolean; loaded?: boolean; error?: string };

/** Workspace-relative with forward slashes and no leading or trailing slash. */
export function normalizeTreePath(value: string) {
  return value
    .replace(/\\/g, "/")
    .replace(/\/{2,}/g, "/")
    .replace(/^\/+|\/+$/g, "");
}

/** Folders first, then files, both in human order (2 before 10). */
export function sortTreeEntries<T extends { name: string; dir: boolean }>(
  entries: readonly T[],
) {
  return [...entries].sort((a, b) => {
    if (a.dir !== b.dir) return a.dir ? -1 : 1;
    return a.name.localeCompare(b.name, undefined, {
      numeric: true,
      sensitivity: "base",
    });
  });
}

/**
 * Flattens the directories the host says are expanded. `children` and `expanded`
 * are read reactively by the caller, so a folder toggle re-renders the rows.
 *
 * With `rules.compactable`, a directory whose loaded entries are exactly one
 * visible, compactable directory and no visible file merges with that child
 * into one row. Only loaded entries are read: an unloaded directory ends the
 * chain, so nothing here asks the host for more. Excluded entries are removed
 * before that test, and their subtrees are never walked.
 */
export function flattenTree(
  children: (path: string) => readonly TreeEntry[],
  expanded: (path: string) => boolean,
  state: (path: string) => DirState | undefined,
  max = MAX_TREE_ROWS,
  rules: TreeRules = {},
) {
  const rows: TreeRow[] = [];
  const seen = new Set<string>();
  const separator = rules.separator ?? ".";
  const maxChain = Math.max(1, rules.maxChain ?? MAX_CHAIN);
  let truncated = false;

  const visible = (dir: string) =>
    sortTreeEntries(children(dir)).filter(
      (entry) =>
        !rules.excluded?.(normalizeTreePath(entry.path || entry.name)),
    );

  // The single child directory a loaded directory merges with, if it has one.
  const onlyChild = (dir: string) => {
    const status = state(dir);
    if (status?.loaded !== true || status.error) return undefined;
    const entries = visible(dir);
    const child = entries[0];
    if (entries.length !== 1 || !child?.dir) return undefined;
    const path = normalizeTreePath(child.path || child.name);
    if (!path || path === dir || seen.has(path)) return undefined;
    if (!rules.compactable?.(path)) return undefined;
    return { path, name: child.name };
  };

  const walk = (dir: string, depth: number) => {
    for (const entry of visible(dir)) {
      if (rows.length >= max) {
        truncated = true;
        return;
      }

      const path = normalizeTreePath(entry.path || entry.name);
      // A symlinked directory can report its own path as a child.
      if (!path || path === dir || seen.has(path)) continue;
      seen.add(path);

      const chain = [path];
      const names = [entry.name];
      if (entry.dir && rules.compactable?.(path)) {
        for (
          let next = onlyChild(path);
          next && chain.length < maxChain;
          next = onlyChild(next.path)
        ) {
          seen.add(next.path);
          chain.push(next.path);
          names.push(next.name);
        }
      }

      // `chain` always holds `path`, so the last element exists.
      const end = chain[chain.length - 1]!;
      const open = entry.dir && expanded(path);
      const status = state(end);
      rows.push({
        path,
        end,
        chain,
        name: names.join(separator),
        dir: entry.dir,
        depth,
        ignored: entry.ignored === true,
        expanded: open,
        loading:
          open &&
          (status?.loading === true ||
            // A chain end still waiting for its first listing; a failed one is not loading.
            (chain.length > 1 && status?.loaded !== true && !status?.error)),
      });

      if (open) walk(end, depth + 1);
    }
  };

  walk("", 0);
  return { rows, truncated };
}

/**
 * The chain members of expanded rows that the host has not expanded yet. Expanding
 * one loads its entries, which is how a compact row probes one level further.
 * Collapsed rows ask for nothing.
 */
export function pendingChainExpansions(
  rows: readonly TreeRow[],
  expanded: (path: string) => boolean,
) {
  const pending: string[] = [];
  for (const row of rows) {
    if (!row.dir || !row.expanded) continue;
    for (const path of row.chain.slice(1))
      if (!expanded(path)) pending.push(path);
  }
  return pending;
}

/** The directories above a file, outermost first: "a/b/c.ts" has "a" then "a/b". */
export function ancestorsOf(path: string) {
  const parts = normalizeTreePath(path).split("/");
  const ancestors: string[] = [];
  for (let index = 1; index < parts.length; index += 1)
    ancestors.push(parts.slice(0, index).join("/"));
  return ancestors;
}

export function gitTreeMarks(paths: readonly string[]) {
  const marked = new Set(paths);
  for (const path of paths) {
    for (const parent of ancestorsOf(path)) marked.add(parent);
  }
  return marked;
}

/** Wait for each listing before following the next physical directory. */
export function revealStep(path: string, state: (dir: string) => DirState & { expanded: boolean } | undefined, folder = false) {
  const dirs = ancestorsOf(path);
  if (folder) dirs.push(path);
  for (const dir of dirs) {
    const current = state(dir);
    if (!current?.expanded) return dir;
    if (current.loading || current.error || !current.loaded) break;
  }
  return undefined;
}

/** The folder part of a workspace-relative path, or "" at the root. */
export function folderOfTreePath(path: string) {
  const normalized = normalizeTreePath(path);
  const index = normalized.lastIndexOf("/");
  return index === -1 ? "" : normalized.slice(0, index);
}

/**
 * The item a keyboard pick moves to. It clamps like the app's own file list:
 * ArrowDown on the last result stays there instead of wrapping.
 */
export function nextItem(
  items: readonly string[],
  current: string | undefined,
  delta: number,
) {
  if (items.length === 0) return undefined;
  const at = current ? items.indexOf(current) : -1;
  const start =
    at === -1 ? (delta > 0 ? 0 : items.length - 1) : at + delta;
  return items[Math.max(0, Math.min(items.length - 1, start))]!;
}

/** Same workspace path, ignoring separator and trailing-slash differences. */
export function sameTreePath(a: string, b: string) {
  return (
    !!a &&
    !!b &&
    normalizeTreePath(a) === normalizeTreePath(b)
  );
}
