/**
 * Reads the cells of an .xlsx workbook (ECMA-376 SpreadsheetML) for
 * re-import, written in-house so imports add no dependency (OWASP A06).
 *
 * Safety (OWASP A03/A05/A10, PRD §13): the file is only ever data.
 *  - ZIP: the central directory is read; only stored and deflate entries,
 *    no encryption, no ZIP64; sizes are bounded (file, each part, all
 *    parts together, number of parts) and every part's CRC-32 is checked.
 *  - XML is read with fixed patterns, never a general parser: no DTDs, no
 *    entity expansion beyond the five XML entities and numeric references,
 *    no external references.
 *  - Formulas are never evaluated. A formula cell is reported as such, with
 *    its last calculated value, so callers can refuse it in input columns.
 *  - Macros, links, images and every other part are ignored.
 */
import { utf8Decode } from "../bytes";
import { fromParts, type LocalDate } from "../dates";
import { crc32 } from "./zip";

export const MAX_XLSX_BYTES = 10 * 1024 * 1024;
const MAX_PART_BYTES = 40 * 1024 * 1024;
const MAX_TOTAL_BYTES = 80 * 1024 * 1024;
const MAX_ENTRIES = 2_000;
export const MAX_SHEET_ROWS = 60_000;
const MAX_COLUMNS = 200;

export class XlsxReadError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "XlsxReadError";
  }
}

interface Entry {
  readonly name: string;
  readonly method: number;
  readonly crc: number;
  readonly compressedSize: number;
  readonly size: number;
  readonly offset: number;
}

const u16 = (b: Uint8Array, at: number) => (b[at] as number) | ((b[at + 1] as number) << 8);
const u32 = (b: Uint8Array, at: number) => (u16(b, at) | (u16(b, at + 2) << 16)) >>> 0;

function entries(bytes: Uint8Array): Map<string, Entry> {
  const notWorkbook = () => new XlsxReadError("This isn't an Excel workbook (.xlsx), or it is damaged.");
  if (bytes.length < 22) throw notWorkbook();
  // The end-of-central-directory record is in the last 64 KiB + 22 bytes.
  let end = -1;
  for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 65_557); i--) {
    if (u32(bytes, i) === 0x06054b50) {
      end = i;
      break;
    }
  }
  if (end < 0) throw notWorkbook();
  const count = u16(bytes, end + 10);
  const dirSize = u32(bytes, end + 12);
  const dirOffset = u32(bytes, end + 16);
  if (count === 0xffff || dirOffset === 0xffffffff) throw new XlsxReadError("This workbook uses a ZIP64 layout, which isn't supported. Save it again from Excel.");
  if (count > MAX_ENTRIES) throw new XlsxReadError("This workbook has too many parts to be a valuation workbook.");
  if (dirOffset + dirSize > bytes.length) throw notWorkbook();
  const out = new Map<string, Entry>();
  let at = dirOffset;
  for (let n = 0; n < count; n++) {
    if (at + 46 > bytes.length || u32(bytes, at) !== 0x02014b50) throw notWorkbook();
    const flags = u16(bytes, at + 8);
    const method = u16(bytes, at + 10);
    const nameLength = u16(bytes, at + 28);
    const extraLength = u16(bytes, at + 30);
    const commentLength = u16(bytes, at + 32);
    const name = utf8Decode(bytes.subarray(at + 46, at + 46 + nameLength));
    if (flags & 1) throw new XlsxReadError("This workbook is password-protected. Remove the password in Excel, then try again.");
    out.set(name, { name, method, crc: u32(bytes, at + 16), compressedSize: u32(bytes, at + 20), size: u32(bytes, at + 24), offset: u32(bytes, at + 42) });
    at += 46 + nameLength + extraLength + commentLength;
  }
  return out;
}

async function inflate(data: Uint8Array, limit: number): Promise<Uint8Array> {
  const stream = new ReadableStream<BufferSource>({
    start(controller) {
      controller.enqueue(data.slice() as Uint8Array<ArrayBuffer>);
      controller.close();
    },
  }).pipeThrough(new DecompressionStream("deflate-raw"));
  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.length;
    if (total > limit) {
      await reader.cancel();
      throw new XlsxReadError("A part of this workbook is too large once unpacked.");
    }
    chunks.push(value);
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (const c of chunks) {
    out.set(c, offset);
    offset += c.length;
  }
  return out;
}

