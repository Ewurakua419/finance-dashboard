/**
 * Test helpers: the real pdf.js (Node build) and, for scanned pages, the real
 * tesseract.js engine with the bundled English data, both from node_modules.
 */
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { extractPdf, type ExtractOptions, type OcrEngine, type OcrWord, type PdfjsModule } from "@/lib/pdf/engine";
import type { PageText } from "@/lib/pdf/model";
import { buildPdfLayout, headerSignature, type PdfPreview } from "@/lib/pdf";
import type { PdfReader } from "@/lib/ledger";
import type { PdfColumnRole, PdfLayout } from "@/lib/workspace";

const require = createRequire(import.meta.url);
const PDFJS_DIR = dirname(require.resolve("pdfjs-dist/package.json"));

let pdfjsPromise: Promise<PdfjsModule> | null = null;
export function nodePdfjs(): Promise<PdfjsModule> {
  pdfjsPromise ??= import("pdfjs-dist/legacy/build/pdf.mjs") as unknown as Promise<PdfjsModule>;
  return pdfjsPromise;
}

export const NODE_PDF_ASSETS = {
  cMapUrl: join(PDFJS_DIR, "cmaps") + "/",
  standardFontDataUrl: join(PDFJS_DIR, "standard_fonts") + "/",
  wasmUrl: join(PDFJS_DIR, "wasm") + "/",
  iccUrl: join(PDFJS_DIR, "iccs") + "/",
};

/** Real tesseract.js in Node, reading the canvas pdf.js rendered into. */
export async function nodeOcr(): Promise<OcrEngine & { terminate(): Promise<void> }> {
  const { createWorker, OEM } = await import("tesseract.js");
  const langPath = join(dirname(require.resolve("@tesseract.js-data/eng/package.json")), "4.0.0_best_int");
  const worker = await createWorker("eng", OEM.LSTM_ONLY, { langPath, cacheMethod: "none", gzip: true });
  await worker.setParameters({ preserve_interword_spaces: "1" });
  return {
    async recognize(image: unknown): Promise<OcrWord[]> {
      const png = (image as { toBuffer(type: string): Buffer }).toBuffer("image/png");
      const { data } = await worker.recognize(png, {}, { blocks: true });
      const words: OcrWord[] = [];
      for (const block of data.blocks ?? []) for (const p of block.paragraphs) for (const l of p.lines) for (const w of l.words) words.push({ text: w.text, ...w.bbox, confidence: w.confidence });
      return words;
    },
    terminate: async () => {
      await worker.terminate();
    },
  };
}

export async function extractNode(bytes: Uint8Array, options: Omit<ExtractOptions, "assets"> = {}) {
  return extractPdf(await nodePdfjs(), bytes, { ...options, assets: NODE_PDF_ASSETS });
}

export async function pagesOf(bytes: Uint8Array, options: Omit<ExtractOptions, "assets"> = {}): Promise<PageText[]> {
  const result = await extractNode(bytes, options);
  if (result.kind !== "pages") throw new Error(`expected pages, got ${JSON.stringify(result)}`);
  return result.pages;
}

/** A PdfReader for readStatementFile backed by the Node pdf.js build. */
export const nodePdfReader: PdfReader = (bytes, options) => extractNode(bytes, options);

/**
 * Do what the owner does on the correction screen: accept the suggested
 * column roles (or override some by band index) and the suggested heading row.
 */
export function layoutFromPreview(
  preview: PdfPreview,
  options: { name?: string; provider?: string | null; roles?: Readonly<Record<number, PdfColumnRole>>; headingKey?: string | null; kind?: "deposit" | "card" } = {},
  now?: Date,
): PdfLayout {
  const headingKey = options.headingKey === undefined ? preview.headingKey : options.headingKey;
  const heading = preview.lines.find((l) => l.key === headingKey) ?? null;
  return buildPdfLayout(
    {
      name: options.name ?? "SYNTHETIC layout",
      provider: options.provider ?? null,
      headerSignature: heading ? headerSignature(heading.cells) : "",
      bands: preview.bands.map((b, i) => ({ from: b.from, to: b.to, role: options.roles?.[i] ?? b.suggested })),
      kind: options.kind ?? preview.suggestedKind,
      amountSign: "positive-in",
      dateOrder: "dmy",
      decimalSeparator: preview.decimalSeparator,
    },
    now,
  );
}
