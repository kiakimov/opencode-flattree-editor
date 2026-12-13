import assert from "node:assert/strict";
import test from "node:test";
import {
  editorIds,
  hasFiles,
  keyFor,
  LAUNCHER,
  launcherTab,
  pathFromId,
  pickShown,
  PLUGIN,
  tabId,
  tabKey,
} from "../src/tabs.ts";

test("Open file can be closed after the last file and stays closed until reopened", () => {
  assert.equal(launcherTab([LAUNCHER, "file:a"]), undefined);
  const launcher = launcherTab([LAUNCHER]);
  assert.equal(launcher.closable, "compact");
  assert.ok(!launcher.pinned);
  assert.ok(!launcher.transient, "narrow screens do not store transient tabs");
  assert.equal(launcherTab([]), undefined);
  assert.equal(launcherTab(["browse"]), undefined);
  assert.equal(launcherTab([LAUNCHER]).id, LAUNCHER);
});

test("Recent gives way to stable file editors until the last file closes", () => {
  const files = ["file:a", "file:b"];
  assert.deepEqual(editorIds([], LAUNCHER), [LAUNCHER]);
  assert.deepEqual(editorIds([LAUNCHER], files[0]), [files[0]]);
  const open = [LAUNCHER, ...files, "browse"];
  assert.equal(hasFiles(open), true);
  for (const active of [...files, "browse"]) assert.deepEqual(editorIds(open, active), files);
  assert.equal(hasFiles(["browse"]), false);
  assert.deepEqual(editorIds(["browse"], LAUNCHER), [LAUNCHER]);
});

test("tab ids round-trip through the host", () => {
  assert.equal(tabId("C:/a.ts"), "file:C:/a.ts");
  assert.equal(tabKey("C:/a.ts"), "flattree-editor:file:C:/a.ts");
  assert.equal(keyFor("open"), "flattree-editor:open");
  assert.equal(PLUGIN, "flattree-editor");
  assert.equal(LAUNCHER, "open");
});

test("pathFromId returns the absolute path for a file tab", () => {
  assert.equal(pathFromId("file:C:/a.ts", "C:/w"), "C:/a.ts");
  assert.equal(pathFromId("file:C:\\a.ts", "C:/w"), "C:/a.ts");
});

test("pathFromId resolves a relative id against the workspace", () => {
  assert.equal(pathFromId("file:src/a.ts", "C:/w"), "C:/w/src/a.ts");
});

test("pathFromId ignores the launcher and unknown ids", () => {
  assert.equal(pathFromId("open", "C:/w"), "");
  assert.equal(pathFromId("something-else", "C:/w"), "");
});

test("pickShown keeps the tab the pane already stands on", () => {
  const stored = ["open", "file:a.ts", "file:b.ts"];
  const state = (id) => (id === "file:a.ts" ? "active" : "open");
  assert.equal(pickShown(stored, state), "file:a.ts");
});

test("pickShown skips open tabs ahead of the visible one", () => {
  const stored = ["file:a.ts", "file:b.ts"];
  const state = (id) => (id === "file:b.ts" ? "visible" : "open");
  assert.equal(pickShown(stored, state), "file:b.ts");
});

test("pickShown falls back to the last tab when none is selected", () => {
  assert.equal(pickShown(["file:a.ts", "file:b.ts"], () => "open"), "file:b.ts");
});

test("pickShown returns nothing for an empty strip", () => {
  assert.equal(pickShown([], () => "open"), undefined);
});
