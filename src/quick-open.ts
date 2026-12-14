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
