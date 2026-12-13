// Path math for the window half of the plugin. No node:path here: the browser
// bundle swaps Node builtins for an inert stub, so any call would produce a
// placeholder string instead of a path. The main process still resolves the
// final path with node:path before touching the disk.

export function isAbsolutePath(path: string) {
  return (
    /^[a-zA-Z]:[\\/]/.test(path) ||
    path.startsWith("/") ||
    path.startsWith("\\") ||
    path.startsWith("~")
  );
}

/** Joins `path` onto `base` and normalizes separators; keeps absolute input. */
export function canonicalPath(path: string, base: string) {
  // Whitespace-only input means "nothing typed". Anything else keeps its
  // spaces: a trailing space is a legal file name on POSIX, and trimming it
  // made a second call on the first call's own output return a different path.
  // The entry points that take typed input trim it themselves.
  const separated = path.replace(/\\/g, "/");
  const value = separated.trim() === "" ? "" : separated;
  if (!value) return "";
  if (isAbsolutePath(value)) return value;

  const raw = (base || "").replace(/\\/g, "/");
  // A root of "/" survives the trailing-slash trim, or it would read as no base.
  const root = raw.replace(/\/+$/, "") || (raw.startsWith("/") ? "/" : "");
  // A stubbed Node builtin renders as "[inert module …]"; never treat it as a
  // folder. Falling back to the relative value keeps main's resolver in charge.
  if (!root || root.includes("[inert module")) return value;

  // A POSIX root starts with "/", and splitting drops that empty segment. Without
  // this flag "/Users/me/app" + "a.ts" came back as the relative "Users/me/app/a.ts",
  // which the main process then resolved against the base a second time.
  const rooted = root.startsWith("/");
  const parts: string[] = [];
  for (const part of `${root}/${value}`.split("/")) {
    if (!part || part === ".") continue;
    if (part === "..") {
      // Do not walk above the drive, the filesystem root, or the home folder.
      const top = parts[parts.length - 1];
      if (top !== undefined && top !== "~" && !/^[a-zA-Z]:$/.test(top))
        parts.pop();
      continue;
    }
    parts.push(part);
  }
  return `${rooted ? "/" : ""}${parts.join("/")}`;
}

/** The workspace-relative form the host expects for a tab's `file`. */
export function relativeTo(base: string, path: string) {
  if (!base) return path;
  const norm = (value: string) => value.replace(/\\/g, "/").replace(/\/+$/, "");
  const root = norm(base);
  const target = norm(path);
  // Only a Windows drive letter differs in case between sources. Folding the
  // whole path made "/home/tim/Rep" match "/home/tim/rep", so a file outside the
  // workspace on a case-sensitive filesystem looked like it was inside.
  const fold = (value: string) =>
    value.length > 1 && value[1] === ":"
      ? `${value[0]!.toLowerCase()}${value.slice(1)}`
      : value;
  // A workspace at the filesystem root already ends in the separator; adding
  // another made the prefix "//" and no file matched, so none were relative.
  const prefix = root === "/" ? "/" : `${root}/`;
  if (fold(target).startsWith(fold(prefix))) return target.slice(prefix.length);
  return path;
}

/**
 * Whether two absolute directory paths are the same text, ignoring separator
 * style and trailing slashes. Case is kept: on a case-sensitive volume two
 * spellings are two folders, so a mismatch is treated as a different root.
 */
export function sameDirectory(a: string, b: string) {
  const norm = (value: string) => {
    const path =
      value.replace(/\\/g, "/").replace(/\/+$/, "") || (value ? "/" : "");
    // A Windows drive letter is the one part that differs in case between sources.
    return /^[A-Za-z]:/.test(path)
      ? `${path[0]!.toLowerCase()}${path.slice(1)}`
      : path;
  };
  return norm(a) !== "" && norm(a) === norm(b);
}

/**
 * Whether a session-relative path names something inside the session root:
 * not absolute, not empty, and without a ".." segment that climbs out of it.
 */
export function isInsideRelative(path: string) {
  const parts = path
    .replace(/\\/g, "/")
    .split("/")
    .filter((part) => part !== "" && part !== ".");
  if (parts.length === 0 || isAbsolutePath(path)) return false;
  return !parts.includes("..");
}

/**
 * The root-relative form of an absolute `path` inside `root`, with "/"
 * separators, or undefined when the path is the root itself or outside it.
 * This is string containment only; symlinks are checked by the main process.
 */
export function insideRoot(root: string, path: string) {
  if (!root || !isAbsolutePath(path)) return undefined;
  const relative = relativeTo(root, path);
  if (relative === path || !isInsideRelative(relative)) return undefined;
  return relative
    .replace(/\\/g, "/")
    .split("/")
    .filter((part) => part !== "" && part !== ".")
    .join("/");
}
