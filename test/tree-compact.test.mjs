import assert from "node:assert/strict";
import test from "node:test";
import {
  MAX_CHAIN,
  flattenTree,
  pendingChainExpansions,
} from "../src/tree.ts";
import {
  compileGlobs,
  matchesAncestor,
  matchesSelfOrAncestor,
} from "../src/glob.ts";
import { DEFAULT_TREE_SETTINGS } from "../src/settings.ts";

const name = (path) => path.split("/").at(-1);
const dir = (path) => ({ name: name(path), path, dir: true });
const file = (path) => ({ name: name(path), path, dir: false });

/**
 * A fake host file model. `listing` is what each folder holds on disk; a folder
 * has entries only once `loaded` contains it, as `file.tree.list` behaves.
 * Every listing read is recorded, so a test can prove what was asked for.
 */
function host(listing, { loaded = [], expanded = [], errors = [] } = {}) {
  const state = {
    loaded: new Set(loaded),
    expanded: new Set(expanded),
    errors: new Set(errors),
    reads: [],
  };
  const children = (path) => {
    state.reads.push(path);
    return state.loaded.has(path) ? (listing[path] ?? []) : [];
  };
  const isExpanded = (path) => state.expanded.has(path);
  const status = (path) =>
    state.expanded.has(path) || state.loaded.has(path) || state.errors.has(path)
      ? {
          expanded: state.expanded.has(path),
          loaded: state.loaded.has(path),
          error: state.errors.has(path) ? "EACCES" : undefined,
        }
      : undefined;
  // What the host does on expand: mark it and load its entries.
  const expand = (path) => {
    state.expanded.add(path);
    state.loaded.add(path);
  };
  return { state, children, isExpanded, status, expand };
}

function rulesFrom({ exclude = [], include = [], exceptions = [], separator = "." } = {}) {
  const ex = compileGlobs(exclude);
  const inc = compileGlobs(include);
  const exc = compileGlobs(exceptions);
  return {
    excluded: (path) => matchesSelfOrAncestor(ex, path),
    compactable: (path) =>
      matchesAncestor(inc, path) && !matchesSelfOrAncestor(exc, path),
    separator,
  };
}

const flat = (model, rules) =>
  flattenTree(model.children, model.isExpanded, model.status, 3000, rules);

/** Expands every pending chain member until nothing is left, like the rail's effect. */
function settle(model, rules) {
  for (let round = 0; round < 100; round += 1) {
    const pending = pendingChainExpansions(flat(model, rules).rows, model.isExpanded);
    if (pending.length === 0) return round;
    for (const path of pending) model.expand(path);
  }
  throw new Error("probing did not settle");
}

const view = (rows) => rows.map((row) => `${"  ".repeat(row.depth)}${row.name}`);

// The handoff example: a Java source root under compaction, resources not.
const project = {
  "": [dir("src")],
  src: [dir("src/main")],
  "src/main": [dir("src/main/java"), dir("src/main/resources")],
  "src/main/java": [dir("src/main/java/com")],
  "src/main/java/com": [dir("src/main/java/com/acme")],
  "src/main/java/com/acme": [dir("src/main/java/com/acme/backend")],
  "src/main/java/com/acme/backend": [
    dir("src/main/java/com/acme/backend/service"),
    dir("src/main/java/com/acme/backend/repository"),
  ],
  "src/main/java/com/acme/backend/service": [
    file("src/main/java/com/acme/backend/service/OrderService.java"),
  ],
  "src/main/java/com/acme/backend/repository": [
    file("src/main/java/com/acme/backend/repository/OrderRepository.java"),
  ],
  "src/main/resources": [dir("src/main/resources/db")],
  "src/main/resources/db": [dir("src/main/resources/db/migration")],
  "src/main/resources/db/migration": [file("src/main/resources/db/migration/V1.sql")],
};
const javaRules = rulesFrom({ include: ["**/src/**/java"] });

