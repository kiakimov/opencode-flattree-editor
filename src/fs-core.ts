import { execFile } from "node:child_process"
import { randomBytes } from "node:crypto"
import {
  chmod,
  lstat,
  mkdir,
  open,
  readFile,
  realpath,
  rename,
  rm,
  stat,
  unlink,
  writeFile,
} from "node:fs/promises"
import { homedir } from "node:os"
import {
  basename,
  dirname,
  isAbsolute,
  join,
  relative,
  resolve,
  sep,
} from "node:path"
import { promisify } from "node:util"
import { codeMessage, type FsCode } from "./codes.ts"
import type { Encoding } from "./encoding.ts"
import { isTextPath } from "./links.ts"

// Anything above this is not something a textarea should try to hold.
export const MAX_BYTES = 2 * 1024 * 1024

const exec = promisify(execFile)

/** Keep both spellings so filesystem events and editor paths route to the same worktree. */
export type GitRoot = { path: string; physical: string }

/** Search ancestors only, including when a session starts below a worktree root. */
export async function gitRoot(directory: string) {
  if (!isAbsolute(directory) || directory.includes("\0")) return null
  let current = await realpath(directory).catch(() => undefined)
  if (!current) return null
  let path = resolve(directory)
  while (true) {
    const marker = await lstat(join(current, ".git")).catch(() => undefined)
    if (marker?.isDirectory() || marker?.isFile()) {
      const physical = current
      return { physical, path: (await realpath(path).catch(() => undefined)) === physical ? path : physical }
    }
    const parent = dirname(current)
    if (parent === current) return null
    current = parent
    path = dirname(path)
  }
}

function git(directory: string, args: string[], timeout = 5000) {
  return exec("git", ["--no-optional-locks", "--literal-pathspecs", "-c", "core.fsmonitor=false", ...args], {
    cwd: directory,
    encoding: "buffer",
    maxBuffer: MAX_BYTES,
    timeout,
    windowsHide: true,
  })
}

function gitRelative(root: string, path: string) {
  const sub = relative(root, path)
  return !isAbsolute(sub) && sub !== ".." && !sub.startsWith(`..${sep}`) ? sub : undefined
}

export type GitChanges = { modified: readonly string[]; added: readonly string[] }

/** A file removed from the index can be untracked while still present in HEAD. */
export function parseGitChanges(tracked: string, untracked: string, relativePath: (path: string) => string | undefined): GitChanges {
  const added = new Set<string>()
  for (const file of untracked.split("\0")) {
    if (!file) continue
    const path = relativePath(file)
    if (path) added.add(path)
  }
  const modified: string[] = []
  const fields = tracked.split("\0")
  for (let index = 0; index + 1 < fields.length; index += 2) {
    const path = relativePath(fields[index + 1]!)
    if (!path) continue
    if (fields[index] === "A") added.add(path)
    else if (fields[index] === "M") modified.push(path)
    else if (fields[index] === "D") added.delete(path)
  }
  return { modified, added: [...added] }
}

/** Git paths are relative to the session; null preserves the last list on failure. */
export async function gitChanges(root: string, scope: string): Promise<GitChanges | null> {
  if (!isAbsolute(root) || !isAbsolute(scope)) return null
  try {
    const directory = await realpath(scope)
    const sub = gitRelative(root, directory)
    const pathspec = ["--", ...(sub ? [sub] : [])]
    const options = ["--name-status", "-z", "--diff-filter=AMD", "--no-renames",
      "--no-ext-diff", "--no-textconv", "--ignore-submodules=all"]
    const diff = git(root, ["diff", ...options, "HEAD", ...pathspec]).catch(async (error: unknown) => {
      if ((error as { code?: number }).code !== 128) throw error
      const unborn = await git(root, ["rev-parse", "--verify", "--quiet", "HEAD"]).then(
        () => false,
        (failure: unknown) => (failure as { code?: number }).code === 1,
      )
      if (!unborn) throw error
      return git(root, ["diff", "--cached", ...options, ...pathspec])
    })
    // shortcut: skip oversized/slow untracked listings; use lazy per-folder
    // discovery if green marks are needed in very large unignored trees.
    const untracked = git(root, ["ls-files", "--others", "--exclude-standard", "-z", ...pathspec], 1500)
      .then(({ stdout }) => stdout.toString("utf8"), () => "")
    const [tracked, loose] = await Promise.all([diff, untracked])
    const relativePath = (path: string) => gitRelative(directory, join(root, path))?.split(sep).join("/")
    return parseGitChanges(tracked.stdout.toString("utf8"), loose, relativePath)
  } catch {
    return null
  }
}

