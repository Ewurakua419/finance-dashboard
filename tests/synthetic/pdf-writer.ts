/**
 * Minimal PDF writer for SYNTHETIC test statements (never real data).
 *
 * Writes text with the standard Helvetica fonts (no embedding), optional
 * full-page JPEG images (to imitate a scanned statement), optional rotated
 * margin text, and optional AES-256 encryption (PDF 2.0 standard security
 * handler, V5/R6) so the password flow can be tested against the real pdf.js.
 * Content streams are uncompressed so the fixtures are inspectable.
 */
import { createCipheriv, createHash, randomBytes } from "node:crypto";

export interface TextRun {
  /** Left edge, in points from the left of the page. */
  readonly x: number;
  /** Baseline, in points from the TOP of the page. */
  readonly y: number;
  readonly text: string;
  readonly size?: number;
  readonly bold?: boolean;
  /** Draw rotated 90° (margin text some banks print sideways). */
  readonly rotate?: boolean;
  /** Right-align the text so it ends at x. */
  readonly alignRight?: boolean;
}

export interface PageImage {
  readonly jpeg: Uint8Array;
  readonly pixelWidth: number;
  readonly pixelHeight: number;
  readonly gray?: boolean;
}

export interface PageSpec {
  readonly width?: number;
  readonly height?: number;
  readonly runs?: readonly TextRun[];
  readonly image?: PageImage;
}

export interface WriteOptions {
  /** Open (user) password. Encrypts with AES-256 when set. */
  readonly password?: string;
}

// Helvetica widths (WinAnsi, units of 1/1000 em) for right alignment.
const HELVETICA: Record<string, number> = {
  " ": 278, "!": 278, '"': 355, "#": 556, $: 556, "%": 889, "&": 667, "'": 191, "(": 333, ")": 333, "*": 389, "+": 584, ",": 278, "-": 333, ".": 278, "/": 278,
  "0": 556, "1": 556, "2": 556, "3": 556, "4": 556, "5": 556, "6": 556, "7": 556, "8": 556, "9": 556, ":": 278, ";": 278, "<": 584, "=": 584, ">": 584, "?": 556, "@": 1015,
  A: 667, B: 667, C: 722, D: 722, E: 667, F: 611, G: 778, H: 722, I: 278, J: 500, K: 667, L: 556, M: 833, N: 722, O: 778, P: 667, Q: 778, R: 722, S: 667, T: 611, U: 722, V: 667, W: 944, X: 667, Y: 667, Z: 611,
  "[": 278, "\\": 278, "]": 278, "^": 469, _: 556, "`": 333,
  a: 556, b: 556, c: 500, d: 556, e: 556, f: 278, g: 556, h: 556, i: 222, j: 222, k: 500, l: 222, m: 833, n: 556, o: 556, p: 556, q: 556, r: 333, s: 500, t: 278, u: 556, v: 500, w: 722, x: 500, y: 500, z: 500,
  "£": 556, "€": 556, "•": 350, "–": 556, "©": 737, "%%": 0,
};

export function textWidth(text: string, size: number, bold = false): number {
  let units = 0;
  for (const ch of text) units += HELVETICA[ch] ?? 556;
  return (units / 1000) * size * (bold ? 1.05 : 1);
}

const WIN_ANSI: Record<string, number> = { "€": 0x80, "•": 0x95, "–": 0x96, "—": 0x97, "’": 0x92, "‘": 0x91, "“": 0x93, "”": 0x94 };

function winAnsiHex(text: string): string {
  let hex = "";
  for (const ch of text) {
    const code = WIN_ANSI[ch] ?? ch.charCodeAt(0);
    if (code > 0xff) throw new Error(`Character ${ch} is not in WinAnsiEncoding`);
    hex += code.toString(16).padStart(2, "0");
  }
  return `<${hex}>`;
}

const fmt = (n: number) => (Math.round(n * 100) / 100).toString();

function contentStream(page: Required<Pick<PageSpec, "width" | "height">> & PageSpec): string {
  const ops: string[] = [];
  if (page.image) ops.push(`q ${fmt(page.width)} 0 0 ${fmt(page.height)} 0 0 cm /Im1 Do Q`);
  for (const run of page.runs ?? []) {
    const size = run.size ?? 9;
    const x = run.alignRight ? run.x - textWidth(run.text, size, run.bold) : run.x;
    const y = page.height - run.y;
    const matrix = run.rotate ? `0 1 -1 0 ${fmt(x)} ${fmt(y)}` : `1 0 0 1 ${fmt(x)} ${fmt(y)}`;
    ops.push(`BT /${run.bold ? "F2" : "F1"} ${fmt(size)} Tf ${matrix} Tm ${winAnsiHex(run.text)} Tj ET`);
  }
  return ops.join("\n");
}

// ── AES-256 (V5 / R6) ────────────────────────────────────────────────────────

function hash2B(password: Buffer, salt: Buffer, udata: Buffer): Buffer {
  let k = createHash("sha256").update(Buffer.concat([password, salt, udata])).digest();
  let round = 0;
  let e: Buffer = Buffer.alloc(0);
  while (round < 64 || (e.at(-1) ?? 0) > round - 32) {
    const k1 = Buffer.concat(Array.from({ length: 64 }, () => Buffer.concat([password, k, udata])));
    const cipher = createCipheriv("aes-128-cbc", k.subarray(0, 16), k.subarray(16, 32));
    cipher.setAutoPadding(false);
    e = Buffer.concat([cipher.update(k1), cipher.final()]);
    const mod = e.subarray(0, 16).reduce((a, b) => a + b, 0) % 3;
    k = createHash(["sha256", "sha384", "sha512"][mod] as string).update(e).digest();
    round += 1;
  }
  return k.subarray(0, 32);
}

