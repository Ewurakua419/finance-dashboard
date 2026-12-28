/**
 * Minimal PDF writer for report exports (ISO 32000-1): headings,
 * paragraphs and tables with wrapped cells and repeated headers, page
 * numbers, in the standard Helvetica fonts (no embedded fonts, scripts,
 * links, forms or attachments: nothing in the file can run or call out).
 * Written in-house so exports add no dependency (OWASP A06).
 */
export interface PdfColumn {
  readonly header: string;
  /** Width in points. */
  readonly width: number;
  readonly align?: "left" | "right";
}

export type PdfBlock =
  | { readonly kind: "heading"; readonly text: string }
  | { readonly kind: "paragraph"; readonly text: string; readonly muted?: boolean }
  | { readonly kind: "table"; readonly columns: readonly PdfColumn[]; readonly rows: readonly (readonly string[])[] };

export interface PdfReport {
  readonly title: string;
  readonly blocks: readonly PdfBlock[];
  readonly createdAt: Date;
  /** A4 landscape (842 × 595 pt) by default; portrait 595 × 842. */
  readonly orientation?: "landscape" | "portrait";
  /** Printed at the foot of every page, e.g. a privacy note. */
  readonly footer?: string;
}

// Helvetica advance widths (1/1000 em), Adobe core-font metrics for the printable ASCII range.
const WIDTHS: Record<string, number> = {
  " ": 278, "!": 278, '"': 355, "#": 556, $: 556, "%": 889, "&": 667, "'": 191, "(": 333, ")": 333, "*": 389, "+": 584, ",": 278, "-": 333, ".": 278, "/": 278,
  "0": 556, "1": 556, "2": 556, "3": 556, "4": 556, "5": 556, "6": 556, "7": 556, "8": 556, "9": 556, ":": 278, ";": 278, "<": 584, "=": 584, ">": 584, "?": 556, "@": 1015,
  A: 667, B: 667, C: 722, D: 722, E: 667, F: 611, G: 778, H: 722, I: 278, J: 500, K: 667, L: 556, M: 833, N: 722, O: 778, P: 667, Q: 778, R: 722, S: 667, T: 611, U: 722, V: 667, W: 944, X: 667, Y: 667, Z: 611,
  "[": 278, "\\": 278, "]": 278, "^": 469, _: 556, "`": 333,
  a: 556, b: 556, c: 500, d: 556, e: 556, f: 278, g: 556, h: 556, i: 222, j: 222, k: 500, l: 222, m: 833, n: 556, o: 556, p: 556, q: 556, r: 333, s: 500, t: 278, u: 556, v: 500, w: 722, x: 500, y: 500, z: 500,
  "{": 334, "|": 260, "}": 334, "~": 584, "£": 556, "€": 556, "•": 350, "–": 556, "—": 1000, "‘": 222, "’": 222, "“": 333, "”": 333, "…": 1000, "×": 584,
};

/** Characters outside ASCII that WinAnsiEncoding places at different codes (PDF 32000 Annex D). */
const WIN_ANSI: Record<string, number> = {
  "€": 0x80, "‚": 0x82, "ƒ": 0x83, "„": 0x84, "…": 0x85, "†": 0x86, "‡": 0x87, "ˆ": 0x88, "‰": 0x89, "Š": 0x8a, "‹": 0x8b, "Œ": 0x8c, "Ž": 0x8e,
  "‘": 0x91, "’": 0x92, "“": 0x93, "”": 0x94, "•": 0x95, "–": 0x96, "—": 0x97, "˜": 0x98, "™": 0x99, "š": 0x9a, "›": 0x9b, "œ": 0x9c, "ž": 0x9e, "Ÿ": 0x9f,
};

/** Characters WinAnsi lacks, written as the nearest one it has (a minus sign as a hyphen-minus). */
const NEAREST: Record<string, string> = { "−": "-", "‐": "-", "‑": "-", "‒": "-", "\u2009": " ", "\u202f": " ", "≈": "~", "Ł": "L", "ł": "l", "Đ": "D", "đ": "d", "ı": "i", "Ħ": "H", "ħ": "h" };

function winAnsiCode(ch: string): number | null {
  const code = ch.codePointAt(0) ?? 63;
  if (code >= 32 && code <= 126) return code;
  if (WIN_ANSI[ch] !== undefined) return WIN_ANSI[ch];
  if (code >= 0xa0 && code <= 0xff) return code;
  return null;
}

