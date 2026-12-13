import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import test from "node:test";
import { detectLanguage, highlight } from "../src/highlight.ts";
import { delimiterFor, parseTable } from "../src/view.ts";

// Real source and sample data complement the tests with generated inputs.

const SOURCE = readdirSync("src")
  .filter((name) => /\.tsx?$/.test(name))
  .map((name) => `src/${name}`);

for (const path of [...SOURCE, "README.md"]) {
  const text = readFileSync(path, "utf8");

  test(`${path} survives the tokenizer`, () => {
    const tokens = highlight(text, detectLanguage(path));
    if (!tokens) return; // plain, or over the size cap by design
    assert.equal(tokens.map((token) => token.text).join(""), text);
  });
}

test("the sample CSV parses with a stable column count", () => {
  const path = "test/fixtures/workouts.csv";
  const text = readFileSync(path, "utf8");
  const table = parseTable(text, delimiterFor(path));
  assert.equal(table.header.length, 6);
  assert.equal(table.truncated, false);
  assert.equal(table.rows.length, 10);
  for (const row of table.rows) {
    assert.equal(row.length, table.header.length, `Unexpected columns: ${JSON.stringify(row)}`);
  }
});