test("a single-child chain below a compaction root merges into one row", () => {
  const model = host(project, {
    loaded: Object.keys(project),
    expanded: ["", "src", "src/main", "src/main/java", "src/main/java/com", "src/main/resources", "src/main/resources/db"],
  });
  settle(model, javaRules);
  const { rows } = flat(model, javaRules);
  assert.deepEqual(view(rows), [
    "src",
    "  main",
    "    java",
    "      com.acme.backend",
    "        repository",
    "        service",
    "    resources",
    "      db",
    "        migration",
  ]);
  const compact = rows.find((row) => row.name === "com.acme.backend");
  assert.equal(compact.path, "src/main/java/com");
  assert.equal(compact.end, "src/main/java/com/acme/backend");
  assert.deepEqual(compact.chain, [
    "src/main/java/com",
    "src/main/java/com/acme",
    "src/main/java/com/acme/backend",
  ]);
});

test("the compaction root itself stays a normal row", () => {
  const model = host(project, { loaded: Object.keys(project), expanded: ["src", "src/main"] });
  const rows = flat(model, javaRules).rows;
  assert.ok(rows.some((row) => row.name === "java" && row.chain.length === 1));
});

test("without compaction rules the tree is unchanged", () => {
  const model = host(project, {
    loaded: Object.keys(project),
    expanded: ["src", "src/main", "src/main/java", "src/main/java/com"],
  });
  assert.deepEqual(view(flat(model, rulesFrom()).rows), [
    "src",
    "  main",
    "    java",
    "      com",
    "        acme",
    "    resources",
  ]);
  assert.ok(flat(model, rulesFrom()).rows.every((row) => row.chain.length === 1));
});

test("a visible file in an intermediate folder ends the chain", () => {
  const listing = {
    ...project,
    "src/main/java/com/acme": [
      dir("src/main/java/com/acme/backend"),
      file("src/main/java/com/acme/package-info.java"),
    ],
  };
  const model = host(listing, { loaded: Object.keys(listing), expanded: ["src", "src/main", "src/main/java", "src/main/java/com"] });
  settle(model, javaRules);
  const names = flat(model, javaRules).rows.map((row) => row.name);
  assert.ok(names.includes("com.acme"));
  assert.ok(names.includes("backend"));
  assert.ok(names.includes("package-info.java"));
});

test("a branch ends the chain", () => {
  const listing = {
    ...project,
    "src/main/java/com": [dir("src/main/java/com/acme"), dir("src/main/java/com/other")],
  };
  const model = host(listing, { loaded: Object.keys(listing), expanded: ["src", "src/main", "src/main/java"] });
  const names = flat(model, javaRules).rows.map((row) => row.name);
  assert.ok(names.includes("com"));
  assert.ok(!names.some((value) => value.startsWith("com.")));
});

test("an excluded sibling does not block the merge", () => {
  const listing = {
    ...project,
    "src/main/java/com/acme": [
      dir("src/main/java/com/acme/backend"),
      file("src/main/java/com/acme/Old.class"),
    ],
  };
  const rules = rulesFrom({ include: ["**/src/**/java"], exclude: ["**/*.class"] });
  const model = host(listing, { loaded: Object.keys(listing), expanded: ["src", "src/main", "src/main/java"] });
  assert.ok(flat(model, rules).rows.some((row) => row.name === "com.acme.backend"));
});

test("an excluded only child is not merged and not shown", () => {
  const rules = rulesFrom({ include: ["**/src/**/java"], exclude: ["**/backend"] });
  const model = host(project, { loaded: Object.keys(project), expanded: ["src", "src/main", "src/main/java", "src/main/java/com"] });
  const rows = flat(model, rules).rows;
  assert.ok(rows.some((row) => row.name === "com.acme"));
  assert.ok(!rows.some((row) => row.path.includes("backend")));
});

test("an exception keeps its subtree as a normal tree and stops the merge", () => {
  const rules = rulesFrom({ include: ["**/src/**/java"], exceptions: ["**/acme"] });
  const model = host(project, { loaded: Object.keys(project), expanded: ["src", "src/main", "src/main/java", "src/main/java/com", "src/main/java/com/acme"] });
  const names = view(flat(model, rules).rows);
  assert.ok(names.includes("      com"));
  assert.ok(names.includes("        acme"));
  assert.ok(names.includes("          backend"));
});

