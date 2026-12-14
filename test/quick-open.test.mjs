import assert from "node:assert/strict";
import test from "node:test";
import fc from "fast-check";
import { FUZZ } from "./fixtures/fuzz.mjs";
import { BASES } from "./fixtures/paths.mjs";
import { canonicalPath } from "../src/paths.ts";
import { listenForDoubleShift, searchFolders, searchQuery } from "../src/quick-open.ts";
import { fileMask } from "../src/glob.ts";

// At the filesystem root every "/name" is also an absolute path inside the
// session, so it stays a file search there; the other bases keep folder mode.
const FOLDER_BASES = BASES.filter(({ base }) => base !== "/");

test("a leading slash or backslash selects folders and survives history recall", () => {
  for (const { label, base } of FOLDER_BASES) {
    for (const prefix of ["/", "\\"]) {
      assert.deepEqual(searchQuery(prefix, base), { typed: prefix, text: "", folders: true }, label);
      const query = searchQuery(`${prefix}src\\**\\adj*`, base);
      assert.equal(query.folders, true, label);
      assert.equal(query.text, "src/**/adj*", label);
      assert.ok(fileMask(query.text).matches("src/main/Adjustments"), label);
      assert.equal(searchQuery(`${prefix}../other`, base), undefined, label);
      assert.equal(searchQuery(`${prefix}${prefix}outside`, base), undefined, label);
    }
    assert.equal(searchQuery("src\\Main.java", base).folders, false, label);
    assert.equal(searchQuery("", base), undefined, label);
  }
});

test("a pasted absolute path inside the session stays a file search", () => {
  for (const { label, base } of BASES) {
    const query = searchQuery(canonicalPath("src/Main.java", base), base);
    assert.deepEqual(query && { folders: query.folders, text: query.text },
      { folders: false, text: "src/Main.java" }, label);
  }
});

test("a folder prefix changes the search kind without changing the relative query", () => {
  fc.assert(fc.property(fc.array(fc.stringMatching(/^[a-zA-Z0-9_*?]{1,10}$/), { minLength: 1, maxLength: 5 }),
    fc.constantFrom("/", "\\"), fc.constantFrom(...FOLDER_BASES), (parts, separator, { base }) => {
      const path = parts.join(separator);
      const folder = searchQuery(separator + path, base);
      assert.equal(folder.text, searchQuery(path, base).text);
      assert.equal(folder.folders, true);
      assert.deepEqual(searchQuery(folder.typed, base), folder);
    }), FUZZ);
});

test("folder lookup scopes the indexed request and rejects files, escapes and other roots", async () => {
  const signal = new AbortController().signal;
  for (const { label, base } of BASES) {
    const location = { directory: base };
    const session = { directory: base, server: { client: { file: {
      find: async (input, options) => {
        assert.deepEqual(input, { location: { directory: base }, query: "src", type: "directory", limit: 200 }, label);
        assert.equal(options.signal, signal, label);
        return { location, data: [
          { path: "src.ts", type: "file" }, { path: "../src", type: "directory" },
          { path: "app/src/", type: "directory" }, { path: "src", type: "directory" },
        ] };
      },
    } } } };
    assert.deepEqual(await searchFolders(session, "src", 200, signal), ["app/src", "src"], label);
    location.directory = canonicalPath("../elsewhere", base === "/" ? "/tmp" : base);
    assert.deepEqual(await searchFolders(session, "src", 200, signal), [], label);
  }
});

function keyboard() {
  const target = new EventTarget();
  let opens = 0;
  const dispose = listenForDoubleShift(target, () => opens++);
  function send(type, timeStamp, options = {}) {
    const event = new Event(type, { cancelable: true });
    Object.defineProperty(event, "timeStamp", { value: timeStamp });
    Object.assign(event, { key: "Shift" }, options);
    assert.ok(target.dispatchEvent(event));
  }
  function tap(time, options) {
    send("keydown", time, options);
    send("keyup", time + 40, options);
  }
  return { send, tap, dispose, opens: () => opens };
}

test("two Shift taps open once on release and stop after cleanup", () => {
  const keys = keyboard();
  keys.tap(0);
  keys.send("keydown", 180);
  assert.equal(keys.opens(), 0);
  keys.send("keyup", 220);
  keys.tap(280);
  assert.equal(keys.opens(), 1);
  keys.dispose();
  keys.tap(390);
  keys.tap(500);
  assert.equal(keys.opens(), 1);
});

test("slow, held, modified or interrupted Shift taps do not open search", () => {
  for (const options of [{ ctrlKey: true }, { metaKey: true }, { altKey: true }, { repeat: true }, { isComposing: true }]) {
    const keys = keyboard();
    keys.tap(0);
    keys.tap(120, options);
    assert.equal(keys.opens(), 0);
  }
  for (const type of ["pointerdown", "blur", "keydown"]) {
    const keys = keyboard();
    keys.tap(0);
    keys.send(type, 70, { key: "ArrowLeft" });
    keys.tap(130);
    assert.equal(keys.opens(), 0);
  }
  const keys = keyboard();
  keys.tap(0);
  keys.tap(700);
  keys.send("keydown", 800);
  keys.send("keyup", 1500);
  keys.tap(1550);
  assert.equal(keys.opens(), 0);
});
