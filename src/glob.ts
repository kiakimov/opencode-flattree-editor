// Glob rules for the file tree: one exclusion list and the compaction roots.
// Pure: the window imports it, so no Node builtins.
//
// Supported syntax, matched against session-relative paths with "/" separators:
// - `*` matches any characters inside one path segment;
// - `?` matches one character inside one path segment;
// - `**` as a whole segment matches zero or more segments;
// - anything else matches itself. Matching is case-sensitive.
// Negation (`!`), character classes (`[...]`) and braces (`{...}`) are refused
// as invalid rather than matched literally, so a rule never fails silently.

import { normalizeTreePath } from "./tree.ts";
import { isInsideRelative } from "./paths.ts";

/** One compiled rule: the text the user wrote and its matcher. */
export type GlobRule = { pattern: string; regex: RegExp };

/** Compiled rules and the entries that could not be compiled. */
export type GlobSet = { rules: GlobRule[]; invalid: string[] };

/** Trims a typed pattern and brings it to the normalized path shape. */
export function normalizeGlob(pattern: string) {
  return normalizeTreePath(pattern.trim().replace(/^(\.\/)+/, ""));
}

/** Why a pattern cannot be used, or undefined when it is valid. */
export function globProblem(pattern: string): string | undefined {
  const value = pattern.trim();
  if (value.startsWith("!")) return "negation is not supported";
  if (/[[\]{}]/.test(value)) return "character classes and braces are not supported";
  const normalized = normalizeGlob(value);
  if (!normalized) return "the pattern is empty";
  if (normalized.split("/").some((part) => part === "." || part === ".."))
    return "`.` and `..` segments never match a session path";
  return undefined;
}

function segmentSource(segment: string) {
  let source = "";
  for (const char of segment) {
    if (char === "*") source += "[^/]*";
    else if (char === "?") source += "[^/]";
    else source += char.replace(/[.+^${}()|[\]\\]/g, "\\$&");
  }
  return source;
}

/** The anchored expression for one valid pattern. */
export function globToRegExp(pattern: string) {
  const parts = normalizeGlob(pattern).split("/");
  let source = "";
  // Whether the next literal segment needs a "/" before it.
  let separate = false;
  parts.forEach((part, index) => {
    const last = index === parts.length - 1;
    if (part === "**") {
      if (last) source += separate ? "(?:/.*)?" : ".*";
      else source += separate ? "(?:/.*)?/" : "(?:.*/)?";
      separate = false;
      return;
    }
    if (separate) source += "/";
    source += segmentSource(part);
    separate = true;
  });
  return new RegExp(`^${source}$`);
}

/**
 * Compiles a rule list. Blank entries are skipped; invalid entries are reported
 * and ignored, so one typo cannot disable the other rules.
 */
export function compileGlobs(patterns: readonly string[]): GlobSet {
  const rules: GlobRule[] = [];
  const invalid: string[] = [];
  for (const pattern of patterns) {
    if (pattern.trim() === "") continue;
    if (globProblem(pattern)) {
      invalid.push(pattern);
      continue;
    }
    rules.push({ pattern, regex: globToRegExp(pattern) });
  }
  return { rules, invalid };
}

/** Whether the path itself matches one of the rules. */
export function matchesGlob(set: GlobSet, path: string) {
  const normalized = normalizeTreePath(path);
  if (!normalized) return false;
  return set.rules.some((rule) => rule.regex.test(normalized));
}

/** Whether the path or one of its ancestor directories matches a rule. */
export function matchesSelfOrAncestor(set: GlobSet, path: string) {
  if (set.rules.length === 0) return false;
  const parts = normalizeTreePath(path).split("/");
  for (let length = 1; length <= parts.length; length += 1) {
    if (matchesGlob(set, parts.slice(0, length).join("/"))) return true;
  }
  return false;
}

/** Whether a proper ancestor directory of the path matches a rule. */
export function matchesAncestor(set: GlobSet, path: string) {
  if (set.rules.length === 0) return false;
  const parts = normalizeTreePath(path).split("/");
  for (let length = 1; length < parts.length; length += 1) {
    if (matchesGlob(set, parts.slice(0, length).join("/"))) return true;
  }
  return false;
}

export function hasFileMask(query: string) {
  return /[*?]/.test(query);
}

// Search text can be an arbitrary selection. Retry only the last star instead
// of letting a long sequence of wildcards backtrack through every combination.
function wildcard(pattern: string[], input: string[], star: string, equal: (token: string, value: string) => boolean) {
  let token = 0;
  let index = 0;
  let retry = -1;
  let end = 0;
  while (index < input.length) {
    if (pattern[token] === star) {
      retry = ++token;
      end = index;
    } else if (token < pattern.length && equal(pattern[token]!, input[index]!)) {
      token++;
      index++;
    } else if (retry >= 0) {
      token = retry;
      index = ++end;
    } else return false;
  }
  while (pattern[token] === star) token++;
  return token === pattern.length;
}

/** The host ranks fuzzy paths. Send only literals, then check the full mask locally. */
export function fileMask(query: string) {
  if (!hasFileMask(query)) return undefined;
  const mask = normalizeGlob(query.replace(/\\/g, "/"));
  const parts = mask.toLowerCase().split("/");
  if (parts.length === 1) parts.unshift("**");
  return {
    query: normalizeTreePath(mask.replace(/[*?]/g, "")),
    matches: (path: string) => wildcard(parts, normalizeTreePath(path).toLowerCase().split("/"), "**",
      (part, name) => wildcard([...part], [...name], "*", (char, value) => char === "?" || char === value)),
  };
}

/** Keep the host's ranking, but prefer a typed exact path over fuzzy matches. */
export function fileMatches(paths: readonly string[], query: string, exclude: GlobSet, mask?: ReturnType<typeof fileMask>) {
  const matches = paths.filter((path) => isInsideRelative(path) &&
    (!mask || mask.matches(path)) && !matchesSelfOrAncestor(exclude, path));
  const exact = matches.indexOf(query.replace(/\\/g, "/").replace(/^\.\//, ""));
  if (exact > 0) matches.unshift(...matches.splice(exact, 1));
  return matches;
}
