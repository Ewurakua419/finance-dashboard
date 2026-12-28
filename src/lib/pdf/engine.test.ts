/**
 * PDF text extraction. Real pdf.js (Node build) for real files: text, rotated
 * margin text, AES-256 passwords, damaged files and local text recognition of
 * a scanned page. A small fake pdf.js covers limits and failures that would be
 * impractical to produce as real files (100+ pages, 20,000 items, hangs).
 */
import { describe, expect, it, vi } from "vitest";
import { extractNode, nodeOcr, pagesOf } from "../../../tests/support/pdf";
import { statement } from "../../../tests/synthetic/csv-statements";
import { lloydsStylePages, lloydsStylePdf, scannedPdf } from "../../../tests/synthetic/pdf-statements";
import { writePdf } from "../../../tests/synthetic/pdf-writer";
import { extractPdf, type OcrEngine, type PdfjsModule } from "./engine";
import { MAX_ITEMS_PER_PAGE, MAX_OCR_PAGES, MAX_PDF_BYTES, MAX_PDF_PAGES } from "./model";
import { readPdfStatement } from "./statement";

describe("real PDFs through pdf.js", () => {
  it("returns positioned text per page, top-left origin, and skips sideways margin text", async () => {
    const pages = await pagesOf(lloydsStylePdf(statement({ seed: 41, transactionCount: 3 })));
    expect(pages).toHaveLength(1);
    const page = pages[0];
    expect(page).toMatchObject({ page: 1, source: "text" });
    expect(page?.width).toBeCloseTo(595.28, 1);
    const bank = page?.items.find((i) => i.text === "Lloyds Bank");
    expect(bank?.y).toBeGreaterThan(30);
    expect(bank?.y).toBeLessThan(50);
    expect(bank?.confidence).toBeNull();
    expect(page?.items.some((i) => i.text.includes("SYNTHETIC0001"))).toBe(false);
  });

  it("asks for the password of an AES-256 PDF, says when it is wrong, and opens with the right one", async () => {
    const bytes = lloydsStylePdf(statement({ seed: 42, transactionCount: 3 }), {}, { password: "SYNTHETIC-pass" });
    expect(await extractNode(bytes)).toEqual({ kind: "needs-password", incorrect: false });
    expect(await extractNode(bytes, { password: "wrong" })).toEqual({ kind: "needs-password", incorrect: true });
    const opened = await extractNode(bytes, { password: "SYNTHETIC-pass" });
    expect(opened.kind).toBe("pages");
  });

  it("reports damaged and fake PDFs plainly", async () => {
    const good = lloydsStylePdf(statement({ seed: 43, transactionCount: 3 }));
    expect(await extractNode(new TextEncoder().encode("%PDF-1.7\nnot really a pdf"))).toMatchObject({ kind: "unreadable", message: expect.stringMatching(/damaged or isn't a real PDF/) });
    expect(await extractNode(good.slice(0, 200))).toMatchObject({ kind: "unreadable" });
  });

  it("does not hand its own buffer to pdf.js (the caller's bytes stay usable)", async () => {
    const bytes = lloydsStylePdf(statement({ seed: 44, transactionCount: 3 }));
    await extractNode(bytes);
    expect(bytes.byteLength).toBeGreaterThan(0);
    expect((await extractNode(bytes)).kind).toBe("pages");
  });

  it("refuses an oversized file before parsing it", async () => {
    expect(await extractNode(new Uint8Array(MAX_PDF_BYTES + 1))).toEqual({ kind: "unreadable", message: "The PDF is larger than 30 MB." });
  });

  it("reports an image-only PDF as unreadable when text recognition is off", async () => {
    const scanned = await scannedPdf(lloydsStylePages(statement({ seed: 45, transactionCount: 2 })), 50);
    expect(await extractNode(scanned)).toMatchObject({ kind: "unreadable", message: expect.stringMatching(/may be a scanned image/) });
  });

  it(
    "reads a scanned page with local text recognition and the reader trusts only confident words",
    async () => {
      const s = statement({ seed: 46, transactionCount: 6 });
      const scanned = await scannedPdf(lloydsStylePages(s));
      const engine = await nodeOcr();
      const progress: string[] = [];
      try {
        const result = await extractNode(scanned, { ocr: async () => engine, onProgress: (m) => progress.push(m) });
        if (result.kind !== "pages") throw new Error(result.kind);
        expect(result.pages[0]?.source).toBe("ocr");
        expect(result.pages[0]?.items.every((i) => i.confidence !== null && i.confidence >= 0 && i.confidence <= 100)).toBe(true);
        expect(progress).toContain("Recognising text on scanned page 1 of 1 (on this computer)");
        const outcome = readPdfStatement(result.pages, { layouts: [] });
        if (outcome.kind !== "parsed") throw new Error(outcome.kind);
        expect(outcome.parsed.rows.map((r) => [r.date, r.amount])).toEqual(s.transactions.map((t) => [t.date, t.moneyIn ? t.moneyIn.minor : -(t.moneyOut?.minor ?? 0)]));
        expect(outcome.parsed.pdf).toMatchObject({ ocrPages: 1 });
        expect(outcome.parsed.pdf?.ocrConfidence).toBeGreaterThan(60);
      } finally {
        await engine.terminate();
      }
    },
    90_000,
  );
});

// ── A fake pdf.js for limits and failures ──────────────────────────────────

interface FakePage {
  items?: unknown[];
  fail?: boolean;
}

/** 2-D affine matrix product, as pdf.js Util.transform. */
function multiply(m1: readonly number[], m2: readonly number[]): number[] {
  const [a1 = 0, b1 = 0, c1 = 0, d1 = 0, e1 = 0, f1 = 0] = m1;
  const [a2 = 0, b2 = 0, c2 = 0, d2 = 0, e2 = 0, f2 = 0] = m2;
  return [a1 * a2 + c1 * b2, b1 * a2 + d1 * b2, a1 * c2 + c1 * d2, b1 * c2 + d1 * d2, a1 * e2 + c1 * f2 + e1, b1 * e2 + d1 * f2 + f1];
}

function fakePdfjs(pages: FakePage[] | { numPages: number }, load: "ok" | "hang" | "fail" = "ok"): { pdfjs: PdfjsModule; destroyed: () => number; rendered: () => number } {
  let destroyed = 0;
  let rendered = 0;
  const list: FakePage[] = Array.isArray(pages) ? pages : Array.from({ length: pages.numPages }, () => ({ items: [] }));
  const doc = {
    numPages: Array.isArray(pages) ? pages.length : pages.numPages,
    canvasFactory: { create: (w: number, h: number) => ({ canvas: { w, h }, context: { fillStyle: "", fillRect: () => undefined } }), destroy: () => undefined },
    getPage: (n: number) => {
      const spec = list[n - 1] ?? {};
      if (spec.fail) return Promise.reject(new Error("bad page"));
      return Promise.resolve({
        getViewport: ({ scale }: { scale: number }) => ({ width: 600 * scale, height: 800 * scale, transform: [scale, 0, 0, -scale, 0, 800 * scale] }),
        getTextContent: () => Promise.resolve({ items: spec.items ?? [] }),
        render: () => {
          rendered += 1;
          return { promise: Promise.resolve() };
        },
        cleanup: () => undefined,
      });
    },
  };
  const promise = load === "ok" ? Promise.resolve(doc) : load === "fail" ? Promise.reject(new Error("Invalid PDF structure")) : new Promise(() => undefined);
  promise.catch(() => undefined);
  const pdfjs = {
    getDocument: () => ({
      promise,
      destroy: () => {
        destroyed += 1;
        return Promise.resolve();
      },
    }),
    Util: { transform: multiply },
  } as unknown as PdfjsModule;
  return { pdfjs, destroyed: () => destroyed, rendered: () => rendered };
}

const text = (str: string, x = 50, y = 700, size = 10) => ({ str, transform: [size, 0, 0, size, x, y], width: str.length * 5, height: size });
const BYTES = new Uint8Array([37, 80, 68, 70]);

describe("limits and failures", () => {
  it("refuses documents with more than the page limit", async () => {
    const { pdfjs, destroyed } = fakePdfjs({ numPages: MAX_PDF_PAGES + 1 });
    expect(await extractPdf(pdfjs, BYTES)).toMatchObject({ kind: "unreadable", message: expect.stringMatching(/101 pages/) });
    expect(destroyed()).toBe(1);
  });

  it("caps items per page, strips control and direction-override characters, and drops empty or zero-size text", async () => {
    const many = Array.from({ length: MAX_ITEMS_PER_PAGE + 50 }, (_, i) => text(`W${i}`));
    const { pdfjs } = fakePdfjs([{ items: [text("SYN\u202eTHETIC\u0007 BANK"), text("   "), { notText: true }, { ...text("zero"), transform: [0, 0, 0, 0, 1, 1], height: 0 }, ...many] }]);
    const result = await extractPdf(pdfjs, BYTES);
    if (result.kind !== "pages") throw new Error(result.kind);
    const items = result.pages[0]?.items ?? [];
    expect(items).toHaveLength(MAX_ITEMS_PER_PAGE);
    expect(items[0]?.text).toBe("SYNTHETIC BANK");
    expect(items.some((i) => i.text === "zero")).toBe(false);
  });

  it("stops a file that hangs while opening", async () => {
    const { pdfjs, destroyed } = fakePdfjs([], "hang");
    expect(await extractPdf(pdfjs, BYTES, { timeoutMs: 20 })).toMatchObject({ kind: "unreadable", message: expect.stringMatching(/took too long/) });
    expect(destroyed()).toBeGreaterThanOrEqual(1);
  });

  it("reports a page that fails mid-document without throwing", async () => {
    const { pdfjs, destroyed } = fakePdfjs([{ items: [text("SYNTHETIC page one text here")] }, { fail: true }]);
    expect(await extractPdf(pdfjs, BYTES)).toMatchObject({ kind: "unreadable", message: expect.stringMatching(/Part of this PDF is damaged/) });
    expect(destroyed()).toBe(1);
  });

  it("recognises at most the OCR page limit, creating the engine once and only when needed", async () => {
    const pages = Array.from({ length: MAX_OCR_PAGES + 2 }, () => ({ items: [] }));
    const { pdfjs, rendered } = fakePdfjs(pages);
    const recognize = vi.fn(async () => [
      { text: "SYNTHETIC", x0: 100, y0: 100, x1: 400, y1: 140, confidence: 91.6 },
      { text: "", x0: 0, y0: 0, x1: 1, y1: 1, confidence: 99 },
      { text: "bad-box", x0: 10, y0: 10, x1: 5, y1: 20, confidence: 99 },
    ]);
    const factory = vi.fn(async (): Promise<OcrEngine> => ({ recognize }));
    const result = await extractPdf(pdfjs, BYTES, { ocr: factory });
    if (result.kind !== "pages") throw new Error(result.kind);
    expect(factory).toHaveBeenCalledTimes(1);
    expect(rendered()).toBe(MAX_OCR_PAGES);
    expect(result.pages.filter((p) => p.source === "ocr")).toHaveLength(MAX_OCR_PAGES);
    const word = result.pages[0]?.items[0];
    // Scale: min(4, 2480/600) = 4, so pixel boxes divide by 4; confidence is rounded and clamped.
    expect(word).toEqual({ text: "SYNTHETIC", x: 25, y: 25, width: 75, height: 10, confidence: 92 });
    expect(result.pages[0]?.items).toHaveLength(1);
  });

  it("says when even text recognition found nothing", async () => {
    const { pdfjs } = fakePdfjs([{ items: [] }]);
    const result = await extractPdf(pdfjs, BYTES, { ocr: async () => ({ recognize: async () => [] }) });
    expect(result).toMatchObject({ kind: "unreadable", message: expect.stringMatching(/even with text recognition/) });
  });

  it("reports a structurally invalid file as damaged", async () => {
    const { pdfjs } = fakePdfjs([], "fail");
    expect(await extractPdf(pdfjs, BYTES)).toMatchObject({ kind: "unreadable", message: expect.stringMatching(/damaged or isn't a real PDF/) });
  });

  it("works on a minimal real PDF with one line of text", async () => {
    const bytes = writePdf([{ runs: [{ x: 40, y: 60, text: "SYNTHETIC one line of statement text" }] }]);
    const pages = await pagesOf(bytes);
    expect(pages[0]?.items.map((i) => i.text).join(" ")).toContain("SYNTHETIC one line");
  });
});