/** Use the editor's decoding and size limits for the comparison baseline. */
export async function gitHead(root: string, path: string) {
  if (!isAbsolute(root) || !isAbsolute(path)) return null
  try {
    // Keep the filename itself: a tracked symlink is not the tracked target.
    const dir = await realpath(dirname(path))
    if (!(await lstat(path)).isFile()) return null
    const sub = gitRelative(root, join(dir, basename(path)))
    if (!sub) return null
    const { stdout } = await git(root, ["cat-file", "blob", `HEAD:${sub.split(sep).join("/")}`])
    return decodeText(stdout, true).text
  } catch {
    return null
  }
}

// A compact row can have several ancestors. Reject links at every level, including
// links back into this workspace: deleting through an alias is misleading.
async function treeTarget(root: string, path: string, folder: boolean, allowRoot: boolean) {
  if (!isAbsolute(root) || !isAbsolute(path) || path.split(/[\\/]/).includes("..")) throw new FsError("UNSAFE_TARGET")
  const rest = relative(resolve(root), resolve(path))
  if ((!rest && !allowRoot) || isAbsolute(rest) || /^\.\.(?:[\\/]|$)/.test(rest)) throw new FsError("UNSAFE_TARGET")
  let target = await realpath(root)
  const base = target
  let info = await lstat(target)
  for (const part of rest.split(sep)) {
    if (!part) continue
    target = join(target, part)
    info = await lstat(target)
    if (info.isSymbolicLink()) throw new FsError("UNSAFE_TARGET")
  }
  if (folder ? !info.isDirectory() : !info.isFile()) throw new FsError("TARGET_CHANGED")
  if (rest && !(await isContained(target, base))) throw new FsError("UNSAFE_TARGET")
  return { target, identity: JSON.stringify([target, info.dev, info.ino, info.ctimeMs, info.size]) }
}

export async function createEntry(root: string, path: string, name: string, folder: boolean) {
  if (!name.trim() || name !== name.trim() || name === "." || name === ".." || /[\\/\0]/.test(name) ||
    (process.platform === "win32" && /\.$|:|^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(name))) throw new FsError("INVALID_NAME")
  const { target } = await treeTarget(root, path, true, true)
  const child = join(target, name)
  if (folder) await mkdir(child)
  else await writeFile(child, "", { flag: "wx", mode: 0o600 })
  return join(path, name)
}

export async function deletionIdentity(root: string, path: string, folder: boolean) {
  return (await treeTarget(root, path, folder, false)).identity
}

export async function deleteEntry(root: string, path: string, folder: boolean, expected: string) {
  const { target, identity } = await treeTarget(root, path, folder, false)
  if (identity !== expected) throw new FsError("TARGET_CHANGED")
  if (folder) await rm(target, { recursive: true })
  else await unlink(target)
}

/** Only inspect ancestors of the selected target, never repositories above the session. */
export async function actionPaths(root: string, path: string, folder: boolean) {
  if (!isAbsolute(root) || !isAbsolute(path) || path.split(/[\\/]/).includes("..")) throw new FsError("NOT_FILE")
  const base = resolve(root)
  const target = resolve(path)
  const rest = relative(base, target)
  if (isAbsolute(rest) || /^\.\.(?:[\\/]|$)/.test(rest) || (rest === "" ? !folder : !(await isContained(target, base)))) throw new FsError("NOT_FILE")
  const info = await stat(target)
  if (folder ? !info.isDirectory() : !info.isFile()) throw new FsError("NOT_FILE")
  const directory = folder ? target : dirname(target)
  let repository = directory
  while (repository !== base && dirname(repository) !== repository) {
    if (!(await isContained(repository, base))) throw new FsError("NOT_FILE")
    try {
      const marker = await lstat(join(repository, ".git"))
      if (marker.isFile() || marker.isDirectory()) break
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error
    }
    repository = dirname(repository)
  }
  return { repository, folder: directory, path: target }
}

/**
 * A failure this plugin named. The code is also in the message, because that is
 * the only part the Ipc bridge carries to the window; see `codes.ts`.
 */
export class FsError extends Error {
  readonly code: FsCode

  constructor(code: FsCode) {
    super(codeMessage(code))
    this.name = "FsError"
    this.code = code
  }
}

export function resolvePath(path: string, base: string) {
  let p = path.trim()
  if (p === "~") p = homedir()
  else if (p.startsWith("~/") || p.startsWith("~\\"))
    p = resolve(homedir(), p.slice(2))

  return isAbsolute(p) ? p : resolve(base || homedir(), p)
}

export type ReadResult = {
  encoding: Encoding
  text: string
  eol: string
  bom: boolean
  mtimeMs: number
  size: number
}

export type WriteResult = { message: string; mtimeMs: number; size: number }

