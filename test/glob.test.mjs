import assert from "node:assert/strict";
import test from "node:test";
import fc from "fast-check";
import {
  compileGlobs,
  fileMask,
  fileMatches,
  globProblem,
  matchesAncestor,
  matchesGlob,
  matchesSelfOrAncestor,
  normalizeGlob,
} from "../src/glob.ts";
import { FUZZ } from "./fixtures/fuzz.mjs";
import { DEFAULT_TREE_SETTINGS } from "../src/settings.ts";

test("default exclusions hide dotfiles and descendants but keep ordinary dotted names", () => {
  const set = compileGlobs(DEFAULT_TREE_SETTINGS.exclude);
  for (const path of [".env", ".config/app", "lib/.hidden", "lib/.custom/src/a.ts"]) {
    assert.equal(matchesSelfOrAncestor(set, path), true, path);
  }
  assert.equal(matchesSelfOrAncestor(set, "org.example/file.test.ts"), false);
});

const rules = (...patterns) => compileGlobs(patterns);

test("file masks narrow fuzzy candidates by filename or relative path", () => {
  const paths = [
    "Adjustment.java", "src/AdjustmentA.java", "src/test/adjustment12.JAVA",
    "src/PreAdjustment.java", "src/Adjustment.java.bak", "out/Adjustment.java", "../Adjustment.java",
  ];
  const search = (query) => fileMatches(paths, query, rules("out"), fileMask(query));
  assert.equal(fileMask("Adjustment*.java").query, "Adjustment.java");
  assert.equal(fileMask("**/src/**/Adj*.java").query, "src/Adj.java");
  assert.equal(fileMask("Adj"), undefined);
  assert.deepEqual(search("Adjustment*.java"), paths.slice(0, 3));
  assert.deepEqual(search("src\\Adjustment?.java"), [paths[1]]);
  assert.deepEqual(search("src/**/Adjustment*.java"), paths.slice(1, 3));
  assert.deepEqual(search("*Adjustment*.java"), paths.slice(0, 4));
  assert.deepEqual(search("*.bak"), [paths[4]]);
  assert.deepEqual(search("*"), paths.slice(0, 5));
});

test("file suggestions preserve ranked duplicates by folder and prioritize exact paths", () => {
  const paths = ["src/A.ts", "build/A.ts", "../other/A.ts", "/other/A.ts", "test/A.ts", "A.ts"];
  const exclude = rules("**/build");
  assert.deepEqual(fileMatches(paths, "A", exclude), ["src/A.ts", "test/A.ts", "A.ts"]);
  assert.deepEqual(fileMatches(paths, "A.ts", exclude), ["A.ts", "src/A.ts", "test/A.ts"]);
  assert.deepEqual(fileMatches(paths, "test\\A.ts", exclude), ["test/A.ts", "src/A.ts", "A.ts"]);
});

test("`**/name` matches at the root and at any depth", () => {
  const set = rules("**/build");
  assert.equal(matchesGlob(set, "build"), true);
  assert.equal(matchesGlob(set, "service-a/build"), true);
  assert.equal(matchesGlob(set, "a/b/c/build"), true);
  assert.equal(matchesGlob(set, "rebuild"), false);
  assert.equal(matchesGlob(set, "build.gradle"), false);
  assert.equal(matchesGlob(set, "a/build/x"), false);
});

test("`**/*.log` matches root and nested files, not a folder prefix", () => {
  const set = rules("**/*.log");
  assert.equal(matchesGlob(set, "app.log"), true);
  assert.equal(matchesGlob(set, "a/b/app.log"), true);
  assert.equal(matchesGlob(set, "app.log.gz"), false);
  assert.equal(matchesGlob(set, "a/log"), false);
});

test("a pattern without wildcards is one exact relative path", () => {
  const set = rules("service-a/docs");
  assert.equal(matchesGlob(set, "service-a/docs"), true);
  assert.equal(matchesGlob(set, "other/service-a/docs"), false);
  assert.equal(matchesGlob(set, "service-a/docs2"), false);
  assert.equal(matchesGlob(set, "docs"), false);
});

test("`*` and `?` stay inside one segment", () => {
  const star = rules("src/*.ts");
  assert.equal(matchesGlob(star, "src/a.ts"), true);
  assert.equal(matchesGlob(star, "src/a/b.ts"), false);
  const one = rules("v?.sql");
  assert.equal(matchesGlob(one, "v1.sql"), true);
  assert.equal(matchesGlob(one, "v10.sql"), false);
  assert.equal(matchesGlob(one, "v/.sql"), false);
});

test("`**` in the middle matches zero or more segments", () => {
  const set = rules("**/src/**/java");
  assert.equal(matchesGlob(set, "src/java"), true);
  assert.equal(matchesGlob(set, "src/main/java"), true);
  assert.equal(matchesGlob(set, "svc/src/main/java"), true);
  assert.equal(matchesGlob(set, "src/main/javascript"), false);
  assert.equal(matchesGlob(set, "src/main/java/com"), false);
});

test("a trailing `**` covers the folder and everything below it", () => {
  const set = rules("docs/**");
  assert.equal(matchesGlob(set, "docs"), true);
  assert.equal(matchesGlob(set, "docs/a/b.md"), true);
  assert.equal(matchesGlob(set, "docs2"), false);
});

