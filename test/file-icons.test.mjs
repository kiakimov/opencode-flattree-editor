import assert from "node:assert/strict";
import test from "node:test";
import { fileIcon } from "../src/file-icons.ts";

test("icons prioritize filenames, compound extensions, light overrides and fallback", () => {
  const catalog = {
    file: "default", fileNames: { "index.d.ts": "exact" },
    fileExtensions: { "d.ts": "type", ts: "ts" }, light: { fileExtensions: { ts: "light" } },
    icons: { default: "generic", exact: "special", type: "definition", ts: "script", light: "day" },
  };
  for (const [path, light, expected] of [
    ["src/INDEX.d.ts", true, "special"], ["file.d.ts", true, "definition"],
    ["file.ts", false, "script"], ["file.ts", true, "day"], ["unknown", false, "generic"],
  ]) assert.equal(fileIcon(path, catalog, light), `data:image/svg+xml,${expected}`);
});
