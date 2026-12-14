import { insideRoot, isInsideRelative, sameDirectory } from "./paths.ts";
import type { MountedSession } from "@opencode/plugin/gui";

/**
 * A leading separator switches to directory search, unless the text is an
 * absolute path inside the session: a pasted file path must still find files.
 */
export function searchQuery(input: string, root: string) {
  const typed = input.trim();
  const relative = insideRoot(root, typed);
  const folders = !relative && /^[\\/]/.test(typed);
  const text = (relative ?? (folders ? typed.slice(1) : typed)).replace(/\\/g, "/");
  if (!isInsideRelative(text) && !(folders && !text)) return undefined;
  return { folders, text, typed };
}

/** Ask the session index for directories before the result limit is applied. */
export async function searchFolders(session: MountedSession, query: string, limit: number, signal: AbortSignal) {
  const directory = session.directory;
  const result = await session.server.client.file.find({
    location: { directory }, query, type: "directory", limit,
  }, { signal });
  if (!sameDirectory(directory, result.location.directory)) return [];
  return result.data.filter((entry) => entry.type === "directory" && isInsideRelative(entry.path))
    .map((entry) => entry.path.replace(/[\\/]+$/, ""));
}

/** Only two complete, unmodified taps count. Never consume normal Shift shortcuts. */
export function listenForDoubleShift(target: Window, open: () => void) {
  let pressed: number | undefined;
  let previous: number | undefined;
  function reset() {
    pressed = previous = undefined;
  }
  function key(event: KeyboardEvent) {
    if (event.key !== "Shift" || event.ctrlKey || event.altKey || event.metaKey ||
        event.isComposing || event.repeat || event.defaultPrevented) {
      reset();
      return;
    }
    if (event.type === "keydown") {
      if (pressed !== undefined) reset();
      else pressed = event.timeStamp;
      return;
    }
    if (pressed === undefined || event.timeStamp - pressed > 350) {
      reset();
      return;
    }
    const double = previous !== undefined && event.timeStamp - previous <= 350;
    reset();
    if (double) open();
    else previous = event.timeStamp;
  }
  target.addEventListener("keydown", key, true);
  target.addEventListener("keyup", key, true);
  target.addEventListener("pointerdown", reset, true);
  target.addEventListener("blur", reset);
  return () => {
    target.removeEventListener("keydown", key, true);
    target.removeEventListener("keyup", key, true);
    target.removeEventListener("pointerdown", reset, true);
    target.removeEventListener("blur", reset);
  };
}

/** Read the selection before opening the dialog moves focus away from the editor. */
export function selectedText(doc: Document) {
  const field = doc.activeElement;
  if (field instanceof HTMLTextAreaElement || field instanceof HTMLInputElement) {
    if (field.type === "password" || field.selectionStart === null || field.selectionEnd === null) return "";
    return field.value.slice(field.selectionStart, field.selectionEnd);
  }
  return doc.getSelection()?.toString() ?? "";
}
