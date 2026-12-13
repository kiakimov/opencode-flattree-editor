import assert from "node:assert/strict";
import test from "node:test";
import { formatReport } from "../src/report.ts";

const sample = formatReport({
  version: "gui v35",
  contract: "flattree-editor.fs.v1",
  platform: "Win32",
  userAgent: "OpenCode/2.2.7",
  facts: {
    file: "",
    base: "C:/repo",
    status: "Load failed: FILE_EDITOR:TOO_LARGE",
  },
});

test("formatReport puts each fact on its own line", () => {
  assert.equal(
    sample,
    [
      "opencode-flattree-editor gui v35",
      "contract flattree-editor.fs.v1",
      "platform Win32",
      "file (empty)",
      "base C:/repo",
      "status Load failed: FILE_EDITOR:TOO_LARGE",
      "user agent OpenCode/2.2.7",
    ].join("\n"),
  );
});

test("an empty platform still says so", () => {
  const report = formatReport({
    version: "gui v1",
    contract: "c",
    platform: "",
    userAgent: "ua",
    facts: {},
  });
  assert.match(report, /^platform unknown$/m);
});
