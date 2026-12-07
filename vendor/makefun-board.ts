// make.fun's dashboard-dossier library for Node 22: one file, the Node standard library only, erasable
// TypeScript, so it runs as-is under `node main.ts` with no flags, no build and no install. Copy it to
// vendor/makefun-board.ts in your repository (a copy anywhere else counts as lines you wrote) and import it:
//
//   import { buildDossier } from './vendor/makefun-board.ts';
//   writeFileSync('/output/dossier.json', buildDossier('/output', { text_max_bytes: 65536 }));
//
// The bounty's scorer runs this same file, byte for byte, on what you hand in, and requires your
// dossier.json to equal what buildDossier writes from your dashboard/ and screenshots/.
//
//   buildDossier(dir, caps)  the dossier (makefun/dossier/v1) of a dashboard directory, as canonical
//                            JSON bytes: the screenshots plus a text of the page's source
//
// A dossier is one JSON object (contracts/dossier.ts):
//
//   schema   "makefun/dossier/v1"
//   cover    0: the first screenshot by name is the cover
//   images   the PNG and JPEG files in dir/screenshots/ (names starting with '.' skipped), in name
//            order, each {name, media_type, sha256, base64}
//   text     what the judge reads: a "## Dashboard" block (the file count, the bytes, and every file's
//            path with its size), then "## Source", each text file's path, size and line count and its
//            contents in a fenced block by path, every file by path
//
// The text holds at most caps.text_max_bytes UTF-8 bytes: every file that fits goes in whole, in path
// order; the first that does not goes in up to its last complete line that fits (its fence closed, then
// a line naming how many of its lines are not shown), or not at all when not one line fits; nothing
// follows it but a last line naming how many whole files and how many bytes were left out. A file whose
// extension is not one of .html .css .js .json .mjs .svg .md .txt is named in the Dashboard block and
// not shown: the text is source, and the page's images are not source.
//
// buildDossier refuses (DossierError) an empty screenshots/ directory, a screenshot name a dossier
// refuses, a screenshot that is not a whole PNG or JPEG, a screenshot past its byte cap or more
// screenshots than the count cap, a dashboard file that is not plain (a link, a dot-directory, a name
// that is not letters, digits and . _ -, a file past its byte cap or more files than the count cap),
// a text cap that cannot hold the Dashboard block and the cut line, and a dossier past DOSSIER_MAX_BYTES.
// The caps only refuse: they never shape the bytes. Only text_max_bytes shapes them, so a program that
// passes {text_max_bytes} and writes the result has written what the scorer, given its other caps too,
// compares byte for byte.

import { createHash } from 'node:crypto';
import { closeSync, constants, fstatSync, lstatSync, openSync, readdirSync, readSync } from 'node:fs';
import { join } from 'node:path';

/** The dossier schema buildDossier writes (contracts/dossier.ts DOSSIER_SCHEMA). */
export const DOSSIER_SCHEMA = 'makefun/dossier/v1';
/** The most bytes a dossier holds (contracts/dossier.ts DOSSIER_MAX_BYTES): 4 MiB. */
export const DOSSIER_MAX_BYTES = 4 * 1024 * 1024;
/** The most images a dossier holds (contracts/dossier.ts DOSSIER_MAX_IMAGES). */
export const DOSSIER_MAX_IMAGES = 8;
/** A plain file's name (contracts/dossier.ts DossierImageName): a letter, digit or _ first, then letters, digits and . _ -, 1 to 128 of them, no directory. */
export const PLAIN_NAME = /^[A-Za-z0-9_][A-Za-z0-9._-]{0,127}$/;
/** A dashboard file whose contents the dossier's text shows: source, never an image. */
export const TEXT_FILE = /\.(?:html|css|js|json|mjs|svg|md|txt)$/;

/** What buildDossier is held to: the text's cap in UTF-8 bytes, and, when given, the screenshot and dashboard caps, which only refuse. */
export interface DossierCaps {
  text_max_bytes: number;
  screenshots?: { max: number; max_bytes: number };
  dashboard?: { max_files: number; max_bytes: number };
}

/** Why buildDossier writes no dossier for a directory: its caps, its screenshots, its dashboard or its size. */
export class DossierError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'DossierError';
  }
}