// A text file has no NUL or stray control bytes in its first block.
export function looksLikeText(buffer: Buffer) {
  if (buffer.length === 0) return true
  if (buffer.length >= 2 && buffer[0] === 0xff && buffer[1] === 0xfe)
    return true
  if (buffer.length >= 2 && buffer[0] === 0xfe && buffer[1] === 0xff)
    return true
  if (
    buffer.length >= 3 &&
    buffer[0] === 0xef &&
    buffer[1] === 0xbb &&
    buffer[2] === 0xbf
  )
    return true

  for (const byte of buffer) {
    if (byte === 0) return false
    if (byte < 0x09) return false
    // Allow tab, newline, vertical tab, form feed, carriage return and ESC.
    if (byte > 0x0d && byte < 0x20 && byte !== 0x1b) return false
  }
  return true
}

// Decode once, everywhere: strip a BOM, remember the line ending, and hand the
// panel LF text so the textarea and its history work on one shape.
export function decodeText(raw: Buffer, legacy = false) {
  const utf16 = raw[0] === 0xff && raw[1] === 0xfe ? "UTF-16LE" :
    raw[0] === 0xfe && raw[1] === 0xff ? "UTF-16BE" : undefined
  const utf8Bom = raw[0] === 0xef && raw[1] === 0xbb && raw[2] === 0xbf
  let encoding: Encoding = utf16 ?? (utf8Bom ? "UTF-8 BOM" : "UTF-8")
  const start = utf16 ? 2 : utf8Bom ? 3 : 0

  let decoded: string
  try {
    decoded = new TextDecoder(utf16 ?? "utf-8", { fatal: true, ignoreBOM: true }).decode(
      raw.subarray(start),
    )
    // ASCII is identical in both encodings. Preserve the chosen format only in that case.
    if (legacy && !start && decoded.length === raw.length) encoding = "Windows-1251"
  } catch {
    if (utf16 || utf8Bom || !legacy) throw new FsError(utf16 ? "INVALID_UTF16" : "INVALID_UTF8")
    encoding = "Windows-1251"
    decoded = new TextDecoder(encoding, { fatal: true }).decode(raw)
  }
  if (decoded.includes("\0")) throw new FsError("BINARY")

  const eol = decoded.includes("\r\n") ? "crlf" : "lf"
  return { text: decoded.replace(/\r\n?/g, "\n"), eol, bom: start > 0, encoding }
}

export async function readTextFile(path: string, legacy = false): Promise<ReadResult> {
  const info = await stat(path)
  if (!info.isFile()) throw new FsError("NOT_FILE")
  if (info.size > MAX_BYTES) throw new FsError("TOO_LARGE")
  const decoded = decodeText(await readFile(path), legacy)
  return {
    ...decoded,
    mtimeMs: info.mtimeMs,
    size: info.size,
  }
}

/**
 * Whether two paths name the same file, decided by the filesystem rather than the
 * string. A case-insensitive volume (macOS APFS, Windows NTFS) answers "Foo.ts"
 * and "foo.ts" for one file; keying a buffer by the spelling would give two tabs
 * and let the last save win.
 */
export async function samePath(a: string, b: string) {
  if (a === b) return true
  try {
    const [left, right] = await Promise.all([stat(a), stat(b)])
    // Device plus inode is the file itself; 0 means the platform did not say.
    return left.ino !== 0 && left.dev === right.dev && left.ino === right.ino
  } catch {
    return false
  }
}

/**
 * Whether `target` resolves inside `root` once every symlink is followed. The
 * session tree uses it before it opens a file or expands a folder, so a link
 * that points outside the session folder is not followed. Any failure, such as
 * a missing path or a denied permission, answers false and goes to `onError`.
 */
export async function isContained(
  target: string,
  root: string,
  onError?: (error: unknown) => void,
) {
  if (!root.trim()) return false
  try {
    const [realRoot, realTarget] = await Promise.all([
      realpath(root),
      realpath(target),
    ])
    const rest = relative(realRoot, realTarget)
    return (
      rest !== "" &&
      rest !== ".." &&
      !rest.startsWith("../") &&
      !rest.startsWith("..\\") &&
      !isAbsolute(rest)
    )
  } catch (error) {
    onError?.(error)
    return false
  }
}

/**
 * Sniffs a file's first block for text. A path that cannot be opened is not text:
 * this answer feeds a click on a file that may have been deleted, so it must never
 * throw out of the Ipc handler.
 */
export async function isTextFile(path: string): Promise<boolean> {
  let handle
  try {
    handle = await open(path, "r")
  } catch {
    return false
  }

  try {
    const buffer = Buffer.alloc(8192)
    const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0)
    return looksLikeText(buffer.subarray(0, bytesRead))
  } catch {
    return false
  } finally {
    await handle.close().catch(() => undefined)
  }
}