/** The named parts of a ZIP archive, as text. Missing parts are left out. */
export async function readZipText(bytes: Uint8Array, names: readonly string[]): Promise<Map<string, string>> {
  if (bytes.length > MAX_XLSX_BYTES) throw new XlsxReadError(`The workbook is larger than ${MAX_XLSX_BYTES / 1024 / 1024} MB.`);
  const all = entries(bytes);
  const out = new Map<string, string>();
  let total = 0;
  for (const name of names) {
    const e = all.get(name);
    if (!e) continue;
    if (e.size > MAX_PART_BYTES) throw new XlsxReadError("A part of this workbook is too large once unpacked.");
    total += e.size;
    if (total > MAX_TOTAL_BYTES) throw new XlsxReadError("This workbook is too large once unpacked.");
    if (e.offset + 30 > bytes.length || u32(bytes, e.offset) !== 0x04034b50) throw new XlsxReadError("This workbook is damaged.");
    const start = e.offset + 30 + u16(bytes, e.offset + 26) + u16(bytes, e.offset + 28);
    if (start + e.compressedSize > bytes.length) throw new XlsxReadError("This workbook is damaged.");
    const raw = bytes.subarray(start, start + e.compressedSize);
    let data: Uint8Array;
    if (e.method === 0) data = raw;
    else if (e.method === 8) data = await inflate(raw, Math.min(MAX_PART_BYTES, Math.max(e.size, 0)));
    else throw new XlsxReadError("This workbook uses a compression method that isn't supported. Save it again from Excel.");
    if (data.length !== e.size || crc32(data) !== e.crc) throw new XlsxReadError("This workbook is damaged (a part failed its check).");
    out.set(name, utf8Decode(data));
  }
  return out;
}

// ── SpreadsheetML ──────────────────────────────────────────────────────────

export type ReadCell =
  | { readonly kind: "text"; readonly text: string }
  | { readonly kind: "number"; readonly value: number; readonly raw: string; readonly date: boolean; readonly percent: boolean }
  | { readonly kind: "bool"; readonly value: boolean }
  | { readonly kind: "error"; readonly text: string }
  /** A formula: never evaluated; `cached` is the value the spreadsheet last showed, as text. */
  | { readonly kind: "formula"; readonly formula: string; readonly cached: string };

export interface ReadSheet {
  readonly name: string;
  /** Rows by 1-based row number; each a map of 0-based column index to cell. Empty cells are absent. */
  readonly rows: ReadonlyMap<number, ReadonlyMap<number, ReadCell>>;
}

export function xmlUnescape(text: string): string {
  return text.replace(/&(#x[0-9a-fA-F]+|#\d+|lt|gt|amp|quot|apos);/g, (_, e: string) => {
    if (e === "lt") return "<";
    if (e === "gt") return ">";
    if (e === "amp") return "&";
    if (e === "quot") return '"';
    if (e === "apos") return "'";
    const code = e.startsWith("#x") ? Number.parseInt(e.slice(2), 16) : Number.parseInt(e.slice(1), 10);
    return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : "";
  });
}

const attr = (attrs: string, name: string): string | null => {
  const m = new RegExp(`(?:^|\\s)${name}="([^"]*)"`).exec(attrs);
  return m ? xmlUnescape(m[1] as string) : null;
};

/** All the text runs of a string item (<si> or <is>), without phonetic guides. */
function runsText(xml: string): string {
  const clean = xml.replace(/<rPh\b[\s\S]*?<\/rPh>/g, "");
  let out = "";
  for (const m of clean.matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>|<t(?:\s[^>]*)?\/>/g)) out += xmlUnescape(m[1] ?? "");
  return out;
}

/** Column index (0-based) from a reference such as "AB12". */
export function columnIndex(ref: string): number {
  const letters = /^([A-Z]{1,3})\d+$/.exec(ref)?.[1];
  if (!letters) return -1;
  let n = 0;
  for (const ch of letters) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
}

interface NumberStyles {
  readonly dates: ReadonlySet<number>;
  readonly percents: ReadonlySet<number>;
}

// Built-in date formats (14–17, 22) and custom formats with d or y; percent formats (9, 10, or a custom one with %).
function numberStyles(stylesXml: string | undefined): NumberStyles {
  const out = new Set<number>();
  const percents = new Set<number>();
  if (!stylesXml) return { dates: out, percents };
  const custom = new Map<number, string>();
  for (const m of stylesXml.matchAll(/<numFmt\s([^>]*)\/?>/g)) {
    const id = Number(attr(m[1] as string, "numFmtId"));
    const code = attr(m[1] as string, "formatCode") ?? "";
    custom.set(id, code);
  }
  const xfs = /<cellXfs[^>]*>([\s\S]*?)<\/cellXfs>/.exec(stylesXml)?.[1] ?? "";
  let i = 0;
  for (const m of xfs.matchAll(/<xf\s([^>]*?)\/?>/g)) {
    const id = Number(attr(m[1] as string, "numFmtId") ?? 0);
    const code = (custom.get(id) ?? "").replace(/"[^"]*"|\[[^\]]*\]|\\./g, "");
    if ((id >= 14 && id <= 17) || id === 22 || (custom.has(id) && /[dy]/i.test(code))) out.add(i);
    else if (id === 9 || id === 10 || (custom.has(id) && code.includes("%"))) percents.add(i);
    i++;
  }
  return { dates: out, percents };
}