function aesNoPad(key: Buffer, data: Buffer, mode: "cbc" | "ecb"): Buffer {
  const cipher = mode === "cbc" ? createCipheriv("aes-256-cbc", key, Buffer.alloc(16)) : createCipheriv("aes-256-ecb", key, null);
  cipher.setAutoPadding(false);
  return Buffer.concat([cipher.update(data), cipher.final()]);
}

interface Security {
  readonly fileKey: Buffer;
  readonly dict: string;
}

function security(password: string): Security {
  const pw = Buffer.from(password.normalize("NFKC"), "utf8").subarray(0, 127);
  const owner = randomBytes(16);
  const fileKey = randomBytes(32);
  const uValidation = randomBytes(8);
  const uKey = randomBytes(8);
  const u = Buffer.concat([hash2B(pw, uValidation, Buffer.alloc(0)), uValidation, uKey]);
  const ue = aesNoPad(hash2B(pw, uKey, Buffer.alloc(0)), fileKey, "cbc");
  const oValidation = randomBytes(8);
  const oKey = randomBytes(8);
  const o = Buffer.concat([hash2B(owner, oValidation, u), oValidation, oKey]);
  const oe = aesNoPad(hash2B(owner, oKey, u), fileKey, "cbc");
  const p = -4;
  const perms = Buffer.alloc(16);
  perms.writeInt32LE(p, 0);
  perms.writeUInt32LE(0xffffffff, 4);
  perms.write("Tadb", 8, "latin1");
  randomBytes(4).copy(perms, 12);
  const permsEnc = aesNoPad(fileKey, perms, "ecb");
  const hex = (b: Buffer) => `<${b.toString("hex")}>`;
  const dict = `<< /Filter /Standard /V 5 /R 6 /Length 256 /CF << /StdCF << /AuthEvent /DocOpen /CFM /AESV3 /Length 32 >> >> /StmF /StdCF /StrF /StdCF /O ${hex(o)} /U ${hex(u)} /OE ${hex(oe)} /UE ${hex(ue)} /P ${p} /Perms ${hex(permsEnc)} /EncryptMetadata true >>`;
  return { fileKey, dict };
}

function encryptStream(fileKey: Buffer, data: Buffer): Buffer {
  const iv = randomBytes(16);
  const cipher = createCipheriv("aes-256-cbc", fileKey, iv);
  return Buffer.concat([iv, cipher.update(data), cipher.final()]);
}

// ── Writer ───────────────────────────────────────────────────────────────────

export function writePdf(pages: readonly PageSpec[], options: WriteOptions = {}): Uint8Array {
  const sec = options.password !== undefined ? security(options.password) : null;
  const objects: Buffer[] = [];
  const add = (body: Buffer | string): number => {
    objects.push(typeof body === "string" ? Buffer.from(body, "latin1") : body);
    return objects.length;
  };
  const stream = (dict: string, data: Buffer): Buffer => {
    const payload = sec ? encryptStream(sec.fileKey, data) : data;
    return Buffer.concat([Buffer.from(`<< ${dict} /Length ${payload.length} >>\nstream\n`, "latin1"), payload, Buffer.from("\nendstream", "latin1")]);
  };
  // Reserve 1 = catalog, 2 = pages, 3/4 = fonts.
  add("");
  add("");
  add("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>");
  add("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>");
  const kids: number[] = [];
  for (const spec of pages) {
    const page = { width: spec.width ?? 595.28, height: spec.height ?? 841.89, ...spec };
    let xobject = "";
    if (page.image) {
      const im = add(
        stream(
          `/Type /XObject /Subtype /Image /Width ${page.image.pixelWidth} /Height ${page.image.pixelHeight} /ColorSpace /${page.image.gray ? "DeviceGray" : "DeviceRGB"} /BitsPerComponent 8 /Filter /DCTDecode`,
          Buffer.from(page.image.jpeg),
        ),
      );
      xobject = ` /XObject << /Im1 ${im} 0 R >>`;
    }
    const content = add(stream("", Buffer.from(contentStream(page), "latin1")));
    kids.push(add(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${fmt(page.width)} ${fmt(page.height)}] /Resources << /Font << /F1 3 0 R /F2 4 0 R >>${xobject} >> /Contents ${content} 0 R >>`));
  }
  objects[0] = Buffer.from("<< /Type /Catalog /Pages 2 0 R >>", "latin1");
  objects[1] = Buffer.from(`<< /Type /Pages /Kids [${kids.map((k) => `${k} 0 R`).join(" ")}] /Count ${kids.length} >>`, "latin1");
  const encryptRef = sec ? add(sec.dict) : null;

  const chunks: Buffer[] = [Buffer.from("%PDF-1.7\n%\xe2\xe3\xcf\xd3\n", "latin1")];
  const offsets: number[] = [];
  let length = chunks[0]?.length ?? 0;
  objects.forEach((body, index) => {
    offsets.push(length);
    const chunk = Buffer.concat([Buffer.from(`${index + 1} 0 obj\n`, "latin1"), body, Buffer.from("\nendobj\n", "latin1")]);
    chunks.push(chunk);
    length += chunk.length;
  });
  const xref = [`xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`, ...offsets.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`)].join("");
  const id = createHash("md5").update(Buffer.concat(chunks)).digest("hex");
  const trailer = `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R${encryptRef ? ` /Encrypt ${encryptRef} 0 R` : ""} /ID [<${id}> <${id}>] >>\nstartxref\n${length}\n%%EOF\n`;
  chunks.push(Buffer.from(xref + trailer, "latin1"));
  return new Uint8Array(Buffer.concat(chunks));
}
