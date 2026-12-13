import test from "node:test";
import assert from "node:assert/strict";
import fc from "fast-check";
import { convertIndentation, detectIndentation, indentLines, outdentLines } from "../src/edit.ts";

test("indentation detection ignores blank lines and falls back on ties", () => {
  assert.equal(detectIndentation("a\n\t\n  \n"), undefined);
  assert.equal(detectIndentation("\tx\n  y"), undefined);
  assert.equal(detectIndentation("\tx\n\ty\n    z"), "tabs");
  assert.equal(detectIndentation("  x\n    y\n\tz"), "spaces");
});

test("conversion preserves alignment, partial units and embedded whitespace", () => {
  assert.equal(outdentLines("\t\ttext", 2, 2, "    ").text, "\ttext");
  assert.equal(outdentLines("    \ttext", 4, 4, "    ").text, "\ttext");
  assert.equal(convertIndentation("  \tx\ty\n      z", "tabs", 4), "\tx\ty\n\t  z");
  assert.equal(convertIndentation("\tx\ty", "spaces", 4), "    x\ty");
  for (const unit of ["\t", "    "]) {
    const result = indentLines("abc", 0, 0, unit);
    assert.equal(result.text, unit + "abc");
    assert.equal(outdentLines(result.text, result.end, result.end, unit).text, "abc");
  }
});

test("switching indentation twice preserves visual columns", () => {
  fc.assert(fc.property(fc.string({ unit: fc.constantFrom(" ", "\t", "x", "\n") }), fc.integer({min:1,max:8}), (text, width) => {
    const spaces = convertIndentation(text, "spaces", width);
    assert.equal(convertIndentation(convertIndentation(text, "tabs", width), "spaces", width), spaces);
  }));
});
