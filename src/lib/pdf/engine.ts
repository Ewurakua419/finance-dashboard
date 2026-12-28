/**
 * PDF text extraction with pdf.js, plus local text recognition for pages
 * that are images (PRD §4.1 "handle image-only/scanned PDFs via local bundled
 * OCR … password-protected statements may be opened with a locally entered
 * password … never store it").
 *
 * The pdf.js module and the OCR engine are passed in, so the same code runs
 * in the app (files bundled under /vendor, loaded at run time) and in tests
 * (the npm packages in Node). Nothing here touches the network: the caller
 * gives local asset locations, and the app's Content Security Policy blocks
 * every other origin.
 *
 * Hardening (OWASP A04/A06/A08): size, page, item and OCR-page limits; a
 * time limit per file; PDF scripting, XFA forms and font loading are off; the
 * password is used once for this file and never kept.
 */
import type * as Pdfjs from "pdfjs-dist";
import {
  MAX_ITEM_TEXT,
  MAX_ITEMS_PER_PAGE,
  MAX_OCR_PAGES,
  MAX_PDF_BYTES,
  MAX_PDF_PAGES,
  MIN_TEXT_CHARS_PER_PAGE,
  type PageText,
  type TextItem,
} from "./model";

export type PdfjsModule = Pick<typeof Pdfjs, "getDocument" | "Util">;

/** A recognised word in image pixels. */
export interface OcrWord {
  readonly text: string;
  readonly x0: number;
  readonly y0: number;
  readonly x1: number;
  readonly y1: number;
  readonly confidence: number;
}

/** Local text recognition. `image` is the canvas pdf.js rendered the page into. */
export interface OcrEngine {
  recognize(image: unknown): Promise<OcrWord[]>;
}

export interface PdfAssets {
  readonly cMapUrl: string;
  readonly standardFontDataUrl: string;
  readonly wasmUrl: string;
  readonly iccUrl: string;
}

export interface ExtractOptions {
  readonly password?: string | undefined;
  /** Returns the OCR engine, created only when a page needs it. Null: no OCR. */
  readonly ocr?: (() => Promise<OcrEngine>) | null;
  readonly assets?: PdfAssets;
  readonly onProgress?: (message: string) => void;
  /** Milliseconds allowed for the whole file (default 3 minutes). */
  readonly timeoutMs?: number;
}

export type ExtractResult =
  | { readonly kind: "pages"; readonly pages: PageText[] }
  | { readonly kind: "needs-password"; readonly incorrect: boolean }
  | { readonly kind: "unreadable"; readonly message: string };

const CONTROL = /[\u0000-\u0008\u000b-\u001f\u007f\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g;

class TimeoutError extends Error {}

function withTimeout<T>(promise: Promise<T>, ms: number, onTimeout: () => void): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      onTimeout();
      reject(new TimeoutError("timeout"));
    }, ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error: unknown) => {
        clearTimeout(timer);
        reject(error instanceof Error ? error : new Error(String(error)));
      },
    );
  });
}

type TextContentItem = { str: string; transform: number[]; width: number; height: number };

function pageItems(pdfjs: PdfjsModule, viewport: { transform: number[] }, items: readonly unknown[]): TextItem[] {
  const out: TextItem[] = [];
  for (const raw of items) {
    if (out.length >= MAX_ITEMS_PER_PAGE) break;
    if (typeof raw !== "object" || raw === null || !("str" in raw)) continue;
    const item = raw as TextContentItem;
    const text = item.str.replace(CONTROL, "").slice(0, MAX_ITEM_TEXT);
    if (text.trim() === "") continue;
    const tx = pdfjs.Util.transform(viewport.transform, item.transform) as number[];
    const [a = 0, b = 0, c = 0, d = 0, e = 0, f = 0] = tx;
    // Sideways margin text is not part of a statement's rows.
    if (Math.abs(b) > Math.abs(a) * 0.1 || Math.abs(c) > Math.abs(d) * 0.1) continue;
    const size = Math.hypot(c, d) || Math.abs(d) || item.height;
    if (!(size > 0)) continue;
    out.push({ text, x: e, y: f - size * 0.8, width: Math.abs(item.width) || text.length * size * 0.5, height: size, confidence: null });
  }
  return out;
}

const READABLE = /[\p{L}\p{N}]/gu;
const readableChars = (items: readonly TextItem[]) => items.reduce((n, i) => n + (i.text.match(READABLE)?.length ?? 0), 0);

