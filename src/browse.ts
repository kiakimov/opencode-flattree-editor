// Directory browsing helpers, without app APIs.
import { fsCode } from "./codes.ts";
import { matchesGlob, type GlobSet } from "./glob.ts";
import { canonicalPath, insideRoot, sameDirectory } from "./paths.ts";

export type Entry = { name: string; dir: boolean };
export type Listing = { entries: readonly Entry[]; total: number };

/** Entering a folder explicitly bypasses exclusions on its ancestors, not its children. */
export function filterBrowseEntries(
  entries: readonly Entry[], root: string, dir: string, exclusions: GlobSet,
) {
  return entries.filter((entry) => {
    const relative = insideRoot(root, canonicalPath(entry.name, dir));
    return !relative || !matchesGlob(exclusions, relative);
  });
}

/** Refresh a missing folder by walking up; permission errors still belong to that folder. */
export async function readBrowseFolder(
  dir: string,
  list: (path: string) => Promise<Listing>,
  current: () => boolean,
  recoveryRoot?: string,
) {
  while (current()) {
    try {
      const listing = await list(dir);
      return current() ? { dir, ...listing } : undefined;
    } catch (error) {
      if (!current()) return undefined;
      const parent = parentOf(dir);
      if (recoveryRoot === undefined || fsCode(error) !== "FOLDER_MISSING" || !parent ||
        sameDirectory(recoveryRoot, dir)) {
        throw error;
      }
      dir = parent;
    }
  }
  return undefined;
}

/** A folder with more entries than this is truncated before it reaches the UI. */
export const MAX_ENTRIES = 2000;

/** Folders first, then files, both in human order (2 before 10). */
export function sortEntries(entries: readonly Entry[]) {
  return [...entries].sort((a, b) => {
    if (a.dir !== b.dir) return a.dir ? -1 : 1;
    return a.name.localeCompare(b.name, undefined, {
      numeric: true,
      sensitivity: "base",
    });
  });
}

/** Caps a listing so a directory with 50k entries cannot freeze the panel. */
export function limitEntries(
  entries: readonly Entry[],
  max = MAX_ENTRIES,
): { entries: Entry[]; total: number } {
  return { entries: entries.slice(0, max), total: entries.length };
}

/** The directory above `path`, or "" at a drive or filesystem root. */
export function parentOf(path: string) {
  const normalized = path.replace(/\\/g, "/").replace(/\/+$/, "");
  const index = normalized.lastIndexOf("/");
  if (index === -1) return "";
  if (index === 0) return "/";
  const parent = normalized.slice(0, index);
  // "C:" alone is a drive, not a folder: keep the slash so it resolves.
  return /^[a-zA-Z]:$/.test(parent) ? `${parent}/` : parent;
}
