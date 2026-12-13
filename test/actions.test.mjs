import assert from "node:assert/strict";
import test from "node:test";
import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { actionArgs, actionsFor, defaultActionsJSON, parseActionsJSON, shellCommand } from "../src/actions.ts";
import { actionPaths } from "../src/fs-core.ts";
import { runSessionAction } from "../src/session-action.ts";

const file = { label: "File", command: ["code", "{path}"], local: true };
const folder = { label: "Folder", command: ["open", "{folder}"] };
const prompted = { label: "Prompted", command: ["app", "{path}", "{prompt}", "{prompt}"], confirm: true };
const sep = { label: "-" };
const parse = (...items) => parseActionsJSON(JSON.stringify(items));

test("file menus include parent actions after one separator and preserve authored breaks", () => {
  const { actions } = parse(sep, file, sep, folder, sep, prompted, sep);
  assert.deepEqual(actionsFor(actions, "file").map(x => x.label), ["File", "-", "Prompted", "-", "Folder"]);
  assert.deepEqual(actionsFor(actions, "folder").map(x => x.label), ["Folder"]);
  assert.deepEqual(actionsFor(parse(file).actions, "folder"), []);
  assert.deepEqual(actionsFor(parse(folder).actions, "file").map(x => x.label), ["Folder"]);
  assert.equal(actions[1].local, true);
  assert.equal(actions[3].local, false);
  assert.equal(actions[5].confirm, true);
});

test("both menus open repositories; only file menus include file navigation", () => {
  const { actions } = parseActionsJSON(defaultActionsJSON);
  const values = { path: "/work/sub/src/Test.java", folder: "/work/sub/src", repository: "/work/sub" };
  const commands = target => actionsFor(actions, target).map(item => "command" in item ? actionArgs(item, values) : "-");
  const repositories = [["smerge", "/work/sub"], ["code", "/work/sub"], ["idea", "/work/sub"]];
  assert.deepEqual(commands("folder"), repositories);
  assert.deepEqual(commands("file"), [
    ["code", "/work/sub", values.path], ["idea", "/work/sub", values.path], "-", ...repositories,
  ]);
  assert.ok(actions.every(item => !("command" in item) || item.local));
});

test("custom separators between shared commands survive filtering without duplicates", () => {
  const repo = { label: "Repo", command: ["app", "{repository}", "{folder}"] };
  const { actions } = parse(sep, repo, sep, sep, folder, sep);
  for (const target of ["file", "folder"]) {
    assert.deepEqual(actionsFor(actions, target).map(item => item.label), ["Repo", "-", "Folder"]);
  }
});

test("invalid drafts never enable a partial menu", () => {
  for (const bad of [{ command: [] }, { command: ["a", "{typo}"] }, { scope: "all" }, { local: "false" }, { confirm: 1 }, { command: ["a\0"] }]) {
    const parsed = parse(file, { ...folder, ...bad });
    assert.ok(parsed.error);
    assert.deepEqual(parsed.actions, []);
  }
});

test("paths and user input stay literal arguments in both modes", () => {
  const path = "/work/O'Brien/{prompt}.txt";
  const prompt = "one $two;\nthree";
  const args = actionArgs(prompted, { path, prompt });
  assert.deepEqual(args, ["app", path, prompt, prompt]);
  assert.equal(shellCommand("/work dir", args), `cd -- '/work dir' && 'app' '/work/O'\\''Brien/{prompt}.txt' '${prompt}' '${prompt}'`);
  assert.throws(() => actionArgs(prompted, { path, prompt: " " }), /prompt/);
});

test("resolve nested worktree, compact folder, fallback and session boundaries", async (t) => {
  const top = await mkdtemp(join(tmpdir(), "flattree-actions-"));
  t.after(() => rm(top, { recursive: true, force: true }));
  const root = join(top, "workspace");
  const repo = join(root, "outer", "nested repo");
  const folder = join(repo, "org.example", "app");
  const path = join(folder, "Example.java");
  await mkdir(folder, { recursive: true });
  await mkdir(join(root, "outer", ".git"));
  await writeFile(join(repo, ".git"), "gitdir: elsewhere");
  await writeFile(path, "");
  assert.deepEqual(await actionPaths(root, root, true), { repository: root, folder: root, path: root });
  await assert.rejects(actionPaths(root, root, false));
  assert.deepEqual(await actionPaths(root, path, false), { repository: repo, folder, path });
  assert.deepEqual(await actionPaths(root, folder, true), { repository: repo, folder, path: folder });
  assert.equal((await actionPaths(folder, path, false)).repository, folder);
  await assert.rejects(actionPaths(root, path, true));
  await assert.rejects(actionPaths(root, top, true));
  await symlink(top, join(root, "out"), "junction");
  await assert.rejects(actionPaths(root, join(root, "out"), true));
});

for (const mode of ["success", "failure", "cancel"]) {
  test(`session action: ${mode} correlates shell events and cleans up appropriately`, async () => {
    const calls = [];
    const sessionID = "helper";
    let resolve;
    const submitted = new Promise(done => { resolve = done; });
    const client = {
      session: {
        create: async () => ({ id: sessionID }),
        shell: async (input) => { calls.push(input.sessionID); resolve(input.command); },
        remove: async () => { calls.push("removed"); },
      },
      event: { async *subscribe() {
        yield { type: "server.connected" };
        const command = await submitted;
        yield { type: "session.shell.started", data: { sessionID, shell: { id: "ours", command } } };
        for (const id of ["other", "ours"]) yield { type: "session.shell.ended", data: {
          sessionID, shell: { id, status: "exited", exit: id === "ours" && mode === "success" ? 0 : 1 }, output: { output: "error" },
        } };
      } },
    };
    const run = runSessionAction({ server: { client }, directory: "/work" }, "Demo", "demo", new AbortController().signal, () => {
      if (mode === "cancel") throw new Error("session changed");
    });
    if (mode === "success") await run;
    else await assert.rejects(run, mode === "cancel" ? /session changed/ : /Inspect command session helper/);
    assert.deepEqual(calls, mode === "cancel" ? ["removed"] : mode === "failure" ? ["helper"] : ["helper", "removed"]);
  });
}