/** The WinAnsi byte for a character: itself, its nearest look-alike, its unaccented letter, or "?". */
function winAnsi(ch: string): number {
  const direct = winAnsiCode(ch);
  if (direct !== null) return direct;
  const near = NEAREST[ch];
  if (near) return near.charCodeAt(0);
  const base = ch.normalize("NFKD").charAt(0);
  return (base !== ch ? winAnsiCode(base) : null) ?? 63; // "?"
}

export function textWidth(text: string, size: number, bold = false): number {
  let units = 0;
  for (const ch of text) units += WIDTHS[ch] ?? 556;
  return (units / 1000) * size * (bold ? 1.06 : 1);
}

/** A PDF string literal in WinAnsi bytes, with ( ) \ escaped and other bytes in octal. */
function literal(text: string): string {
  let out = "(";
  for (const ch of text) {
    const b = winAnsi(ch);
    if (b === 0x28 || b === 0x29 || b === 0x5c) out += `\\${String.fromCharCode(b)}`;
    else if (b < 32 || b > 126) out += `\\${b.toString(8).padStart(3, "0")}`;
    else out += String.fromCharCode(b);
  }
  return `${out})`;
}

/** Break text into lines no wider than `width`; a word too long for a line is cut. */
export function wrap(text: string, width: number, size: number, bold = false): string[] {
  const lines: string[] = [];
  for (const paragraph of text.replace(/\r\n?/g, "\n").split("\n")) {
    let line = "";
    for (const word of paragraph.split(/\s+/).filter(Boolean)) {
      const candidate = line ? `${line} ${word}` : word;
      if (textWidth(candidate, size, bold) <= width) {
        line = candidate;
        continue;
      }
      if (line) lines.push(line);
      let rest = word;
      while (textWidth(rest, size, bold) > width && rest.length > 1) {
        let cut = rest.length - 1;
        while (cut > 1 && textWidth(rest.slice(0, cut), size, bold) > width) cut--;
        lines.push(rest.slice(0, cut));
        rest = rest.slice(cut);
      }
      line = rest;
    }
    lines.push(line);
  }
  return lines;
}

const MARGIN = 36;
const BODY = 8;
const LEADING = 10;
const PAD = 3;

interface Page {
  readonly ops: string[];
}

