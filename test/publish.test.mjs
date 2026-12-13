import assert from "node:assert/strict";
import { execSync } from "node:child_process";
import test from "node:test";

test("the packed tarball contains only what the plugin needs", () => {
  const raw = execSync("npm pack --dry-run --json --ignore-scripts", {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "ignore"],
  });
  const [pack] = JSON.parse(raw);
  assert.deepEqual(pack.files.map((file) => file.path).sort(), [
    "LICENSE",
    "README.md",
    "gui-experimental.cjs",
    "index.js",
    "package.json",
  ]);

  assert.ok(
    pack.size < 300_000,
    `tarball is ${pack.size} bytes; the bundle may have inlined a dependency`,
  );
});
