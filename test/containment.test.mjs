import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { after } from "node:test";
import { isContained } from "../src/fs-core.ts";

// A session folder with a sibling the tree must never reach.
const top = await mkdtemp(join(tmpdir(), "containment-"));
const session = join(top, "session");
const sibling = join(top, "sibling");
await mkdir(join(session, "src", "main"), { recursive: true });
await mkdir(sibling, { recursive: true });
await writeFile(join(session, "src", "main", "App.java"), "class App {}\n");
await writeFile(join(sibling, "secret.txt"), "outside\n");
after(() => rm(top, { recursive: true, force: true }));

/** Creates a symlink, or skips the test where the platform refuses one. */
async function linkOrSkip(t, target, path, type) {
  try {
    await symlink(target, path, type);
    return true;
  } catch {
    t.skip("symlinks are not available here");
    return false;
  }
}

test("a file and a folder inside the session folder are contained", async () => {
  assert.equal(await isContained(join(session, "src"), session), true);
  assert.equal(
    await isContained(join(session, "src", "main", "App.java"), session),
    true,
  );
});

test("the root itself, a sibling and a parent are not contained", async () => {
  assert.equal(await isContained(session, session), false);
  assert.equal(await isContained(join(sibling, "secret.txt"), session), false);
  assert.equal(await isContained(top, session), false);
  // A prefix match is not containment: "session-old" is not inside "session".
  await mkdir(`${session}-old`, { recursive: true });
  assert.equal(await isContained(`${session}-old`, session), false);
});

test("a missing path or an empty root fails safe", async () => {
  const errors = [];
  assert.equal(
    await isContained(join(session, "missing.txt"), session, (error) => errors.push(error)),
    false,
  );
  // The cause reaches the caller, so the main process can log it.
  assert.equal(errors.length, 1);
  assert.match(String(errors[0]), /ENOENT/);
  assert.equal(await isContained(join(session, "src"), ""), false);
});

test("a symlink that leaves the session folder is not followed", async (t) => {
  const outward = join(session, "outward");
  if (!(await linkOrSkip(t, sibling, outward, "dir"))) return;
  assert.equal(await isContained(outward, session), false);
  assert.equal(await isContained(join(outward, "secret.txt"), session), false);
});

test("a symlink that stays inside the session folder is allowed", async (t) => {
  const inward = join(session, "inward");
  if (!(await linkOrSkip(t, join(session, "src"), inward, "dir"))) return;
  assert.equal(await isContained(join(inward, "main", "App.java"), session), true);
});

test("a session folder reached through a symlink still contains its files", async (t) => {
  const alias = join(top, "alias");
  if (!(await linkOrSkip(t, session, alias, "dir"))) return;
  assert.equal(await isContained(join(alias, "src"), alias), true);
  assert.equal(await isContained(join(sibling, "secret.txt"), alias), false);
});
