// The file tree's user settings: one exclusion list and the compaction rules.
// Pure: parsing and defaults only; the window stores the JSON text.

/** Settings of the session file tree and its quick open. */
export type TreeSettings = {
  /** Glob patterns for files and directories hidden from the tree, Browse, and file searches. */
  exclude: string[];
  /** Where single-child directory chains merge into one row. */
  compactDirectories: {
    /** Compaction roots: chains merge only below a matching directory. */
    include: string[];
    /** Exceptions: a matching directory and its subtree are never merged. */
    exclude: string[];
    /** Text between the merged directory names. */
    separator: string;
  };
};

export const DEFAULT_TREE_SETTINGS: TreeSettings = {
  exclude: [
    "**/.*",
    "**/build",
    "**/target",
    "**/node_modules",
    "**/*.class",
    "**/*.log",
  ],
  compactDirectories: {
    include: ["**/src/**/java", "**/src/**/kotlin"],
    exclude: [],
    separator: ".",
  },
};

function stringList(value: unknown, fallback: readonly string[]) {
  if (!Array.isArray(value)) return [...fallback];
  return value.filter((item): item is string => typeof item === "string");
}

function separatorOf(value: unknown) {
  if (typeof value !== "string") return DEFAULT_TREE_SETTINGS.compactDirectories.separator;
  // A separator is a visual label only; a line break or a slash would read as structure.
  const clean = value.replace(/[\r\n/\\]/g, "");
  return clean === "" ? DEFAULT_TREE_SETTINGS.compactDirectories.separator : clean;
}

/**
 * Reads stored settings. A missing or damaged value gives the defaults; a field
 * the user emptied on purpose stays empty, so clearing a list disables it.
 */
export function parseTreeSettings(raw: string | null | undefined): TreeSettings {
  let value: unknown;
  try {
    value = raw ? JSON.parse(raw) : undefined;
  } catch {
    value = undefined;
  }
  const record = (input: unknown) =>
    input && typeof input === "object" && !Array.isArray(input)
      ? (input as Record<string, unknown>)
      : {};
  const root = record(value);
  const compact = record(root.compactDirectories);
  const defaults = DEFAULT_TREE_SETTINGS.compactDirectories;
  return {
    exclude: stringList(root.exclude, DEFAULT_TREE_SETTINGS.exclude),
    compactDirectories: {
      include: stringList(compact.include, defaults.include),
      exclude: stringList(compact.exclude, defaults.exclude),
      separator: separatorOf(compact.separator),
    },
  };
}

/** One pattern per line of a multiline field; blank lines are dropped. */
export function patternLines(text: string) {
  return text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line !== "");
}