test("a literal dot in a folder name is kept apart from the label", () => {
  const listing = {
    "": [dir("src")],
    src: [dir("src/java")],
    "src/java": [dir("src/java/io.github")],
    "src/java/io.github": [dir("src/java/io.github/app")],
    "src/java/io.github/app": [file("src/java/io.github/app/Main.java")],
  };
  const model = host(listing, { loaded: Object.keys(listing), expanded: ["src", "src/java"] });
  const row = flat(model, javaRules).rows.find((item) => item.chain.length > 1);
  assert.equal(row.name, "io.github.app");
  assert.deepEqual(row.chain, ["src/java/io.github", "src/java/io.github/app"]);
  assert.equal(row.end, "src/java/io.github/app");
});

test("a custom separator only changes the label", () => {
  const rules = { ...javaRules, separator: "/" };
  const model = host(project, { loaded: Object.keys(project), expanded: ["src", "src/main", "src/main/java"] });
  const row = flat(model, rules).rows.find((item) => item.chain.length > 1);
  assert.equal(row.name, "com/acme/backend");
  assert.equal(row.path, "src/main/java/com");
});

test("an unloaded folder ends the chain; nothing is read below it", () => {
  const model = host(project, {
    loaded: ["", "src", "src/main", "src/main/java", "src/main/java/com"],
    expanded: ["src", "src/main", "src/main/java"],
  });
  const rows = flat(model, javaRules).rows;
  const row = rows.find((item) => item.path === "src/main/java/com");
  assert.equal(row.name, "com.acme");
  assert.equal(row.expanded, false);
  // Collapsed: no probing, so the deeper folders are never listed.
  assert.deepEqual(pendingChainExpansions(rows, model.isExpanded), []);
  assert.ok(!model.state.reads.includes("src/main/java/com/acme/backend"));
});

test("a loaded empty folder is a leaf, not a chain link", () => {
  const listing = { "": [dir("src")], src: [dir("src/java")], "src/java": [dir("src/java/a")], "src/java/a": [] };
  const model = host(listing, { loaded: Object.keys(listing), expanded: ["src", "src/java", "src/java/a"] });
  const rows = flat(model, javaRules).rows;
  assert.deepEqual(view(rows), ["src", "  java", "    a"]);
  assert.equal(rows.at(-1).loading, false);
});

test("a folder that failed to load ends the chain", () => {
  const model = host(project, {
    loaded: ["", "src", "src/main", "src/main/java"],
    expanded: ["src", "src/main", "src/main/java"],
    errors: ["src/main/java/com"],
  });
  const row = flat(model, javaRules).rows.find((item) => item.path === "src/main/java/com");
  assert.deepEqual(row.chain, ["src/main/java/com"]);
});

test("expanding a compact row probes one level at a time and stops at a branch", () => {
  const model = host(project, {
    loaded: ["", "src", "src/main", "src/main/java"],
    expanded: ["", "src", "src/main", "src/main/java"],
  });
  // The user expands `com`.
  model.expand("src/main/java/com");
  const rounds = settle(model, javaRules);
  assert.equal(rounds, 2, "acme, then backend: one level per round");
  assert.ok(model.state.loaded.has("src/main/java/com/acme/backend"));
  // The branch below `backend` is not probed.
  assert.ok(!model.state.loaded.has("src/main/java/com/acme/backend/service"));
  assert.ok(!model.state.loaded.has("src/main/java/com/acme/backend/repository"));
  // Unrelated branches are not touched.
  assert.ok(!model.state.loaded.has("src/main/resources"));
});

test("the initial view reads only loaded folders", () => {
  const model = host(project, { loaded: [""] });
  const rows = flat(model, javaRules).rows;
  assert.deepEqual(view(rows), ["src"]);
  assert.deepEqual([...new Set(model.state.reads)], [""]);
});