/** Extract positioned text from every page; recognise image-only pages locally. */
export async function extractPdf(pdfjs: PdfjsModule, bytes: Uint8Array, options: ExtractOptions = {}): Promise<ExtractResult> {
  if (bytes.length > MAX_PDF_BYTES) return { kind: "unreadable", message: `The PDF is larger than ${MAX_PDF_BYTES / 1024 / 1024} MB.` };
  const task = pdfjs.getDocument({
    // pdf.js takes ownership of the buffer it is given, so give it a copy.
    data: bytes.slice(),
    password: options.password ?? "",
    disableFontFace: true,
    useSystemFonts: false,
    enableXfa: false,
    stopAtErrors: false,
    verbosity: 0,
    cMapPacked: true,
    ...(options.assets ?? {}),
  } as Parameters<PdfjsModule["getDocument"]>[0]);
  const timeoutMs = options.timeoutMs ?? 180_000;
  let doc: Awaited<typeof task.promise> | null = null;
  try {
    doc = await withTimeout(task.promise, timeoutMs, () => void task.destroy());
  } catch (error) {
    if (error instanceof Error && error.name === "PasswordException") {
      const code = (error as Error & { code?: number }).code;
      return { kind: "needs-password", incorrect: code === 2 };
    }
    if (error instanceof TimeoutError) return { kind: "unreadable", message: "Reading this PDF took too long, so it was stopped. It may be damaged or unusually complex." };
    return { kind: "unreadable", message: "This PDF is damaged or isn't a real PDF, so it can't be read. Download the statement from your bank again." };
  }
  const started = Date.now();
  try {
    if (doc.numPages > MAX_PDF_PAGES) return { kind: "unreadable", message: `This PDF has ${doc.numPages} pages; statements of up to ${MAX_PDF_PAGES} pages can be read. Download a shorter period.` };
    const pages: PageText[] = [];
    let ocr: OcrEngine | null = null;
    let ocrPages = 0;
    for (let number = 1; number <= doc.numPages; number++) {
      if (Date.now() - started > timeoutMs) return { kind: "unreadable", message: "Reading this PDF took too long, so it was stopped." };
      options.onProgress?.(`Reading page ${number} of ${doc.numPages}`);
      const page = await doc.getPage(number);
      const viewport = page.getViewport({ scale: 1 });
      const content = await page.getTextContent();
      let items = pageItems(pdfjs, viewport, content.items);
      let source: PageText["source"] = "text";
      if (readableChars(items) < MIN_TEXT_CHARS_PER_PAGE && options.ocr && ocrPages < MAX_OCR_PAGES) {
        options.onProgress?.(`Recognising text on scanned page ${number} of ${doc.numPages} (on this computer)`);
        ocr ??= await options.ocr();
        const scale = Math.min(4, 2480 / Math.max(viewport.width, 1));
        const scaled = page.getViewport({ scale });
        const factory = doc.canvasFactory as { create(w: number, h: number): { canvas: unknown; context: unknown }; destroy(x: unknown): void };
        const target = factory.create(Math.ceil(scaled.width), Math.ceil(scaled.height));
        const ctx = target.context as { fillStyle: string; fillRect(x: number, y: number, w: number, h: number): void };
        ctx.fillStyle = "#ffffff";
        ctx.fillRect(0, 0, Math.ceil(scaled.width), Math.ceil(scaled.height));
        await page.render({ canvas: target.canvas, canvasContext: target.context, viewport: scaled } as unknown as Parameters<typeof page.render>[0]).promise;
        const words = await ocr.recognize(target.canvas);
        factory.destroy(target);
        items = words
          .filter((w) => w.text.trim() !== "" && w.x1 > w.x0 && w.y1 > w.y0)
          .slice(0, MAX_ITEMS_PER_PAGE)
          .map((w) => ({
            text: w.text.replace(CONTROL, "").slice(0, MAX_ITEM_TEXT),
            x: w.x0 / scale,
            y: w.y0 / scale,
            width: (w.x1 - w.x0) / scale,
            height: (w.y1 - w.y0) / scale,
            confidence: Math.max(0, Math.min(100, Math.round(w.confidence))),
          }));
        source = "ocr";
        ocrPages += 1;
      }
      pages.push({ page: number, width: viewport.width, height: viewport.height, source, items });
      page.cleanup();
    }
    const anyText = pages.some((p) => readableChars(p.items) > 0);
    if (!anyText) {
      return {
        kind: "unreadable",
        message: options.ocr
          ? "We could not read any text from this PDF, even with text recognition. It may be a poor-quality scan. Use a readable bank PDF or the blank statement-data template."
          : "We could not read text from this PDF. It may be a scanned image. Use a readable bank PDF or the blank statement-data template.",
      };
    }
    return { kind: "pages", pages };
  } catch (error) {
    if (error instanceof TimeoutError) return { kind: "unreadable", message: "Reading this PDF took too long, so it was stopped." };
    return { kind: "unreadable", message: "Part of this PDF is damaged, so it couldn't be read. Download the statement from your bank again." };
  } finally {
    await task.destroy().catch(() => undefined);
  }
}
