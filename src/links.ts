// Link routing for the window half of the plugin. Plain string checks only:
// the browser bundle has no node:path.

import type { LineSpan } from "./question.ts";

/** Match the host's line anchors and path citations without treating URI schemes as paths. */
export function fileLinkLocation(href: string): { path: string; lines?: LineSpan } {
  const path = href.trim();
  const hash = /#L([1-9][0-9]*)(?:-L([1-9][0-9]*))?$/.exec(path);
  const colon = hash ? null : /:([1-9][0-9]*)(?:-([1-9][0-9]*))?$/.exec(path);
  const suffix = hash ?? colon;
  if (!suffix?.index) return { path };
  const file = path.slice(0, suffix.index);
  // Like the host, require a path separator or extension to disambiguate `tel:42`.
  if (colon && !/[.\\/]/.test(file)) return { path };
  const start = Number(suffix[1]);
  const end = suffix[2] ? Number(suffix[2]) : start;
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || end < start) return { path };
  return { path: file, lines: { start, end } };
}

// The host may pass bare path candidates such as README or .env from chat.
// Confirm them against disk before styling them as links.
export function looksLikeFileName(href: string) {
  return /^[\p{L}\p{N}._@+-]*[\p{L}\p{N}_@+-]$/u.test(href);
}

export function isFileLink(link: { href: string; exact?: boolean }) {
  const { path: href } = fileLinkLocation(link.href);
  if (!href || href.startsWith("#")) return false;
  // `C:\...` and `C:/...` are drive paths, not URI schemes.
  const drive = /^[a-z]:[\\/](?!\/)/i.test(href);
  if (!drive && /^[a-z][a-z0-9+.-]*:/i.test(href)) return false;
  return (
    link.exact === true ||
    drive ||
    /[\\/]/.test(href) ||
    looksLikeFileName(href)
  );
}

export function linkBase(link: { base?: string }, fallback: string) {
  const base = link.base;
  if (!base) return fallback;
  if (/^([A-Za-z]:[\\/]|[\\/])/.test(base) || base.startsWith("~/"))
    return base;
  return fallback ? `${fallback}/${base}` : base;
}

// Extensions the app's own preview handles better than a textarea. The list is
// space separated so it stays readable without one string per line.
const BINARY = `png jpg jpeg jpe gif webp bmp ico cur tif tiff avif heic heif svg psd mp4 m4v mov avi mkv webm flv wmv mpg mpeg mpe 3gp 3g2 ogv mts m2ts vob mp3 wav wave flac aac m4a ogg oga opus wma aiff aif mid midi amr woff woff2 ttf otf eot zip gz gzip tar tgz rar 7z bz2 xz zst lz lzma jar war apk aab deb rpm dmg iso img cab pdf doc docx xls xlsx xlsm ppt pptx pps ppsx odt ods odp epub mobi azw3 exe dll so dylib bin obj o a lib class pyc pyo pyd wasm node msi app pkg sqlite sqlite3 db db3 mdb accdb p12 pfx der`;

export const BINARY_EXTENSIONS = new Set(BINARY.trim().split(/\s+/));

export function extension(path: string) {
  const name = path.slice(
    Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\")) + 1,
  );
  const dot = name.lastIndexOf(".");
  return dot <= 0 ? "" : name.slice(dot + 1).toLowerCase();
}

export function isTextPath(path: string) {
  return !BINARY_EXTENSIONS.has(extension(path));
}

export function isMarkdown(path: string) {
  return /\.(md|markdown|mdown|mdx)$/i.test(path);
}

export function basenameOf(path: string) {
  return (
    path.slice(Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\")) + 1) ||
    path
  );
}

/** Everything before the file name, for the recent list's muted column. */
export function folderOf(path: string) {
  const normalized = path.replace(/\\/g, "/");
  const index = normalized.lastIndexOf("/");
  return index === -1 ? "" : normalized.slice(0, index);
}
