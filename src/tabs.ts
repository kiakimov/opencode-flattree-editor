import { canonicalPath } from "./paths.ts";
import type { Encoding } from "./encoding.ts";
import type { Indentation } from "./edit.ts";

export type Draft = { text: string; baseline: string; original: Encoding; encoding: Encoding; indentation?: Indentation };

// A reopened tab can replace the draft while the previous tab's write is pending.
export function trackDraft(drafts: Map<string, Draft>, path: string) {
  let owned = drafts.get(path);
  return {
    current: () => drafts.get(path) === owned,
    set(next: Draft | undefined) {
      owned = next;
      if (next) drafts.set(path, next);
      else drafts.delete(path);
    },
  };
}

// Case folding narrows the lookup; only the filesystem can confirm an alias.
export function legacyFiles() {
  const paths = new Map<string, Set<string>>();
  const key = (path: string) => path.normalize().toLowerCase();
  return {
    remember(path: string, encoding: Encoding) {
      const id = key(path);
      const names = paths.get(id);
      if (encoding === "Windows-1251") {
        if (names) names.add(path);
        else paths.set(id, new Set([path]));
      } else if (names?.delete(path) && !names.size) paths.delete(id);
    },
    async lookup(path: string, same: (candidate: string) => Promise<boolean>) {
      const names = paths.get(key(path));
      if (!names || names.has(path)) return path;
      for (const candidate of names) if (await same(candidate)) return candidate;
      return path;
    },
    remove(affected: (path: string) => boolean) {
      for (const [id, names] of paths) {
        for (const path of names) if (affected(path)) names.delete(path);
        if (!names.size) paths.delete(id);
      }
    },
    has: (path: string) => paths.get(key(path))?.has(path) ?? false,
  };
}

// Tab identity: the host stores these ids and hands them back in `list`.
export const PLUGIN = "flattree-editor";
export const LAUNCHER = "open";
export const EDITOR_TITLE = "File Editor";
export const BROWSER = "browse";

export function hasFiles(ids: readonly string[]) {
  return ids.some((id) => id.startsWith("file:"));
}

// An empty strip means the user closed the launcher too.
export function launcherTab(open: readonly string[]) {
  if (!open.includes(LAUNCHER) || hasFiles(open)) return undefined;
  return {
    id: LAUNCHER,
    group: PLUGIN,
    title: EDITOR_TITLE,
    closable: "compact",
    fallback: true,
  } as const;
}

// Keep one mounted editor per open file while the host switches the shared render.
export function editorIds(open: readonly string[], active: string) {
  const files = open.filter((id) => id.startsWith("file:"));
  if (active.startsWith("file:") && !files.includes(active)) files.push(active);
  return files.length || active === BROWSER ? files : [LAUNCHER];
}

export function tabId(path: string) {
  return `file:${path}`;
}

export function tabKey(path: string) {
  return `${PLUGIN}:${tabId(path)}`;
}

export function keyFor(id: string) {
  return `${PLUGIN}:${id}`;
}

// Tab ids are built with the pure helpers in ./paths; the main process still
// resolves every path with node:path before touching the disk.
export function pathFromId(id: string, base: string) {
  return id.startsWith("file:")
    ? canonicalPath(id.slice("file:".length), base)
    : "";
}

// Which stored tab a launcher click should show: the one its pane already
// stands on, else the last one added. Returns undefined when nothing is stored,
// where the caller opens the launcher tab instead.
export function pickShown(
  stored: readonly string[],
  state: (id: string) => string,
): string | undefined {
  for (const id of stored) {
    const value = state(id);
    if (value === "visible" || value === "active") return id;
  }
  return stored.length > 0 ? stored[stored.length - 1] : undefined;
}