// ---------------------------------------------------------------- bytes

/** The SHA-256 of some bytes, as lowercase hex. */
const hashSha256 = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex');

/** Order two strings by UTF-16 code unit, the order canonical JSON sorts keys in. */
const compareStrings = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/** How many UTF-8 bytes a string takes. */
const utf8Length = (s: string): number => Buffer.byteLength(s, 'utf8');

/** The first bytes of a PNG file, and of a JPEG file. */
const PNG_HEADER = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const JPEG_HEADER = [0xff, 0xd8, 0xff];

/** Whether `bytes` starts with every byte of `magic`. */
const hasMagicPrefix = (bytes: Uint8Array, magic: readonly number[]): boolean => bytes.length >= magic.length && magic.every((b, i) => bytes[i] === b);

/**
 * A regular file's bytes when it is at most `cap` long; never through a link, never more than `cap`
 * bytes read. A link, a directory or a missing file is a DossierError with `what`.
 */
function readBounded(path: string, cap: number, what: string): Uint8Array {
  let size: number;
  try {
    const info = lstatSync(path);
    if (!info.isFile()) throw new DossierError(`buildDossier: ${what} is not a regular file`);
    size = info.size;
  } catch (err) {
    if (err instanceof DossierError) throw err;
    throw new DossierError(`buildDossier: ${what} cannot be read`);
  }
  if (size > cap) throw new DossierError(`buildDossier: ${what} is ${size} bytes, over the ${cap} a dossier reads`);
  let fd: number;
  try {
    fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW);
  } catch {
    throw new DossierError(`buildDossier: ${what} is not a regular file`);
  }
  try {
    const current = fstatSync(fd).size;
    if (current > cap) throw new DossierError(`buildDossier: ${what} is ${current} bytes, over the ${cap} a dossier reads`);
    const buf = Buffer.alloc(current);
    let at = 0;
    while (at < buf.length) {
      const n = readSync(fd, buf, at, buf.length - at, at);
      if (n === 0) break;
      at += n;
    }
    return new Uint8Array(buf.buffer, buf.byteOffset, at);
  } finally {
    closeSync(fd);
  }
}

/** Lines of a text: 0 when empty, else its newlines plus one for a last line with none. */
function countLines(bytes: Uint8Array): number {
  if (bytes.length === 0) return 0;
  let newlines = 0;
  for (const byte of bytes) if (byte === 0x0a) newlines++;
  return bytes[bytes.length - 1] === 0x0a ? newlines : newlines + 1;
}

