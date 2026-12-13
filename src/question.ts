// Code questions: turn a textarea selection into the line range the host's
// comments and composer take. Pure, so the offset rules are testable.
//
// The host's file comments are line based: lines are 1-based and inclusive, and
// the server forwards only the line numbers to the model. Character offsets are
// therefore not sent, matching the app's own file and review comments.

/** A 1-based, inclusive line range: the host's `LineRange` without a diff side. */
export type LineSpan = { start: number; end: number };

function lineAt(text: string, offset: number) {
  let line = 1;
  for (let index = 0; index < offset; index += 1) {
    if (text.charCodeAt(index) === 10) line += 1;
  }
  return line;
}

/**
 * The lines a textarea selection covers. `from` and `to` are UTF-16 offsets in
 * either order. A caret selects its own line. A selection that ends right after
 * a line break does not include the empty start of the next line, which is what
 * a triple click or a drag to the next line's start produces.
 */
export function lineSpanOf(text: string, from: number, to: number): LineSpan {
  const clamp = (value: number) =>
    Math.max(0, Math.min(text.length, Number.isFinite(value) ? Math.floor(value) : 0));
  const start = Math.min(clamp(from), clamp(to));
  let end = Math.max(clamp(from), clamp(to));
  if (end > start && text.charCodeAt(end - 1) === 10) end -= 1;
  return { start: lineAt(text, start), end: lineAt(text, end) };
}

/** The composer's file selection for a line span, as the app builds it. */
export function composerSelection(span: LineSpan) {
  return {
    startLine: span.start,
    endLine: span.end,
    startChar: 0,
    endChar: 0,
  };
}

/** The selected lines, at most `max` of them, for a preview. */
export function linesOf(text: string, span: LineSpan, max: number) {
  return text
    .split("\n")
    .slice(span.start - 1, Math.min(span.end, span.start - 1 + max));
}

/** "line 8" or "lines 8–9", for labels and status lines. */
export function spanLabel(span: LineSpan) {
  return span.start === span.end
    ? `line ${span.start}`
    : `lines ${span.start}–${span.end}`;
}
