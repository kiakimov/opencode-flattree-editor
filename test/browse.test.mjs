import assert from "node:assert/strict";
import test from "node:test";
import { filterBrowseEntries, limitEntries, parentOf, readBrowseFolder, sortEntries } from "../src/browse.ts";
import { compileGlobs } from "../src/glob.ts";
import { BASES } from "./fixtures/paths.mjs";

test("sortEntries puts folders first, then names in human order", () => {
  const sorted = sortEntries([
    { name: "b.ts", dir: false },
    { name: "a.ts", dir: false },
    { name: "src", dir: true },
    { name: "10.ts", dir: false },
    { name: "2.ts", dir: false },
    { name: "Assets", dir: true },
  ]);
  assert.deepEqual(
    sorted.map((entry) => entry.name),
    ["Assets", "src", "2.ts", "10.ts", "a.ts", "b.ts"],
  );
});

test("sortEntries does not mutate its input", () => {
  const input = [
    { name: "b", dir: false },
    { name: "a", dir: false },
  ];
  sortEntries(input);
  assert.equal(input[0].name, "b");
});

test("parentOf walks up a directory", () => {
  assert.equal(parentOf("C:/Users/X/Rep/src"), "C:/Users/X/Rep");
  assert.equal(parentOf("C:\\Users\\X\\Rep"), "C:/Users/X");
});

test("parentOf keeps a drive rooted", () => {
  assert.equal(parentOf("C:/Users"), "C:/");
});

test("parentOf at a root has no parent", () => {
  assert.equal(parentOf("C:/"), "");
  assert.equal(parentOf("C:"), "");
  assert.equal(parentOf("/"), "");
});

test("parentOf handles a posix root", () => {
  assert.equal(parentOf("/etc/hosts"), "/etc");
  assert.equal(parentOf("/etc"), "/");
});

test("parentOf trims trailing separators", () => {
  assert.equal(parentOf("C:/Users/X/"), "C:/Users");
});

test("limitEntries caps a huge folder and reports the real total", () => {
  const many = Array.from({ length: 5000 }, (_, index) => ({
    name: `f${index}`,
    dir: false,
  }));
  const { entries, total } = limitEntries(many);
  assert.equal(entries.length, 2000);
  assert.equal(total, 5000);
  assert.equal(entries[0].name, "f0");
});

test("limitEntries keeps a small folder whole", () => {
  const { entries, total } = limitEntries([{ name: "a", dir: false }]);
  assert.equal(entries.length, 1);
  assert.equal(total, 1);
});

test("Browse filters children even when the open folder is itself excluded", () => {
  const entries = [
    { name: "workflows", dir: true },
    { name: ".env", dir: false },
    { name: "private.yml", dir: false },
  ];
  const exclusions = compileGlobs(["**/.*", ".github/private.yml"]);
  for (const { base: root } of BASES) {
    const dir = `${root.replace(/[\\/]$/, "")}/.github`;
    assert.deepEqual(filterBrowseEntries(entries, root, dir, exclusions), [entries[0]]);
  }
});

test("refresh skips missing folders and stops at the nearest existing parent", async () => {
  const root = BASES[0].base.replace(/[\\/]$/, "") + "/workspace";
  const dir = `${root}/removed/sub`;
  const calls = [];
  const list = async (path) => {
    calls.push(path);
    if (path !== root) throw new Error("FILE_EDITOR:FOLDER_MISSING");
    return { entries: [], total: 0 };
  };
  assert.deepEqual(await readBrowseFolder(dir, list, () => true, root), { dir: root, entries: [], total: 0 });
  assert.deepEqual(calls, [dir, `${root}/removed`, root]);
  await assert.rejects(readBrowseFolder(dir, list, () => true), /FOLDER_MISSING/);
});

test("refresh never climbs above the recovery root or past a permission error", async () => {
  const root = BASES[0].base.replace(/[\\/]$/, "") + "/workspace";
  for (const [dir, failure] of [[root, "FILE_EDITOR:FOLDER_MISSING"], [`${root}/sub`, "EACCES"]]) {
    const calls = [];
    await assert.rejects(readBrowseFolder(dir, async (path) => {
      calls.push(path);
      throw new Error(failure);
    }, () => true, root), new RegExp(failure));
    assert.deepEqual(calls, [dir]);
  }
});

test("an obsolete refresh does not read an ancestor", async () => {
  let current = true;
  const root = BASES[0].base.replace(/[\\/]$/, "") + "/workspace";
  const dir = `${root}/removed`;
  assert.equal(await readBrowseFolder(dir, async (path) => {
    assert.equal(path, dir);
    current = false;
    throw new Error("FILE_EDITOR:FOLDER_MISSING");
  }, () => current, root), undefined);
});