/** A Markdown fence one backtick longer than the longest run in `body`, three at least. */
function pickFence(body: string): string {
  let longest = 0;
  for (const run of body.match(/`+/g) ?? []) longest = Math.max(longest, run.length);
  return '`'.repeat(Math.max(3, longest + 1));
}

/** The fence a file's extension is shown with. */
function fenceLanguage(path: string): string {
  const parts = path.split('.');
  const ext = parts[parts.length - 1]!;
  return ext === 'mjs' ? 'js' : ext;
}

/**
 * JSON with every object's keys in code-unit order and no whitespace: one spelling per value. Takes
 * null, booleans, finite numbers, strings, arrays and plain objects; throws TypeError on anything else
 * (undefined, a function, a bigint, NaN, Infinity, a class instance).
 */
export function canonicalJson(value: unknown): string {
  switch (typeof value) {
    case 'object': {
      if (value === null) return 'null';
      if (Array.isArray(value)) return `[${value.map((item) => canonicalJson(item)).join(',')}]`;
      const proto = Object.getPrototypeOf(value);
      if (proto !== Object.prototype && proto !== null) throw new TypeError('canonicalJson: only plain objects and arrays');
      const record = value as Record<string, unknown>;
      const keys = Object.keys(record).sort(compareStrings);
      return `{${keys.map((key) => `${JSON.stringify(key)}:${canonicalJson(record[key])}`).join(',')}}`;
    }
    case 'number': {
      if (!Number.isFinite(value)) throw new TypeError(`canonicalJson: ${value} is not a finite number`);
      return JSON.stringify(value);
    }
    case 'boolean':
    case 'string':
      return JSON.stringify(value);
    default:
      throw new TypeError(`canonicalJson: a ${typeof value} has no JSON form`);
  }
}

// ---------------------------------------------------------------- the dashboard walk

/** One file of the dashboard tree: its path relative to the directory, and its size in bytes. */
interface DashboardEntry {
  path: string;
  size: number;
}

/**
 * Every regular file under `root` (symbolic links are neither followed nor taken for files), in path
 * order, with its size. Refuses a dot-directory, a file whose name a dossier refuses, an entry that is
 * neither a file nor a directory, and, when the caps are given, too many files or bytes in all.
 */
function walkDashboard(root: string, caps: { max_files: number; max_bytes: number } | null): DashboardEntry[] {
  let info: import('node:fs').Stats;
  try {
    info = lstatSync(root);
  } catch {
    throw new DossierError('buildDossier: no dashboard/ directory: the page and its source are what the judge reads');
  }
  if (!info.isDirectory()) throw new DossierError('buildDossier: dashboard is not a directory');
  const found: DashboardEntry[] = [];
  let totalBytes = 0;
  const pending: string[] = [''];
  while (pending.length > 0) {
    const rel = pending.pop()!;
    const entries = readdirSync(rel === '' ? root : join(root, rel), { withFileTypes: true });
    for (const entry of entries) {
      const relPath = rel === '' ? entry.name : `${rel}/${entry.name}`;
      if (entry.isDirectory()) {
        if (entry.name.startsWith('.')) throw new DossierError(`buildDossier: dashboard/${relPath} is a dot-directory`);
        pending.push(relPath);
      } else if (entry.isFile()) {
        if (!PLAIN_NAME.test(entry.name)) throw new DossierError(`buildDossier: dashboard/${relPath}: a file's name is letters, digits and . _ -, 1 to 128 characters, not starting with . or -`);
        const size = lstatSync(join(root, relPath)).size;
        found.push({ path: relPath, size });
        totalBytes += size;
        if (caps !== null && found.length > caps.max_files) throw new DossierError(`buildDossier: dashboard/ holds more than the ${caps.max_files} files it may`);
        if (caps !== null && totalBytes > caps.max_bytes) throw new DossierError(`buildDossier: dashboard/'s files come to more than the ${caps.max_bytes} bytes they may`);
      } else {
        throw new DossierError(`buildDossier: dashboard/${relPath} is neither a file nor a directory`);
      }
    }
  }
  return found.sort((a, b) => compareStrings(a.path, b.path));
}

// ---------------------------------------------------------------- the dossier

/** A cap as a positive integer, or a DossierError naming the field that is not one. */
function positiveInt(value: unknown, field: string): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value <= 0) {
    throw new DossierError(`buildDossier: ${field} must be a positive integer, not ${String(value)}`);
  }
  return value;
}

/** A shown file as the dossier shows it. */
interface ShownSource {
  bytes: Uint8Array;
  text: string;
  fence: string;
  /** The language the fence opens with (the file's extension, mjs as js). */
  lang: string;
  /** The fenced block: the fence and the language, the text (a last LF added when it lacks one), the fence, a blank line. */
  block: string;
  blockBytes: number;
  lines: number;
}

/**
 * The dossier (makefun/dossier/v1, contracts/dossier.ts) of a dashboard directory, as canonical JSON
 * bytes: `dir/screenshots/`'s PNG and JPEG files (names starting with '.' skipped) are its images, the
 * first the cover; its text is the "## Dashboard" block and the "## Source" sections described above,
 * capped at `caps.text_max_bytes` UTF-8 bytes with the cut rule above. Throws DossierError on caps it
 * cannot keep and on a dashboard or screenshots directory it refuses (see the header).
 */
