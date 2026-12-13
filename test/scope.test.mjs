import assert from "node:assert/strict";
import test from "node:test";
import fc from "fast-check";
import {
  canonicalPath,
  insideRoot,
  isInsideRelative,
  sameDirectory,
} from "../src/paths.ts";
import { BASES } from "./fixtures/paths.mjs";
import { FUZZ } from "./fixtures/fuzz.mjs";

// The session root is the boundary for the tree, quick open and code questions.

test("a relative path is inside the root unless it climbs out", () => {
  assert.equal(isInsideRelative("src/a.ts"), true);
  assert.equal(isInsideRelative("./src/a.ts"), true);
  assert.equal(isInsideRelative("src\\a.ts"), true);
  assert.equal(isInsideRelative("..foo/a.ts"), true);
  assert.equal(isInsideRelative("../sibling/a.ts"), false);
  assert.equal(isInsideRelative("src/../../a.ts"), false);
  assert.equal(isInsideRelative("src\\..\\..\\a.ts"), false);
  assert.equal(isInsideRelative("/etc/passwd"), false);
  assert.equal(isInsideRelative("C:/x"), false);
  assert.equal(isInsideRelative("~/x"), false);
  assert.equal(isInsideRelative(""), false);
  assert.equal(isInsideRelative("."), false);
});

test("insideRoot gives the session-relative path on every base", () => {
  for (const { label, base } of BASES) {
    if (base.startsWith("~")) continue;
    const absolute = canonicalPath("src/main/App.java", base);
    assert.equal(insideRoot(base, absolute), "src/main/App.java", label);
    assert.equal(insideRoot(base, canonicalPath(".", base)), undefined, `${label}: root`);
  }
});

test("insideRoot refuses a sibling, a parent and a prefix lookalike", () => {
  for (const { label, base } of BASES) {
    if (base.startsWith("~") || base === "/") continue;
    const root = canonicalPath(".", base);
    assert.equal(insideRoot(root, canonicalPath("../other/x.ts", root)), undefined, label);
    assert.equal(insideRoot(root, `${root}-old/x.ts`), undefined, label);
    assert.equal(insideRoot(root, "relative/x.ts"), undefined, label);
    assert.equal(insideRoot("", canonicalPath("x.ts", root)), undefined, label);
  }
});

test("sameDirectory ignores separators and trailing slashes, not case", () => {
  assert.equal(sameDirectory("/work/app", "/work/app/"), true);
  assert.equal(sameDirectory("C:\\work\\app", "C:/work/app"), true);
  assert.equal(sameDirectory("/", "/"), true);
  assert.equal(sameDirectory("/work/App", "/work/app"), false);
  assert.equal(sameDirectory("/work", "/work/app"), false);
  assert.equal(sameDirectory("", ""), false);
  // Only the drive letter folds, as in relativeTo.
  assert.equal(sameDirectory("C:\\work\\app", "c:/work/app"), true);
  assert.equal(sameDirectory("C:/Work/app", "c:/work/app"), false);
});

test("whatever insideRoot returns rejoins to the same file", () => {
  const segment = fc.stringMatching(/^[a-zA-Z0-9 ._-]{1,8}$/).filter(
    (value) => value !== "." && value !== ".." && value.trim() === value,
  );
  fc.assert(
    fc.property(
      fc.array(segment, { minLength: 1, maxLength: 5 }),
      fc.constantFrom(...BASES.filter((entry) => !entry.base.startsWith("~"))),
      (parts, { base }) => {
        const absolute = canonicalPath(parts.join("/"), base);
        const relative = insideRoot(base, absolute);
        assert.ok(relative !== undefined, `${absolute} under ${base}`);
        assert.equal(isInsideRelative(relative), true);
        assert.equal(canonicalPath(relative, base), absolute);
      },
    ),
    FUZZ,
  );
});
