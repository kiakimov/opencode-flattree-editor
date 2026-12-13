import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rename, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { createEntry, deleteEntry, deletionIdentity } from "../src/fs-core.ts";

async function fixture(t) {
  const top = await mkdtemp(join(tmpdir(), "flattree-manage-"));
  t.after(() => rm(top, { recursive: true, force: true }));
  const root = join(top, "session");
  await mkdir(root);
  return { top, root };
}

test("root and nested creation never overwrite or accept paths", async (t) => {
  const { root } = await fixture(t);
  const dir = await createEntry(root, root, "folder name", true);
  for (const parent of [root, dir]) {
    const file = await createEntry(root, parent, "file.ts", false);
    assert.equal(await readFile(file, "utf8"), "");
    await writeFile(file, "keep");
    await assert.rejects(createEntry(root, parent, "file.ts", false), /EEXIST/);
    assert.equal(await readFile(file, "utf8"), "keep");
    for (const name of ["", ".", "..", "../escape", "a/b", "a\\b", " "]) {
      await assert.rejects(createEntry(root, parent, name, true), /INVALID_NAME/);
    }
  }
});

test("delete rejects root, sibling, type change and replacement after confirmation", async (t) => {
  const { top, root } = await fixture(t);
  const file = await createEntry(root, root, "item", false);
  for (const path of [root, top, join(top, "session-old")]) {
    await assert.rejects(deleteEntry(root, path, true, ""), /UNSAFE_TARGET/);
  }
  const expected = await deletionIdentity(root, file, false);
  await rename(file, join(root, "old"));
  await writeFile(file, "replacement");
  await assert.rejects(deleteEntry(root, file, false, expected), /TARGET_CHANGED/);
  await assert.rejects(deletionIdentity(root, file, true), /TARGET_CHANGED/);
  assert.equal(await readFile(file, "utf8"), "replacement");
  await deleteEntry(root, file, false, await deletionIdentity(root, file, false));
  await assert.rejects(readFile(file), /ENOENT/);
});

test("recursive deletion does not follow links, and direct operations reject aliases", async (t) => {
  const { top, root } = await fixture(t);
  const dir = await createEntry(root, root, "dir", true);
  const nested = await createEntry(root, dir, "nested", true);
  const file = await createEntry(root, nested, "file", false);
  const sibling = join(top, "other");
  await mkdir(sibling);
  await writeFile(join(sibling, "keep"), "outside");
  const link = join(dir, "alias");
  await symlink(sibling, link, "junction");
  await assert.rejects(createEntry(root, link, "bad", false), /UNSAFE_TARGET/);
  await assert.rejects(deletionIdentity(root, join(link, "keep"), false), /UNSAFE_TARGET/);
  await assert.rejects(deletionIdentity(root, link, true), /UNSAFE_TARGET/);
  await deleteEntry(root, dir, true, await deletionIdentity(root, dir, true));
  await assert.rejects(readFile(file), /ENOENT/);
  assert.equal(await readFile(join(sibling, "keep"), "utf8"), "outside");
});