export function buildDossier(dir: string, caps: DossierCaps): Uint8Array {
  const max = positiveInt(caps.text_max_bytes, 'caps.text_max_bytes');

  let imageLimit = { n: DOSSIER_MAX_IMAGES, whose: 'a dossier holds' };
  let imageBytesLimit = { n: DOSSIER_MAX_BYTES, whose: 'a dossier holds' };
  if (caps.screenshots !== undefined) {
    const shotCaps = caps.screenshots as { max?: unknown; max_bytes?: unknown } | null;
    if (typeof shotCaps !== 'object' || shotCaps === null) throw new DossierError('buildDossier: caps.screenshots must be an object {max, max_bytes}');
    const shotMax = positiveInt(shotCaps.max, 'caps.screenshots.max');
    const shotMaxBytes = positiveInt(shotCaps.max_bytes, 'caps.screenshots.max_bytes');
    if (shotMax < imageLimit.n) imageLimit = { n: shotMax, whose: 'caps.screenshots.max allows' };
    if (shotMaxBytes < imageBytesLimit.n) imageBytesLimit = { n: shotMaxBytes, whose: 'caps.screenshots.max_bytes allows' };
  }
  let dashboardCaps: { max_files: number; max_bytes: number } | null = null;
  if (caps.dashboard !== undefined) {
    const dashCaps = caps.dashboard as { max_files?: unknown; max_bytes?: unknown } | null;
    if (typeof dashCaps !== 'object' || dashCaps === null) throw new DossierError('buildDossier: caps.dashboard must be an object {max_files, max_bytes}');
    dashboardCaps = {
      max_files: positiveInt(dashCaps.max_files, 'caps.dashboard.max_files'),
      max_bytes: positiveInt(dashCaps.max_bytes, 'caps.dashboard.max_bytes'),
    };
  }

  const files = walkDashboard(join(dir, 'dashboard'), dashboardCaps);

  const shotsDir = join(dir, 'screenshots');
  let shotNames: string[];
  try {
    shotNames = readdirSync(shotsDir, { withFileTypes: true })
      .filter((entry) => entry.isFile() && !entry.name.startsWith('.'))
      .map((entry) => entry.name)
      .sort(compareStrings);
  } catch (err) {
    if ((err as { code?: string }).code === 'ENOENT') throw new DossierError('buildDossier: no screenshots/ directory: the first screenshot is the cover');
    throw new DossierError('buildDossier: screenshots/ cannot be read');
  }
  if (shotNames.length === 0) throw new DossierError('buildDossier: screenshots/ holds no image: the first is the cover');
  if (shotNames.length > imageLimit.n) throw new DossierError(`buildDossier: screenshots/ holds ${shotNames.length} files, over the ${imageLimit.n} ${imageLimit.whose}`);
  const images = shotNames.map((name) => {
    if (!PLAIN_NAME.test(name)) throw new DossierError(`buildDossier: screenshots/${name}: a name is letters, digits and . _ -, 1 to 128 characters, not starting with . or -`);
    const bytes = readBounded(join(shotsDir, name), imageBytesLimit.n, `screenshots/${name}`);
    const media_type = hasMagicPrefix(bytes, PNG_HEADER) ? 'image/png' : hasMagicPrefix(bytes, JPEG_HEADER) ? 'image/jpeg' : null;
    if (media_type === null) throw new DossierError(`buildDossier: screenshots/${name} is neither a PNG nor a JPEG`);
    return { name, media_type, sha256: hashSha256(bytes), base64: Buffer.from(bytes).toString('base64') };
  });

  const totalSize = files.reduce((sum, file) => sum + file.size, 0);
  const head = [
    '## Dashboard',
    '',
    `Files: ${files.length} (${totalSize} bytes)`,
    ...files.map((file) => `- ${file.path} (${file.size} bytes)`),
    '',
    '## Source',
    '',
    '',
  ].join('\n');

  // The files whose contents are shown, by path; a binary file is named in the Dashboard block only.
  const shown = files.filter((file) => TEXT_FILE.test(file.path));
  interface SourceSection {
    heading: string;
    code: ShownSource | null;
    size: number;
    bytes: number;
  }
  const sections: SourceSection[] = shown.map((file) => {
    const bytes = readBounded(join(dir, 'dashboard', file.path), DOSSIER_MAX_BYTES, `dashboard/${file.path}`);
    const lines = countLines(bytes);
    const heading = `### ${file.path}\n\n${bytes.length} bytes, ${lines} line${lines === 1 ? '' : 's'}\n\n`;
    if (bytes.length === 0) return { heading, code: null, size: utf8Length(heading), bytes: 0 };
    const text = new TextDecoder('utf-8').decode(bytes);
    const fence = pickFence(text);
    const lang = fenceLanguage(file.path);
    const block = `${fence}${lang}\n${text}${text.endsWith('\n') ? '' : '\n'}${fence}\n\n`;
    return { heading, code: { bytes, text, fence, lang, block, blockBytes: utf8Length(block), lines }, size: utf8Length(heading) + utf8Length(block), bytes: bytes.length };
  });

  // restBytes[k]: the bytes of the shown files after section k.
  const restBytes = new Array<number>(sections.length + 1).fill(0);
  for (let k = sections.length - 1; k >= 0; k--) restBytes[k] = restBytes[k + 1]! + (k + 1 < sections.length ? sections[k + 1]!.bytes : 0);

  const cutLine = (count: number, bytes: number): string => `[Cut at ${max} bytes: ${count} file${count === 1 ? '' : 's'} and ${bytes} bytes left out.]\n`;
  let out = head;
  let used = utf8Length(head);
  if (used + utf8Length(cutLine(0, 0)) > max) throw new DossierError(`buildDossier: caps.text_max_bytes ${max} cannot hold even the Dashboard block and the cut line`);
  let kept = 0;
  while (kept < sections.length) {
    const section = sections[kept]!;
    const restCount = sections.length - kept - 1;
    const tail = restCount === 0 ? 0 : utf8Length(cutLine(restCount, restBytes[kept]!));
    if (used + section.size + tail > max) break;
    out += section.code === null ? section.heading : `${section.heading}${section.code.block}`;
    used += section.size;
    kept++;
  }
  if (kept < sections.length) {
    // The first file that does not fit whole: its head, up to its last complete line that fits, then nothing more.
    const first = sections[kept]!;
    const restCount = sections.length - kept - 1;
    const after = restBytes[kept]!;
    const part = first.code === null ? null : cutFileHead(first.heading, first.code, max - used, (hidden) => cutLine(restCount, after + hidden));
    out += part ?? cutLine(restCount + 1, after + first.bytes);
  }
  if (utf8Length(out) > max) throw new DossierError(`buildDossier: caps.text_max_bytes ${max} cannot hold even the Dashboard block and the cut line`);

  const doc = { schema: DOSSIER_SCHEMA, cover: 0, text: out.replace(/\n+$/, '\n'), images };
  const bytes = Buffer.from(canonicalJson(doc), 'utf8');
  if (bytes.length > DOSSIER_MAX_BYTES) throw new DossierError(`buildDossier: the dossier is ${bytes.length} bytes, over the ${DOSSIER_MAX_BYTES} one holds`);
  return new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.length);
}