export type LinkTarget = { path: string; kind: "directory" | "file" | "preview" }

/** Match message candidates with stat only, and inspect text only on open. */
export async function inspectLinkTarget(path: string, inspectText = false): Promise<LinkTarget | null> {
  const info = await stat(path).catch(() => undefined)
  if (info?.isDirectory()) return { path, kind: "directory" }
  if (!info?.isFile()) return null
  if (inspectText && (!isTextPath(path) || info.size > MAX_BYTES || !(await isTextFile(path)))) {
    return { path, kind: "preview" }
  }
  return { path, kind: "file" }
}

/**
 * Writes through a temporary file in the same directory, so a crash or a full
 * disk leaves the original intact instead of a half-written file.
 *
 * `expected` is the content the caller believes is on disk. A mismatch, or a
 * file that vanished, raises EXTERNAL_CHANGE; pass null to overwrite on purpose.
 */
export async function writeTextFile(
  path: string,
  text: string,
  expected: string | null,
  encoding?: Encoding,
  original?: Encoding,
): Promise<WriteResult> {
  if (text.length > MAX_BYTES) throw new FsError("TOO_LARGE")

  let existing: ReadResult | undefined
  try {
    existing = await readTextFile(path, original === "Windows-1251")
  } catch (error) {
    // An oversized file is replaced: the panel never opened it, so the caller
    // has no baseline to compare against. Anything else — a directory, binary
    // content, permissions — is not ours to write over.
    if (error instanceof FsError) {
      if (expected !== null && (error.code === "TOO_LARGE" || error.code === "INVALID_UTF8" || error.code === "INVALID_UTF16")) throw new FsError("EXTERNAL_CHANGE")
      if (error.code !== "TOO_LARGE") throw error
    } else if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      if (expected !== null) throw new FsError("EXTERNAL_CHANGE")
    } else {
      throw error
    }
  }

  if (expected !== null && existing && (existing.text !== expected || (original && original !== existing.encoding))) {
    throw new FsError("EXTERNAL_CHANGE")
  }

  // Keep the file's own convention rather than rewriting every line ending.
  const eol = existing?.eol ?? "lf"
  const body = eol === "crlf" ? text.replace(/\n/g, "\r\n") : text
  const buffer = encodeText(body, encoding ?? existing?.encoding ?? "UTF-8")
  if (buffer.length > MAX_BYTES) throw new FsError("TOO_LARGE")

  let mode = 0o600
  try {
    mode = (await stat(path)).mode & 0o777
  } catch {
    // New file: 600 is the safer default.
  }

  const temporary = join(
    dirname(path),
    `.${basename(path)}.flattree-editor-${randomBytes(6).toString("hex")}.tmp`,
  )
  await writeFile(temporary, buffer, { mode })
  try {
    await chmod(temporary, mode).catch(() => undefined)
    await rename(temporary, path)
  } catch (error) {
    // Windows refuses to replace a file another process holds open.
    const code = (error as NodeJS.ErrnoException).code
    if (
      process.platform === "win32" &&
      (code === "EPERM" || code === "EBUSY" || code === "EACCES")
    ) {
      await writeFile(path, buffer, { mode })
    } else {
      throw error
    }
  } finally {
    await rm(temporary, { force: true }).catch(() => undefined)
  }

  const info = await stat(path)
  return { message: `Saved ${path}`, mtimeMs: info.mtimeMs, size: info.size }
}

function encodeText(text: string, encoding: Encoding) {
  if (text.includes("\0") || /[\uD800-\uDFFF]/u.test(text)) throw new FsError("UNREPRESENTABLE")
  if (encoding === "Windows-1251") {
    const decoder = new TextDecoder("windows-1251")
    const bytes = new Map<string, number>()
    for (let i = 0; i < 256; i++) {
      const char = decoder.decode(Uint8Array.of(i))
      if (char !== "\uFFFD") bytes.set(char, i)
    }
    const result = Buffer.alloc(text.length)
    for (let i = 0; i < text.length; i++) {
      const byte = bytes.get(text.charAt(i))
      if (byte === undefined) throw new FsError("UNREPRESENTABLE")
      result[i] = byte
    }
    // Some short legacy byte sequences are also valid UTF-8 or look like a BOM.
    if (decodeText(result, true).encoding !== encoding) throw new FsError("UNREPRESENTABLE")
    return result
  }
  if (encoding === "UTF-16LE" || encoding === "UTF-16BE") {
    const buffer = Buffer.from("\uFEFF" + text, "utf16le")
    return encoding === "UTF-16BE" ? buffer.swap16() : buffer
  }
  return Buffer.from(encoding === "UTF-8 BOM" ? "\uFEFF" + text : text, "utf8")
}
