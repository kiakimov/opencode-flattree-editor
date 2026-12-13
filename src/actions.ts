// Adapted from opencode-flat-review (MIT, Copyright (c) 2026 Konstantin Yakimov).
export type Target = "file" | "folder";
export type Action = {
  label: string;
  command: string[];
  local: boolean;
  confirm: boolean;
};
type Entry = Action | { label: "-" };
export type Inputs = Record<"prompt" | "message" | "description", string>;
const variable = /\{([A-Za-z]\w*)\}/g;
const names = new Set(["path", "folder", "repository", "prompt", "message", "description"]);

export const defaultActionsJSON = JSON.stringify([
  { label: "Open file in VS Code", command: ["code", "{repository}", "{path}"], local: true },
  { label: "Open file in JetBrains IDEA", command: ["idea", "{repository}", "{path}"], local: true },
  { label: "-" },
  { label: "Open repository in smerge", command: ["smerge", "{repository}"], local: true },
  { label: "Open repository in VS Code", command: ["code", "{repository}"], local: true },
  { label: "Open repository in JetBrains IDEA", command: ["idea", "{repository}"], local: true },
], null, 2);

export function parseActionsJSON(text: string): { actions: Entry[]; error?: string } {
  try {
    const parsed: unknown = JSON.parse(text);
    if (!Array.isArray(parsed)) throw new Error("Expected an array of actions.");
    const actions = parsed.map((entry: unknown, i): Entry => {
      const fail = (why: string): never => { throw new Error(`Action ${i + 1}: ${why}`); };
      if (!entry || typeof entry !== "object" || Array.isArray(entry)) return fail("expected an object");
      const item = entry as Record<string, unknown>;
      if (typeof item.label !== "string" || !item.label.trim()) return fail("missing label");
      const label = item.label.trim();
      if (label === "-") return Object.keys(item).length === 1 ? { label } : fail("a separator takes only label");
      if (Object.keys(item).some((key) => !["label", "command", "confirm", "local"].includes(key))) return fail("unknown property");
      const args = item.command;
      if (!Array.isArray(args) || !args.every((arg): arg is string => typeof arg === "string" && !arg.includes("\0")) || !args[0]?.trim()) {
        return fail("command must be an array of strings starting with an executable");
      }
      for (const arg of args) {
        for (const match of arg.matchAll(variable)) {
          if (!names.has(match[1]!)) return fail(`unknown variable ${match[0]}`);
        }
      }
      if (item.local !== undefined && typeof item.local !== "boolean") return fail("local must be boolean");
      if (item.confirm !== undefined && typeof item.confirm !== "boolean") return fail("confirm must be boolean");
      return { label, command: args, local: !!item.local, confirm: !!item.confirm };
    });
    return { actions };
  } catch (error) {
    return { actions: [], error: String(error) };
  }
}

export function isFileAction(action: Action) {
  return action.command.some((arg) => arg.includes("{path}"));
}

function group(actions: readonly Entry[], file: boolean) {
  const result: Entry[] = [];
  let separator = false;
  for (const item of actions) {
    if (!("command" in item)) separator = result.length > 0;
    else if (isFileAction(item) === file) {
      if (separator) result.push({ label: "-" });
      result.push(item);
      separator = false;
    }
  }
  return result;
}

export function actionsFor(actions: readonly Entry[], target: Target): Entry[] {
  const folders = group(actions, false);
  if (target === "folder") return folders;
  const files = group(actions, true);
  if (!files.length || !folders.length) return [...files, ...folders];
  return [...files, { label: "-" }, ...folders];
}

export function actionArgs(action: Action, values: Inputs & Record<"repository" | "folder" | "path", string>) {
  const args = action.command.map((arg) => arg.replace(variable, (_, key: keyof typeof values) => {
    if (key !== "description" && !values[key].trim()) throw new Error(`Missing ${key}.`);
    return values[key];
  }));
  if (args.some((arg) => arg.includes("\0")) || !args[0]?.trim()) throw new Error("Invalid action arguments.");
  return args;
}

export function shellCommand(repository: string, args: string[]) {
  if (!repository.startsWith("/")) throw new Error("Session actions require a POSIX shell.");
  const quote = (value: string) => `'${value.replace(/'/g, "'\\''")}'`;
  return `cd -- ${quote(repository)} && ${args.map(quote).join(" ")}`;
}
