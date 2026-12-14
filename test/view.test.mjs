import assert from "node:assert/strict";
import { BASES } from "./fixtures/paths.mjs";
import test from "node:test";
import fc from "fast-check";
import { FUZZ } from "./fixtures/fuzz.mjs";
import {
  breadcrumbs,
  createRowMeasure,
  crumbTrail,
  delimiterFor,
  gutterText,
  isTablePath,
  lineOffsets,
  parseTable,
} from "../src/view.ts";

test("wrapped heights survive edits and moves but not layout changes or removal", () => {
  const rows = createRowMeasure();
  const measured = [];
  const height = (line) => {
    measured.push(line);
    return line.length + 1;
  };
  assert.deepEqual(rows("aa\nb\naa\n", "wide", height), [3, 2, 3, 1]);
  assert.deepEqual(measured.splice(0), ["aa", "b", ""]);
  assert.deepEqual(rows("b\nccc\naa", "wide", height), [2, 4, 3]);
  assert.deepEqual(measured.splice(0), ["ccc"]);
  rows("aa\n", "wide", height);
  assert.deepEqual(measured.splice(0), [""]);
  rows("aa\n", "narrow", height);
  assert.deepEqual(measured, ["aa", ""]);
});

test("cached row counts agree with fresh measurement across edits", () => {
  fc.assert(fc.property(fc.array(fc.tuple(fc.string(), fc.integer({ min: 1, max: 8 }))), (edits) => {
    const measure = createRowMeasure();
    for (const [text, width] of edits) {
      const height = (line) => Math.max(1, Math.ceil(line.length / width));
      assert.deepEqual(measure(text, String(width), height), text.split("\n").map(height));
    }
  }), FUZZ);
});

test("line links point to the requested UTF-16 line boundaries", () => {
  assert.deepEqual(lineOffsets("😀\n\nlast", { start: 2, end: 2 }), { start: 3, end: 3 });
  assert.deepEqual(lineOffsets("😀\n\nlast", { start: 2, end: 4 }), { start: 3, end: 8 });
  assert.deepEqual(lineOffsets("one\n", { start: 500, end: 500 }), { start: 4, end: 4 });

  fc.assert(fc.property(
    fc.array(fc.string({ maxLength: 24 }).map((line) => line.replaceAll("\n", "")), { minLength: 1, maxLength: 30 }),
    fc.nat(100),
    fc.nat(100),
    (lines, a, b) => {
      const start = 1 + a % lines.length;
      const end = start + b % (lines.length - start + 1);
      const text = lines.join("\n");
      const offsets = lineOffsets(text, { start, end });
      const prefix = lines.slice(0, start - 1).map((line) => `${line}\n`).join("");
      assert.equal(offsets.start, prefix.length);
      assert.equal(text.slice(offsets.start, offsets.end), start === end ? "" : lines.slice(start - 1, end).join("\n"));
    },
  ), FUZZ);
});

test("breadcrumbs split both separators and keep the drive", () => {
  assert.deepEqual(breadcrumbs("C:\\Users\\JIAYUAN\\a.ts"), [
    "C:",
    "Users",
    "JIAYUAN",
    "a.ts",
  ]);
  assert.deepEqual(breadcrumbs("/etc/hosts"), ["etc", "hosts"]);
  assert.deepEqual(breadcrumbs("a.ts"), ["a.ts"]);
  assert.deepEqual(breadcrumbs(""), []);
});

test("crumbTrail pairs each segment with a real path", () => {
  assert.deepEqual(crumbTrail("C:/Users/X/a.ts"), [
    { name: "C:", path: "C:" },
    { name: "Users", path: "C:/Users" },
    { name: "X", path: "C:/Users/X" },
    { name: "a.ts", path: "C:/Users/X/a.ts" },
  ]);
});

test("crumbTrail normalizes backslashes", () => {
  assert.deepEqual(crumbTrail("C:\\Users\\a.ts"), [
    { name: "C:", path: "C:" },
    { name: "Users", path: "C:/Users" },
    { name: "a.ts", path: "C:/Users/a.ts" },
  ]);
});