test("excluded folders are never listed", () => {
  const listing = {
    "": [dir("node_modules"), dir("web")],
    node_modules: [dir("node_modules/x")],
    web: [dir("web/node_modules"), file("web/index.ts")],
    "web/node_modules": [file("web/node_modules/y.js")],
  };
  const rules = rulesFrom({ exclude: ["**/node_modules"] });
  const model = host(listing, {
    loaded: Object.keys(listing),
    expanded: ["node_modules", "web", "web/node_modules"],
  });
  const rows = flat(model, rules).rows;
  assert.deepEqual(view(rows), ["web", "  index.ts"]);
  assert.ok(!model.state.reads.includes("node_modules"));
  assert.ok(!model.state.reads.includes("web/node_modules"));
});

test("a deep or looping chain stops at MAX_CHAIN", () => {
  // A symlink loop: a/l, a/l/l, … each holds only the next one.
  const children = (path) => {
    if (path === "") return [dir("java")];
    if (path === "java") return [dir("java/l")];
    return [dir(`${path}/l`)];
  };
  const status = () => ({ loaded: true, expanded: true });
  const rules = rulesFrom({ include: ["java"] });
  const { rows } = flattenTree(children, (path) => path === "java", status, 3000, rules);
  const row = rows.find((item) => item.path === "java/l");
  assert.equal(row.chain.length, MAX_CHAIN);
});

test("a new file that breaks a chain keeps the expansion below it", () => {
  // A copy of the listing, so the change below stays inside this test.
  const listing = { ...project };
  const model = host(listing, {
    loaded: Object.keys(listing),
    expanded: ["src", "src/main", "src/main/java", "src/main/java/com"],
  });
  settle(model, javaRules);
  assert.ok(flat(model, javaRules).rows.some((row) => row.name === "com.acme.backend"));

  // The agent adds a file to `acme`.
  listing["src/main/java/com/acme"] = [
    dir("src/main/java/com/acme/backend"),
    file("src/main/java/com/acme/New.java"),
  ];
  const names = view(flat(model, javaRules).rows);
  assert.ok(names.includes("      com.acme"));
  // `backend` was expanded as part of the chain, so it stays open.
  assert.ok(names.includes("        backend"));
  assert.ok(names.includes("          service"));
  assert.ok(names.includes("        New.java"));
  assert.deepEqual(project["src/main/java/com/acme"], [dir("src/main/java/com/acme/backend")]);
});

test("the default rules compact Java and Kotlin source roots only", () => {
  const rules = rulesFrom({
    include: DEFAULT_TREE_SETTINGS.compactDirectories.include,
    exclude: DEFAULT_TREE_SETTINGS.exclude,
  });
  const listing = {
    "": [dir("src"), dir("build")],
    src: [dir("src/main"), dir("src/test")],
    "src/main": [dir("src/main/kotlin")],
    "src/main/kotlin": [dir("src/main/kotlin/org")],
    "src/main/kotlin/org": [dir("src/main/kotlin/org/acme")],
    "src/main/kotlin/org/acme": [file("src/main/kotlin/org/acme/App.kt")],
    "src/test": [dir("src/test/data")],
    "src/test/data": [dir("src/test/data/x")],
    "src/test/data/x": [file("src/test/data/x/a.json")],
  };
  const model = host(listing, {
    loaded: Object.keys(listing),
    expanded: ["src", "src/main", "src/main/kotlin", "src/test", "src/test/data"],
  });
  const names = view(flat(model, rules).rows);
  assert.ok(names.includes("      org.acme"));
  assert.ok(names.includes("    data"));
  assert.ok(!names.some((value) => value.trim() === "build"));
});

test("a chain member that failed to load stops loading instead of spinning", () => {
  const model = host(project, {
    loaded: ["", "src", "src/main", "src/main/java", "src/main/java/com"],
    expanded: ["src", "src/main", "src/main/java", "src/main/java/com", "src/main/java/com/acme"],
    errors: ["src/main/java/com/acme"],
  });
  const row = flat(model, javaRules).rows.find((item) => item.path === "src/main/java/com");
  assert.deepEqual(row.chain, ["src/main/java/com", "src/main/java/com/acme"]);
  assert.equal(row.loading, false);
});