test("regex characters in a name match literally", () => {
  const set = rules("a+b(1).txt");
  assert.equal(matchesGlob(set, "a+b(1).txt"), true);
  assert.equal(matchesGlob(set, "aab(1).txt"), false);
  assert.equal(matchesGlob(rules("*.ts"), "a.tsx"), false);
});

test("matching is case-sensitive", () => {
  assert.equal(matchesGlob(rules("**/Build"), "build"), false);
});

test("an excluded folder hides every path below it", () => {
  const set = rules("**/node_modules");
  assert.equal(matchesSelfOrAncestor(set, "node_modules"), true);
  assert.equal(matchesSelfOrAncestor(set, "web/node_modules/x/index.js"), true);
  assert.equal(matchesSelfOrAncestor(set, "web/src/index.js"), false);
  // The file itself does not match `**/node_modules`; its ancestor does.
  assert.equal(matchesGlob(set, "web/node_modules/x/index.js"), false);
});

test("duplicate names elsewhere are not excluded by an exact path", () => {
  const set = rules("a/docs");
  assert.equal(matchesSelfOrAncestor(set, "a/docs/readme.md"), true);
  assert.equal(matchesSelfOrAncestor(set, "b/docs/readme.md"), false);
});

test("an ancestor match excludes the path itself", () => {
  const set = rules("**/java");
  assert.equal(matchesAncestor(set, "src/main/java"), false);
  assert.equal(matchesAncestor(set, "src/main/java/com"), true);
});

test("empty rules match nothing", () => {
  const set = compileGlobs([]);
  assert.equal(matchesSelfOrAncestor(set, "anything"), false);
  assert.equal(matchesGlob(set, "anything"), false);
  assert.deepEqual(compileGlobs(["", "   "]), { rules: [], invalid: [] });
});

test("unsupported syntax is reported, not matched literally", () => {
  const set = compileGlobs(["!keep.log", "[ab].txt", "{a,b}", "../up", "./", "**/ok"]);
  assert.deepEqual(set.invalid, ["!keep.log", "[ab].txt", "{a,b}", "../up", "./"]);
  assert.equal(set.rules.length, 1);
  assert.match(globProblem("!x"), /negation/);
  assert.match(globProblem("[x]"), /not supported/);
  assert.equal(globProblem("**/x"), undefined);
});

test("patterns are normalized like session paths", () => {
  assert.equal(normalizeGlob(" ./src\\main/ "), "src/main");
  assert.equal(normalizeGlob("/build/"), "build");
  assert.equal(matchesGlob(rules("/build/"), "build"), true);
  assert.equal(matchesGlob(rules("**/build"), "\\build\\"), true);
});

// Segments of letters, so every generated path is a plain relative path.
const segment = fc.stringMatching(/^[a-z][a-z0-9._-]{0,6}$/);
const path = fc.array(segment, { minLength: 1, maxLength: 6 }).map((parts) => parts.join("/"));

test("a filename mask finds a literal suffix at any depth", () => {
  fc.assert(fc.property(path, segment, (folder, suffix) => {
    const mask = fileMask(`*${suffix}`);
    assert.equal(mask.query, suffix);
    assert.ok(mask.matches(`${folder}/prefix${suffix}`));
    assert.ok(!mask.matches(`${folder}/${suffix}/other!`));
  }), FUZZ);
});

test("search masks agree with tree globs for lowercase session paths", () => {
  const part = fc.constantFrom("**", "a*", "?", "*", "*b?", "a", "a*b*", "??");
  const name = fc.stringMatching(/^[ab]{1,5}$/);
  fc.assert(fc.property(fc.array(part, { minLength: 1, maxLength: 5 }),
    fc.array(name, { minLength: 1, maxLength: 5 }), (parts, names) => {
      const pattern = parts.join("/");
      const mask = fileMask(pattern);
      if (!mask) return;
      const value = names.join("/");
      const expected = matchesGlob(rules(parts.length === 1 ? `**/${pattern}` : pattern), value);
      assert.equal(mask.matches(value), expected);
    }), FUZZ);
});

test("a literal pattern matches exactly its own path", () => {
  fc.assert(
    fc.property(path, path, (pattern, other) => {
      const set = compileGlobs([pattern]);
      assert.equal(matchesGlob(set, pattern), true);
      assert.equal(matchesGlob(set, other), pattern === other);
    }),
    FUZZ,
  );
});

test("`**/<last segment>` matches a path wherever it sits", () => {
  fc.assert(
    fc.property(path, (value) => {
      const last = value.split("/").at(-1);
      assert.equal(matchesGlob(compileGlobs([`**/${last}`]), value), true);
    }),
    FUZZ,
  );
});

test("a matching ancestor excludes every descendant", () => {
  fc.assert(
    fc.property(path, path, (folder, rest) => {
      const set = compileGlobs([folder]);
      assert.equal(matchesSelfOrAncestor(set, `${folder}/${rest}`), true);
      assert.equal(matchesAncestor(set, `${folder}/${rest}`), true);
    }),
    FUZZ,
  );
});