function parseSheet(name: string, xml: string, shared: readonly string[], styles: NumberStyles): ReadSheet {
  const rows = new Map<number, Map<number, ReadCell>>();
  const data = /<sheetData\s*\/>|<sheetData[^>]*>([\s\S]*?)<\/sheetData>/.exec(xml)?.[1] ?? "";
  let implicitRow = 0;
  for (const rm of data.matchAll(/<row\b([^>]*?)(?:\/>|>([\s\S]*?)<\/row>)/g)) {
    const r = Number(attr(rm[1] as string, "r") ?? implicitRow + 1);
    implicitRow = r;
    if (!Number.isInteger(r) || r < 1) continue;
    if (r > MAX_SHEET_ROWS) throw new XlsxReadError(`The ${name} sheet has more than ${MAX_SHEET_ROWS.toLocaleString("en-GB")} rows.`);
    const cells = new Map<number, ReadCell>();
    let implicitCol = -1;
    for (const cm of (rm[2] ?? "").matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const attrs = cm[1] as string;
      const body = cm[2] ?? "";
      const ref = attr(attrs, "r");
      const col = ref ? columnIndex(ref) : implicitCol + 1;
      implicitCol = col;
      if (col < 0 || col >= MAX_COLUMNS) continue;
      const t = attr(attrs, "t") ?? "n";
      const style = Number(attr(attrs, "s") ?? 0);
      const v = /<v>([\s\S]*?)<\/v>/.exec(body)?.[1];
      const f = /<f\b[^>]*>([\s\S]*?)<\/f>|<f\b[^>]*\/>/.exec(body);
      let cell: ReadCell | null = null;
      if (f) {
        const cached = t === "s" ? (shared[Number(v)] ?? "") : xmlUnescape(v ?? "");
        cell = { kind: "formula", formula: xmlUnescape(f[1] ?? ""), cached };
      } else if (t === "inlineStr") {
        const is = /<is>([\s\S]*?)<\/is>/.exec(body)?.[1] ?? "";
        cell = { kind: "text", text: runsText(is) };
      } else if (t === "s") {
        const text = shared[Number(v)];
        if (text !== undefined) cell = { kind: "text", text };
      } else if (t === "str") {
        cell = { kind: "text", text: xmlUnescape(v ?? "") };
      } else if (t === "b") {
        cell = { kind: "bool", value: v === "1" };
      } else if (t === "e") {
        cell = { kind: "error", text: xmlUnescape(v ?? "") };
      } else if (v !== undefined && v.trim() !== "") {
        const value = Number(v);
        if (Number.isFinite(value)) cell = { kind: "number", value, raw: v.trim(), date: styles.dates.has(style), percent: styles.percents.has(style) };
      }
      if (cell && !(cell.kind === "text" && cell.text === "")) cells.set(col, cell);
    }
    if (cells.size) rows.set(r, cells);
  }
  return { name, rows };
}

/** Every sheet of a workbook, by name, in order. */
export async function readXlsx(bytes: Uint8Array): Promise<ReadSheet[]> {
  const head = await readZipText(bytes, ["xl/workbook.xml", "xl/_rels/workbook.xml.rels", "xl/sharedStrings.xml", "xl/styles.xml"]);
  const workbook = head.get("xl/workbook.xml");
  const rels = head.get("xl/_rels/workbook.xml.rels");
  if (!workbook || !rels) throw new XlsxReadError("This isn't an Excel workbook (.xlsx), or it is damaged.");
  const targets = new Map<string, string>();
  for (const m of rels.matchAll(/<Relationship\s([^>]*?)\/?>/g)) {
    const id = attr(m[1] as string, "Id");
    const target = attr(m[1] as string, "Target");
    if (id && target) targets.set(id, target.startsWith("/") ? target.slice(1) : `xl/${target}`);
  }
  const sheets: { name: string; path: string }[] = [];
  for (const m of workbook.matchAll(/<sheet\s([^>]*?)\/?>/g)) {
    const name = attr(m[1] as string, "name");
    const rid = attr(m[1] as string, "r:id");
    const path = rid ? targets.get(rid) : undefined;
    if (name && path && /^xl\/worksheets\/[A-Za-z0-9_.-]+\.xml$/.test(path)) sheets.push({ name, path });
  }
  const shared: string[] = [];
  for (const m of (head.get("xl/sharedStrings.xml") ?? "").matchAll(/<si>([\s\S]*?)<\/si>|<si\/>/g)) shared.push(runsText(m[1] ?? ""));
  const styles = numberStyles(head.get("xl/styles.xml"));
  const parts = await readZipText(bytes, sheets.map((s) => s.path));
  return sheets.map((s) => parseSheet(s.name, parts.get(s.path) ?? "", shared, styles));
}

/** A spreadsheet date serial (1900 system) as a calendar date, or null. */
export function dateFromSerial(serial: number): LocalDate | null {
  if (!Number.isFinite(serial) || serial < 1 || serial > 2_958_465) return null;
  const ms = Date.UTC(1899, 11, 30) + Math.floor(serial) * 86_400_000;
  const d = new Date(ms);
  return fromParts(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate());
}
