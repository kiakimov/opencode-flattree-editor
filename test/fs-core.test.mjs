import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { link, mkdir, mkdtemp, readFile, readdir, realpath, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import {
  MAX_BYTES,
  gitHead,
  gitChanges,
  gitRoot,
  inspectLinkTarget,
  isTextFile,
  looksLikeText,
  parseGitChanges,
  readTextFile,
  resolvePath,
  samePath,
  writeTextFile,
} from "../src/fs-core.ts";

const dir = await mkdtemp(join(tmpdir(), "fs-core-"));

test("resolving a decoded file URL keeps spaces at the end of the filename", () => {
  const path = join(dir, "note.txt ");
  assert.equal(resolvePath(path, dir), path);
  assert.equal(resolvePath("note.txt ", dir), path);
});

test("message paths distinguish folders, text, and files for the default preview", async () => {
  const folder = join(dir, "notes.pdf");
  const text = join(folder, "README");
  const binary = join(folder, "opaque");
  const large = join(folder, "large.txt");
  const knownBinary = join(folder, "image.png");
  await mkdir(folder);
  await writeFile(text, "hello\n");
  await writeFile(binary, Buffer.from([0, 1, 2, 3]));
  await writeFile(large, Buffer.alloc(MAX_BYTES + 1, 65));
  await writeFile(knownBinary, "opened by the native handler");

  assert.deepEqual(await inspectLinkTarget(folder, true), { path: folder, kind: "directory" });
  assert.deepEqual(await inspectLinkTarget(text, true), { path: text, kind: "file" });
  assert.deepEqual(await inspectLinkTarget(binary), { path: binary, kind: "file" });
  for (const path of [binary, large, knownBinary]) {
    assert.deepEqual(await inspectLinkTarget(path, true), { path, kind: "preview" });
  }
  assert.equal(await inspectLinkTarget(join(folder, "missing"), true), null);
});

test("Git distinguishes staged additions, modified paths and re-created files already in HEAD", () => {
  assert.deepEqual(parseGitChanges(
    "M\0updated.txt\0A\0staged\tname.txt\0D\0re-created.txt\0D\0gone.txt\0",
    "re-created.txt\0new file.txt\0outside/file.txt\0",
    (path) => path.startsWith("outside/") ? undefined : path,
  ), { modified: ["updated.txt"], added: ["new file.txt", "staged\tname.txt"] });
});

test("Git discovers the nearest worktree and retains its session alias", async () => {
  const session = await realpath(await mkdtemp(join(dir, "git-roots-")));
  const workspace = join(session, "workspace");
  const nested = join(workspace, "nested");
  const alias = join(session, "alias");
  await mkdir(join(workspace, ".git"), { recursive: true });
  await mkdir(join(nested, "src"), { recursive: true });
  await writeFile(join(nested, ".git"), "gitdir: ../unused\n");
  await symlink(workspace, alias, "junction");

  assert.equal(await gitRoot(session), null);
  assert.deepEqual(await gitRoot(workspace), { physical: workspace, path: workspace });
  assert.deepEqual(await gitRoot(join(alias, "nested", "src")), {
    physical: nested,
    path: join(alias, "nested"),
  });
  assert.equal(await gitChanges(nested, workspace), null);
  assert.equal(await gitHead(nested, join(workspace, "outside.txt")), null);
});

test("Git lists new files before the first commit and excludes ignored files", async (t) => {
  const root = await realpath(await mkdtemp(join(dir, "git-new-")));
  const init = spawnSync("git", ["init", "--quiet", root]);
  if (init.error?.code === "ENOENT") return t.skip("Git is not installed");
  assert.equal(init.status, 0, init.stderr?.toString());
  const nested = join(root, "nested");
  const file = join(nested, "new #1.txt");
  await mkdir(nested);
  await writeFile(join(root, ".gitignore"), "ignored.txt\n");
  await writeFile(join(nested, "ignored.txt"), "");
  await writeFile(file, "new\n");

  assert.deepEqual(await gitChanges(root, nested), { modified: [], added: ["new #1.txt"] });
  assert.equal(await gitHead(root, file), null);
});

test("Unicode conversions preserve Cyrillic, surrogate pairs, BOM and CRLF", async () => {
  const file = join(dir, "unicode.txt");
  await writeFile(file, "Привет 😀\r\n");
  for (const [encoding, prefix] of [["UTF-16LE", "fffe1f04"], ["UTF-16BE", "feff041f"], ["UTF-8 BOM", "efbbbfd09f"], ["UTF-8", "d09f"]]) {
    const prev = await readTextFile(file);
    await writeTextFile(file, prev.text, prev.text, encoding, prev.encoding);
    assert.ok((await readFile(file)).toString("hex").startsWith(prefix));
    const result = await readTextFile(file);
    assert.equal(result.encoding, encoding);
    assert.equal(result.text, "Привет 😀\n");
    assert.equal(result.eol, "crlf");
  }
});

test("Windows-1251 is explicit, reversible and refuses lossy saves", async () => {
  const file = join(dir, "legacy.txt");
  const raw = Buffer.from("cff0e8e2e5f20d0a", "hex");
  await writeFile(file, raw);
  await assert.rejects(readTextFile(file), /INVALID_UTF8/);
  const legacy = await readTextFile(file, true);
  assert.equal(legacy.text, "Привет\n");
  assert.equal(legacy.encoding, "Windows-1251");
  await assert.rejects(writeTextFile(file, "😀", legacy.text, legacy.encoding, legacy.encoding), /UNREPRESENTABLE/);
  assert.deepEqual(await readFile(file), raw);
  await writeTextFile(file, legacy.text, legacy.text, "UTF-8", legacy.encoding);
  assert.equal(await readFile(file, "utf8"), "Привет\r\n");
  await writeTextFile(file, legacy.text, legacy.text, legacy.encoding, "UTF-8");
  assert.deepEqual(await readFile(file), raw);
});

test("legacy reload detects a replacement UTF-8 file and rejects stale writes", async () => {
  const path = join(dir, "replacement.txt");
  await writeFile(path, Buffer.from("cff0e8e2e5f2", "hex"));
  const old = await readTextFile(path, true);
  await writeFile(path, "Привет");
  const current = await readTextFile(path, true);
  assert.equal(current.encoding, "UTF-8");
  assert.equal(current.text, old.text);
  await assert.rejects(writeTextFile(path, "new", old.text, old.encoding, old.encoding), /EXTERNAL_CHANGE/);
  assert.equal(await readFile(path, "utf8"), "Привет");
  await writeFile(path, "ascii");
  assert.equal((await readTextFile(path, true)).encoding, "Windows-1251");
  await assert.rejects(writeTextFile(path, "Р°", "ascii", "Windows-1251", "Windows-1251"), /UNREPRESENTABLE/);
  assert.equal(await readFile(path, "utf8"), "ascii");
});

test("external encoding-only changes conflict; encoded size and malformed UTF-16 are checked", async () => {
  const file = join(dir, "limit.txt");
  await writeFile(file, "\uFEFFabc");
  await assert.rejects(writeTextFile(file, "abc", "abc", "UTF-16LE", "UTF-8"), /EXTERNAL_CHANGE/);
  await assert.rejects(writeTextFile(file, "a".repeat(MAX_BYTES / 2), "abc", "UTF-16BE", "UTF-8 BOM"), /TOO_LARGE/);
  assert.equal(await readFile(file, "utf8"), "\uFEFFabc");
  await writeFile(file, Buffer.from([0xff, 0xfe, 0x41]));
  await assert.rejects(readTextFile(file), /INVALID_UTF16/);
});

test("CRLF and BOM survive a round trip", async () => {
  const file = join(dir, "crlf.txt");
  await writeFile(
    file,
    Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from("a\r\nb\r\n")]),
  );

  const read = await readTextFile(file);
  assert.equal(read.text, "a\nb\n");
  assert.equal(read.eol, "crlf");
  assert.equal(read.bom, true);

  assert.equal(await writeTextFile(file, "a\nb\nc\n", read.text), true);
  const raw = await readFile(file);
  assert.deepEqual([...raw.subarray(0, 3)], [0xef, 0xbb, 0xbf]);
  assert.equal(raw.includes(Buffer.from("\r\n")), true);
  assert.equal(raw.includes(Buffer.from("b\nc")), false);
});