test("crumbTrail keeps the root so a crumb resolves on POSIX", () => {
  // Regression: the segments came back relative ("Users/tim"), so clicking one
  // in the browser resolved it against the home directory instead.
  assert.deepEqual(crumbTrail("/Users/tim/Rep/a.ts"), [
    { name: "Users", path: "/Users" },
    { name: "tim", path: "/Users/tim" },
    { name: "Rep", path: "/Users/tim/Rep" },
    { name: "a.ts", path: "/Users/tim/Rep/a.ts" },
  ]);
  assert.deepEqual(crumbTrail("/etc/"), [{ name: "etc", path: "/etc" }]);
  assert.deepEqual(crumbTrail("src/a.ts"), [
    { name: "src", path: "src" },
    { name: "a.ts", path: "src/a.ts" },
  ]);
});

test("table paths and delimiters", () => {
  assert.equal(isTablePath("a.csv"), true);
  assert.equal(isTablePath("a.TSV"), true);
  assert.equal(isTablePath("a.tsv"), true);
  assert.equal(isTablePath("a.txt"), false);
  assert.equal(delimiterFor("a.csv"), ",");
  assert.equal(delimiterFor("a.tsv"), "\t");
});

test("parseTable reads a header and rows", () => {
  const table = parseTable("a,b\n1,2\n3,4\n", ",");
  assert.deepEqual(table.header, ["a", "b"]);
  assert.deepEqual(table.rows, [
    ["1", "2"],
    ["3", "4"],
  ]);
  assert.equal(table.truncated, false);
});

test("parseTable honours quoted fields", () => {
  const text = 'name,note\n"Smith, John","said ""hi""\nthen left"\n';
  const table = parseTable(text, ",");
  assert.deepEqual(table.rows, [["Smith, John", 'said "hi"\nthen left']]);
});

test("parseTable handles CRLF and a missing trailing newline", () => {
  const table = parseTable("a,b\r\n1,2\r\n3,4", ",");
  assert.deepEqual(table.header, ["a", "b"]);
  assert.deepEqual(table.rows, [
    ["1", "2"],
    ["3", "4"],
  ]);
});

test("parseTable caps the rows and reports truncation", () => {
  const body = Array.from({ length: 20 }, (_, i) => `${i},x`).join("\n");
  const table = parseTable(`n,v\n${body}\n`, ",", 5);
  assert.equal(table.rows.length, 5);
  assert.equal(table.truncated, true);
});

test("parseTable on empty input yields nothing", () => {
  const table = parseTable("", ",");
  assert.deepEqual(table.header, []);
  assert.deepEqual(table.rows, []);
});

test("parseTable reads tabs", () => {
  const table = parseTable("a\tb\n1\t2\n", "\t");
  assert.deepEqual(table.header, ["a", "b"]);
  assert.deepEqual(table.rows, [["1", "2"]]);
});

test("gutterText numbers logical lines", () => {
  assert.equal(gutterText(3, []), "1\n2\n3");
});

test("gutterText leaves a blank row per wrapped continuation", () => {
  assert.equal(gutterText(3, [1, 3, 1]), "1\n2\n\n\n3");
  assert.equal(gutterText(2, [4, 2]), "1\n\n\n\n2\n");
});

test("gutterText tolerates missing or zero row counts", () => {
  assert.equal(gutterText(3, [2]), "1\n\n2\n3");
  assert.equal(gutterText(2, [0, 1]), "1\n2");
});

test("gutterText always has one numbered row per line", () => {
  const rows = gutterText(5, [2, 1, 3])
    .split("\n")
    .filter((row) => row !== "");
  assert.deepEqual(rows, ["1", "2", "3", "4", "5"]);
});
test("session breadcrumbs keep absolute targets and never strip sibling prefixes", () => {
  for (const { base } of BASES) {
    const root = base.replace(/\\/g, "/").replace(/\/$/, "");
    assert.deepEqual(crumbTrail(`${root}/src/App.java`, base), [
      { name: "src", path: `${root}/src` }, { name: "App.java", path: `${root}/src/App.java` },
    ]);
    assert.deepEqual(crumbTrail(`${root}/README.md`, base), [{ name: "README.md", path: `${root}/README.md` }]);
    if (root) assert.deepEqual(crumbTrail(`${root}-old/file`, base), crumbTrail(`${root}-old/file`));
  }
});
