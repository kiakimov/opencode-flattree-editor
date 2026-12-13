import assert from "node:assert/strict";
import test from "node:test";
import fc from "fast-check";
import { FUZZ } from "./fixtures/fuzz.mjs";
import { BASES } from "./fixtures/paths.mjs";
import {
  basenameOf,
  BINARY_EXTENSIONS,
  extension,
  fileLinkLocation,
  folderOf,
  isFileLink,
  isMarkdown,
  isTextPath,
  linkBase,
  looksLikeFileName,
} from "../src/links.ts";

test("extension reads the last segment only", () => {
  assert.equal(extension("src/App.TSX"), "tsx");
  assert.equal(extension("C:\\a\\b.tar.gz"), "gz");
  assert.equal(extension("Makefile"), "");
  assert.equal(extension(".env"), "");
});

test("isTextPath routes binaries to the app preview", () => {
  assert.equal(isTextPath("a.png"), false);
  assert.equal(isTextPath("a.PDF"), false);
  assert.equal(isTextPath("a.ts"), true);
  assert.equal(isTextPath("Makefile"), true);
  assert.equal(BINARY_EXTENSIONS.has("png"), true);
  assert.equal(BINARY_EXTENSIONS.has("ts"), false);
});

test("isMarkdown covers the extensions the host renderer handles", () => {
  assert.equal(isMarkdown("README.md"), true);
  assert.equal(isMarkdown("docs/x.MDX"), true);
  assert.equal(isMarkdown("a.markdown"), true);
  assert.equal(isMarkdown("a.txt"), false);
});

test("basenameOf keeps the file name", () => {
  assert.equal(basenameOf("C:\\a\\b.ts"), "b.ts");
  assert.equal(basenameOf("/a/b.ts"), "b.ts");
  assert.equal(basenameOf("b.ts"), "b.ts");
});

test("folderOf keeps everything before the file name", () => {
  assert.equal(folderOf("C:/Users/X/Rep/a.ts"), "C:/Users/X/Rep");
  assert.equal(folderOf("C:\\Users\\X\\a.ts"), "C:/Users/X");
  assert.equal(folderOf("a.ts"), "");
});

test("looksLikeFileName accepts bare names with or without an extension", () => {
  assert.equal(looksLikeFileName("README.md"), true);
  assert.equal(looksLikeFileName("Node.js"), true);
  assert.equal(looksLikeFileName("file.tar.gz"), true);
  assert.equal(looksLikeFileName("e.g."), false);
  assert.equal(looksLikeFileName("src/a.ts"), false);
  assert.equal(looksLikeFileName("Makefile"), true);
  assert.equal(looksLikeFileName(".env"), true);
  assert.equal(looksLikeFileName("read me"), false);
});

test("isFileLink accepts files and rejects URLs and prose", () => {
  assert.equal(isFileLink({ href: "README.md" }), true);
  assert.equal(isFileLink({ href: "src/a.ts" }), true);
  assert.equal(isFileLink({ href: "C:\\x\\a.ts" }), true);
  assert.equal(isFileLink({ href: "file:///C:/x/a.ts", exact: true }), false);
  assert.equal(isFileLink({ href: "C:/x/Makefile" }), true);
  assert.equal(isFileLink({ href: "dir", exact: true }), true);
  assert.equal(isFileLink({ href: " https://example.com ", exact: true }), false);
  assert.equal(isFileLink({ href: "x://example.com" }), false);
  assert.equal(isFileLink({ href: "mailto:a@b.co" }), false);
  assert.equal(isFileLink({ href: "node:path" }), false);
  assert.equal(isFileLink({ href: "#anchor" }), false);
  assert.equal(isFileLink({ href: "" }), false);
  assert.equal(isFileLink({ href: "dir" }), true);
  assert.equal(isFileLink({ href: "one sentence" }), false);
});

test("a known file flag never makes an explicit URI eligible", () => {
  fc.assert(fc.property(fc.string({ maxLength: 80 }), (suffix) => {
    for (const prefix of ["https://", "file://", "mailto:", "opencode:"]) {
      assert.equal(isFileLink({ href: `${prefix}${suffix}#L42`, exact: true }), false);
      assert.equal(isFileLink({ href: `${prefix}${suffix}:43-45`, exact: true }), false);
    }
  }), FUZZ);
});

test("file links round-trip line numbers and ranges across workspace roots", () => {
  fc.assert(fc.property(fc.integer({ min: 1, max: 10_000 }), fc.nat(300), (line, length) => {
    for (const { base } of BASES) {
      const path = `${base.replace(/[\\/]$/, "")}/source.ts`;
      assert.deepEqual(fileLinkLocation(`${path}:${line}`), {
        path, lines: { start: line, end: line },
      });
      assert.deepEqual(fileLinkLocation(`${path}#L${line}-L${line + length}`), {
        path, lines: { start: line, end: line + length },
      });
      assert.deepEqual(fileLinkLocation(`${path}:${line}-${line + length}`), {
        path, lines: { start: line, end: line + length },
      });
    }
  }), FUZZ);
  assert.deepEqual(fileLinkLocation("Makefile#L42"), { path: "Makefile", lines: { start: 42, end: 42 } });
  assert.deepEqual(fileLinkLocation("src/main.ts#L42-L30"), { path: "src/main.ts#L42-L30" });
  assert.deepEqual(fileLinkLocation("src/main.ts:45-43"), { path: "src/main.ts:45-43" });
  assert.equal(isFileLink({ href: "tel:1234" }), false);
  assert.equal(isFileLink({ href: "tel:43-45" }), false);
});

test("linkBase prefers the absolute base and joins a relative one", () => {
  assert.equal(linkBase({ base: "C:\\x" }, "C:/w"), "C:\\x");
  assert.equal(linkBase({ base: "/abs" }, "C:/w"), "/abs");
  assert.equal(linkBase({ base: "~/x" }, "C:/w"), "~/x");
  assert.equal(linkBase({ base: "sub" }, "C:/w"), "C:/w/sub");
  assert.equal(linkBase({}, "C:/w"), "C:/w");
  assert.equal(linkBase({ base: "sub" }, ""), "sub");
});