/**
 * A file's section cut inside its contents: its heading, its first k lines in its fence (closed), a line
 * naming how many of its lines are not shown, then `tail(hidden)` (the cut line, given the bytes this
 * file leaves out), k the most lines (at least one, fewer than all) whose whole fits in `room` UTF-8
 * bytes; null when not one line fits. It cuts only after a line's LF, which is never inside a UTF-8
 * sequence nor a replacement character's bytes, so no character is split, and a line's shown bytes are
 * those of its text.
 */
function cutFileHead(heading: string, code: ShownSource, room: number, tail: (hidden: number) => string): string | null {
  const total = code.lines;
  const lines = code.text.split('\n');
  const open = `${code.fence}${code.lang}\n`;
  const close = `${code.fence}\n\n`;
  const note = (k: number): string => `[${total - k} of this file's ${total} lines not shown.]\n`;
  const fixed = utf8Length(heading) + utf8Length(open) + utf8Length(close);
  let best = 0;
  let shown = 0;
  let raw = 0;
  for (let k = 1; k < total; k++) {
    shown += utf8Length(lines[k - 1]!) + 1;
    raw = code.bytes.indexOf(0x0a, raw) + 1;
    if (fixed + shown + utf8Length(note(k)) + utf8Length(tail(code.bytes.length - raw)) <= room) best = k;
  }
  if (best === 0) return null;
  let rawEnd = 0;
  for (let k = 0; k < best; k++) rawEnd = code.bytes.indexOf(0x0a, rawEnd) + 1;
  const head = lines.slice(0, best).map((line) => `${line}\n`).join('');
  return `${heading}${open}${head}${close}${note(best)}${tail(code.bytes.length - rawEnd)}`;
}
