import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, realpathSync, statSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { pathToFileURL } from "node:url";
import { Host } from "@opencode/plugin/host";

// npm test builds first. Direct test runs may lack the bundle.
const bundle = "gui-experimental.cjs";
const manifest = JSON.parse(readFileSync("package.json", "utf8"));

test("the OpenCode loader preserves the plugin ID for local and named packages", async () => {
  assert.equal(manifest.name, "opencode-flattree-editor");
  assert.ok(manifest.files.includes(bundle));
  assert.ok(manifest.files.includes("index.js"));
  const directory = realpathSync(".");
  for (const target of [{ directory }, { directory, name: manifest.name }]) {
    const resolved = Host.resolve(target);
    assert.equal(resolved.server, pathToFileURL(join(directory, "index.js")).href);
    assert.equal(resolved.gui, pathToFileURL(join(directory, bundle)).href);
    assert.equal((await Host.load(resolved.server)).default.id, "flattree-editor");
  }
});

test("there is no stale dist/ layout", () => {
  assert.equal(
    existsSync("dist"),
    false,
    "remove dist/: the bundle lives at the package root",
  );
});

test("the bundle exists and is the current build", (t) => {
  if (!existsSync(bundle)) {
    t.skip("run `npm run build` first");
    return;
  }

  assert.ok(statSync(bundle).size > 10_000, "bundle looks truncated");
  const code = readFileSync(bundle, "utf8");
  assert.match(code, /File Editor/);
  assert.match(code, /Reveal in file manager/);
  assert.match(code, /Browse files/);
});

test("the built bundle matches the source version marker", (t) => {
  if (!existsSync(bundle)) {
    t.skip("run `npm run build` first");
    return;
  }
  const source = readFileSync("src/gui.tsx", "utf8");
  const expected = source.match(/gui v(\d+)/)?.[1];
  assert.ok(expected, "no version marker in src/gui.tsx");
  const code = readFileSync(bundle, "utf8");
  // The marker is one const that both the console log and Copy diagnostics read,
  // so the bundle holds the literal once instead of writing it into the log
  // string. Match the literal, not the old `[flattree-editor] gui vN` line.
  const built = code.match(/gui v(\d+)/)?.[1];
  assert.ok(
    code.includes("[flattree-editor] "),
    "the bundle never logs under the plugin name",
  );
  assert.equal(
    built,
    expected,
    `bundle says v${built}, source says v${expected}: run \`npm run build\` before loading it.`,
  );
});

test("the bundle parses as CommonJS", (t) => {
  if (!existsSync(bundle)) {
    t.skip("run `npm run build` first");
    return;
  }
  execFileSync(process.execPath, ["--check", bundle], { stdio: "pipe" });
});