test("an LF file stays LF", async () => {
  const file = join(dir, "lf.txt");
  await writeFile(file, "one\ntwo\n");
  const read = await readTextFile(file);
  assert.equal(read.eol, "lf");
  assert.equal(read.bom, false);

  await writeTextFile(file, "one\ntwo\nthree\n", read.text);
  assert.equal((await readFile(file)).includes(Buffer.from("\r")), false);
});

test("a stale baseline is refused and the other writer survives", async () => {
  const file = join(dir, "guard.txt");
  await writeFile(file, "original\n");
  const read = await readTextFile(file);
  await writeFile(file, "agent changed this\n");

  await assert.rejects(
    () => writeTextFile(file, "panel wins\n", read.text),
    /EXTERNAL_CHANGE/,
  );
  assert.equal(await readFile(file, "utf8"), "agent changed this\n");
});

test("a forced write replaces whatever is on disk", async () => {
  const file = join(dir, "guard.txt");
  await writeTextFile(file, "panel wins\n", null);
  assert.equal(await readFile(file, "utf8"), "panel wins\n");
});

test("a missing target is a conflict, not a silent recreate", async () => {
  const file = join(dir, "gone.txt");
  await writeFile(file, "here\n");
  const read = await readTextFile(file);
  await assert.rejects(
    () => writeTextFile(join(dir, "missing.txt"), "x", read.text),
    /EXTERNAL_CHANGE/,
  );
});

