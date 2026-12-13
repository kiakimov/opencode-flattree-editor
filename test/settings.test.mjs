import assert from "node:assert/strict";
import test from "node:test";
import {
  DEFAULT_TREE_SETTINGS,
  parseTreeSettings,
  patternLines,
} from "../src/settings.ts";

test("missing or damaged settings give the defaults", () => {
  for (const raw of [null, undefined, "", "{", "[]", "42", '"text"'])
    assert.deepEqual(parseTreeSettings(raw), DEFAULT_TREE_SETTINGS, String(raw));
});

test("the defaults are the proposed rules", () => {
  assert.ok(DEFAULT_TREE_SETTINGS.exclude.includes("**/node_modules"));
  assert.ok(DEFAULT_TREE_SETTINGS.exclude.includes("**/*.class"));
  assert.deepEqual(DEFAULT_TREE_SETTINGS.compactDirectories.include, [
    "**/src/**/java",
    "**/src/**/kotlin",
  ]);
  assert.equal(DEFAULT_TREE_SETTINGS.compactDirectories.separator, ".");
});

test("settings survive a round trip", () => {
  const custom = {
    exclude: ["**/dist"],
    compactDirectories: { include: ["**/proto"], exclude: ["a/b"], separator: "·" },
  };
  assert.deepEqual(parseTreeSettings(JSON.stringify(custom)), custom);
});

test("an emptied list stays empty, so a user can turn a rule off", () => {
  const parsed = parseTreeSettings(
    JSON.stringify({ exclude: [], compactDirectories: { include: [] } }),
  );
  assert.deepEqual(parsed.exclude, []);
  assert.deepEqual(parsed.compactDirectories.include, []);
  assert.deepEqual(parsed.compactDirectories.exclude, []);
});

test("a missing field keeps its default; a wrong type is replaced", () => {
  const parsed = parseTreeSettings(
    JSON.stringify({ exclude: ["x", 3, null], compactDirectories: { include: "nope" } }),
  );
  assert.deepEqual(parsed.exclude, ["x"]);
  assert.deepEqual(
    parsed.compactDirectories.include,
    DEFAULT_TREE_SETTINGS.compactDirectories.include,
  );
});

test("a separator never carries structure", () => {
  const sep = (value) =>
    parseTreeSettings(JSON.stringify({ compactDirectories: { separator: value } }))
      .compactDirectories.separator;
  assert.equal(sep(""), ".");
  assert.equal(sep("/"), ".");
  assert.equal(sep("a\nb"), "ab");
  assert.equal(sep(" / "), "  ");
  assert.equal(sep(7), ".");
});

test("a multiline field gives one pattern per non-blank line", () => {
  assert.deepEqual(patternLines("  **/build \r\n\n**/*.log\n   \n"), [
    "**/build",
    "**/*.log",
  ]);
  assert.deepEqual(patternLines(""), []);
});
