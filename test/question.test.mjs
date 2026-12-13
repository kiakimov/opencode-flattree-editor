import assert from "node:assert/strict";
import test from "node:test";
import fc from "fast-check";
import {
  composerSelection,
  lineSpanOf,
  linesOf,
  spanLabel,
} from "../src/question.ts";
import { FUZZ } from "./fixtures/fuzz.mjs";

const text = "line one\nline two\nline three\n";
const at = (needle) => text.indexOf(needle);

test("a caret selects its own line", () => {
  assert.deepEqual(lineSpanOf(text, 0, 0), { start: 1, end: 1 });
  assert.deepEqual(lineSpanOf(text, at("two"), at("two")), { start: 2, end: 2 });
  // The caret at the very end sits on the empty last line.
  assert.deepEqual(lineSpanOf(text, text.length, text.length), { start: 4, end: 4 });
});

test("a multiline selection covers every touched line", () => {
  assert.deepEqual(lineSpanOf(text, at("one"), at("three") + 2), { start: 1, end: 3 });
});

test("selection direction does not matter", () => {
  assert.deepEqual(
    lineSpanOf(text, at("three"), at("one")),
    lineSpanOf(text, at("one"), at("three")),
  );
});

test("a selection ending right after a line break stops on that line", () => {
  // Line 2 selected whole, as a triple click or a drag to the next line does.
  const start = at("line two");
  const end = at("line three");
  assert.deepEqual(lineSpanOf(text, start, end), { start: 2, end: 2 });
  // Only the line break itself still names its line.
  assert.deepEqual(lineSpanOf(text, start - 1, start), { start: 1, end: 1 });
});

test("an end-of-line boundary without the break stays on the line", () => {
  const end = at("\nline two");
  assert.deepEqual(lineSpanOf(text, 0, end), { start: 1, end: 1 });
});

test("CRLF text counts lines like LF text", () => {
  const crlf = "a\r\nb\r\nc";
  assert.deepEqual(lineSpanOf(crlf, crlf.indexOf("b"), crlf.indexOf("c")), {
    start: 2,
    end: 2,
  });
  assert.deepEqual(lineSpanOf(crlf, 0, crlf.length), { start: 1, end: 3 });
});

test("surrogate pairs are UTF-16 offsets, not lines", () => {
  const emoji = "😀😀\nx😀\n";
  // Offsets inside a pair still land on the right line.
  assert.deepEqual(lineSpanOf(emoji, 1, 1), { start: 1, end: 1 });
  assert.deepEqual(lineSpanOf(emoji, emoji.indexOf("x"), emoji.length - 1), {
    start: 2,
    end: 2,
  });
});

test("out-of-range offsets are clamped", () => {
  assert.deepEqual(lineSpanOf(text, -5, 3), { start: 1, end: 1 });
  assert.deepEqual(lineSpanOf(text, 0, 10_000), { start: 1, end: 3 });
  assert.deepEqual(lineSpanOf(text, Number.NaN, Number.NaN), { start: 1, end: 1 });
  assert.deepEqual(lineSpanOf("", 0, 0), { start: 1, end: 1 });
});

test("the composer selection is line based, as the app sends it", () => {
  assert.deepEqual(composerSelection({ start: 8, end: 9 }), {
    startLine: 8,
    endLine: 9,
    startChar: 0,
    endChar: 0,
  });
});

test("previews and labels", () => {
  assert.deepEqual(linesOf(text, { start: 2, end: 3 }, 2), ["line two", "line three"]);
  assert.deepEqual(linesOf(text, { start: 1, end: 3 }, 1), ["line one"]);
  assert.equal(spanLabel({ start: 8, end: 8 }), "line 8");
  assert.equal(spanLabel({ start: 8, end: 9 }), "lines 8–9");
});

test("the span always lies inside the text and is ordered", () => {
  fc.assert(
    fc.property(
      fc.string({ maxLength: 60, unit: fc.constantFrom("a", "\n", "\r", "😀", " ") }),
      fc.integer({ min: -5, max: 80 }),
      fc.integer({ min: -5, max: 80 }),
      (value, from, to) => {
        const span = lineSpanOf(value, from, to);
        const lines = value.split("\n").length;
        assert.ok(span.start >= 1 && span.start <= span.end && span.end <= lines);
        assert.deepEqual(lineSpanOf(value, to, from), span);
      },
    ),
    FUZZ,
  );
});