export function writePdf(report: PdfReport): Uint8Array {
  const landscape = (report.orientation ?? "landscape") === "landscape";
  const W = landscape ? 842 : 595;
  const H = landscape ? 595 : 842;
  const usable = W - 2 * MARGIN;
  const bottom = H - MARGIN - 18;
  const pages: Page[] = [];
  let page: Page = { ops: [] };
  let y = MARGIN;
  const newPage = () => {
    page = { ops: [] };
    pages.push(page);
    y = MARGIN;
  };
  newPage();
  const text = (x: number, top: number, s: string, size: number, bold = false, gray = false) => {
    page.ops.push(`${gray ? "0.35 g " : ""}BT /${bold ? "F2" : "F1"} ${size} Tf ${x.toFixed(2)} ${(H - top).toFixed(2)} Td ${literal(s)} Tj ET${gray ? " 0 g" : ""}`);
  };
  const rule = (x1: number, top: number, x2: number) => page.ops.push(`0.75 G 0.5 w ${x1.toFixed(2)} ${(H - top).toFixed(2)} m ${x2.toFixed(2)} ${(H - top).toFixed(2)} l S 0 G`);
  const shade = (x: number, top: number, w: number, h: number) => page.ops.push(`0.91 0.93 0.95 rg ${x.toFixed(2)} ${(H - top - h).toFixed(2)} ${w.toFixed(2)} ${h.toFixed(2)} re f 0 g`);

  // Title.
  for (const line of wrap(report.title, usable, 16, true)) {
    text(MARGIN, y + 16, line, 16, true);
    y += 20;
  }
  y += 4;

  for (const block of report.blocks) {
    if (block.kind === "heading") {
      if (y + 40 > bottom) newPage();
      y += 6;
      for (const line of wrap(block.text, usable, 11, true)) {
        text(MARGIN, y + 11, line, 11, true);
        y += 14;
      }
      y += 2;
    } else if (block.kind === "paragraph") {
      for (const line of wrap(block.text, usable, 9)) {
        if (y + 12 > bottom) newPage();
        text(MARGIN, y + 9, line, 9, false, block.muted ?? false);
        y += 12;
      }
      y += 3;
    } else {
      const total = block.columns.reduce((s, c) => s + c.width, 0);
      const scale = total > usable ? usable / total : 1;
      const widths = block.columns.map((c) => c.width * scale);
      const header = () => {
        const lines = block.columns.map((c, i) => wrap(c.header, (widths[i] ?? 0) - 2 * PAD, BODY, true));
        const h = Math.max(...lines.map((l) => l.length)) * LEADING + 2 * PAD;
        if (y + h + LEADING > bottom) newPage();
        shade(MARGIN, y, Math.min(usable, total * scale), h);
        let x = MARGIN;
        lines.forEach((ls, i) => {
          ls.forEach((l, k) => text(x + PAD, y + PAD + (k + 1) * LEADING - 2, l, BODY, true));
          x += widths[i] ?? 0;
        });
        y += h;
      };
      header();
      for (const row of block.rows) {
        const lines = block.columns.map((_, i) => wrap(row[i] ?? "", (widths[i] ?? 0) - 2 * PAD, BODY));
        const h = Math.max(1, ...lines.map((l) => l.length)) * LEADING + 2 * PAD;
        if (y + h > bottom) {
          newPage();
          header();
        }
        let x = MARGIN;
        lines.forEach((ls, i) => {
          const col = block.columns[i];
          const w = widths[i] ?? 0;
          ls.forEach((l, k) => {
            const tx = col?.align === "right" ? x + w - PAD - textWidth(l, BODY) : x + PAD;
            text(tx, y + PAD + (k + 1) * LEADING - 2, l, BODY);
          });
          x += w;
        });
        y += h;
        rule(MARGIN, y, MARGIN + Math.min(usable, total * scale));
      }
      y += 8;
    }
  }

  const count = pages.length;
  pages.forEach((p, i) => {
    const footer = `${report.footer ? `${report.footer}   ` : ""}Page ${i + 1} of ${count}`;
    const lines = wrap(footer, usable, 7);
    lines.forEach((l, k) => p.ops.push(`0.35 g BT /F1 7 Tf ${MARGIN} ${(MARGIN - 8 - k * 9 + (lines.length - 1) * 9).toFixed(2)} Td ${literal(l)} Tj ET 0 g`));
  });

  // Objects: 1 catalog, 2 pages, 3 Helvetica, 4 Helvetica-Bold, 5 info, then page + content pairs.
  const objects: string[] = [];
  const kids = pages.map((_, i) => `${6 + i * 2} 0 R`).join(" ");
  objects.push("<< /Type /Catalog /Pages 2 0 R >>");
  objects.push(`<< /Type /Pages /Kids [${kids}] /Count ${count} >>`);
  objects.push("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>");
  objects.push("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>");
  const d = report.createdAt;
  const pad = (n: number) => String(n).padStart(2, "0");
  const stamp = `D:${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}${pad(d.getUTCSeconds())}Z`;
  objects.push(`<< /Title ${literal(report.title)} /Producer (Household Finance) /CreationDate (${stamp}) >>`);
  pages.forEach((p, i) => {
    const stream = p.ops.join("\n");
    objects.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${W} ${H}] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${7 + i * 2} 0 R >>`);
    objects.push(`<< /Length ${latin1Length(stream)} >>\nstream\n${stream}\nendstream`);
  });

  let out = "%PDF-1.7\n%\u00e2\u00e3\u00cf\u00d3\n";
  const offsets: number[] = [];
  objects.forEach((body, i) => {
    offsets.push(latin1Length(out));
    out += `${i + 1} 0 obj\n${body}\nendobj\n`;
  });
  const xref = latin1Length(out);
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("")}`;
  out += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R /Info 5 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return latin1Bytes(out);
}

/** Content is built from ASCII plus the binary-marker comment, so one character is one byte. */
function latin1Length(s: string): number {
  return s.length;
}

function latin1Bytes(s: string): Uint8Array {
  const bytes = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) bytes[i] = s.charCodeAt(i) & 0xff;
  return bytes;
}