test("no temporary files are left behind", async () => {
  const leftovers = (await readdir(dir)).filter((name) =>
    name.includes(".flattree-editor-"),
  );
  assert.deepEqual(leftovers, []);
});

test("oversized files are refused on read and write", async () => {
  const file = join(dir, "big.txt");
  await writeFile(file, Buffer.alloc(MAX_BYTES + 1, 0x61));
  await assert.rejects(() => readTextFile(file), /TOO_LARGE/);
  await assert.rejects(
    () => writeTextFile(join(dir, "lf.txt"), "x".repeat(MAX_BYTES + 1), null),
    /TOO_LARGE/,
  );
});

test("invalid UTF-8 and NUL bytes are refused", async () => {
  const latin = join(dir, "latin1.txt");
  await writeFile(latin, Buffer.from([0x63, 0x61, 0x66, 0xe9]));
  await assert.rejects(() => readTextFile(latin), /INVALID_UTF8/);

  const binary = join(dir, "binary.txt");
  await writeFile(binary, Buffer.from([0x61, 0x00, 0x62]));
  await assert.rejects(() => readTextFile(binary), /BINARY/);
});

test("looksLikeText sniffs the first block", () => {
  assert.equal(looksLikeText(Buffer.from("hello\n")), true);
  assert.equal(looksLikeText(Buffer.from([0x61, 0x00])), false);
  assert.equal(looksLikeText(Buffer.from([0x01, 0x02])), false);
});

test("isTextFile answers false instead of throwing", async () => {
  const text = join(dir, "sniff.txt");
  await writeFile(text, "hello\n");
  assert.equal(await isTextFile(text), true);

  const binary = join(dir, "sniff.bin");
  await writeFile(binary, Buffer.from([0x61, 0x00, 0x62]));
  assert.equal(await isTextFile(binary), false);

  // A rail click on a file that has since been deleted must not throw out of the
  // Ipc handler; that was the crash path when the path itself was wrong.
  assert.equal(await isTextFile(join(dir, "does-not-exist.txt")), false);
  assert.equal(await isTextFile(join(dir, "no-such-folder", "x.txt")), false);
});

test("expected null creates a file", async () => {
  const file = join(dir, "new.txt");
  await writeTextFile(file, "created\n", null);
  assert.equal(await readFile(file, "utf8"), "created\n");
});

test("creating in a missing folder fails instead of pretending", async () => {
  // The panel offers to create a file the user typed; it must report the real
  // reason when the folder does not exist, not leave an empty tab behind.
  await assert.rejects(
    () => writeTextFile(join(dir, "no-such-folder", "x.txt"), "x", null),
    (error) => error.code === "ENOENT",
  );
});

test("samePath decides by the file, not by the spelling", async () => {
  // Two spellings, one file: exactly the case where keying a buffer by the
  // string gives two tabs and the last save silently wins.
  const file = join(dir, "identity.txt");
  const alias = join(dir, "identity-link.txt");
  await writeFile(file, "x\n");
  await link(file, alias);

  assert.equal(await samePath(file, file), true);
  assert.equal(await samePath(file, alias), true, "a hard link is the same file");
  assert.equal(await samePath(file, join(dir, "other.txt")), false);
  // A missing path is not an error: a click may name a file that is gone.
  assert.equal(await samePath(file, join(dir, "missing.txt")), false);
  assert.equal(await samePath(join(dir, "a"), join(dir, "b")), false);
});

test("a case variant folds only on a case-insensitive volume", async () => {
  // macOS APFS and Windows NTFS answer for either spelling; Linux ext4 does
  // not. Assert what this volume does, so the test is honest on all three
  // rather than skipped on two of them.
  const lower = join(dir, "fold-me.txt");
  const upper = join(dir, "FOLD-ME.TXT");
  await writeFile(lower, "x\n");

  const folds = existsSync(upper);
  assert.equal(
    await samePath(lower, upper),
    folds,
    folds
      ? "a case-insensitive volume must report one file"
      : "a case-sensitive volume must keep the spellings apart",
  );

  if (!folds) {
    await writeFile(upper, "y\n");
    assert.equal(await samePath(lower, upper), false);
  }
});
