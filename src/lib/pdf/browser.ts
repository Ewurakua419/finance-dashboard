/**
 * PDF reading in the app: pdf.js and the text-recognition engine are loaded
 * at run time from the app's own files under /vendor (copied there at build
 * time by scripts/vendor-assets.mjs), never from the internet. They are only
 * loaded when a PDF is chosen, so the rest of the app stays small.
 *
 * The recognition engine (about 15 MB in memory) is started on the first
 * scanned page and stopped again after a minute without use.
 */
import { extractPdf, type OcrEngine, type OcrWord, type PdfAssets, type PdfjsModule } from "./engine";
import type { PdfReader } from "../ledger/import";

const VENDOR = "/vendor";
const PDFJS_URL = `${VENDOR}/pdfjs/pdf.min.js`;
const TESSERACT_URL = `${VENDOR}/tesseract/tesseract.esm.min.js`;
const OCR_IDLE_MS = 60_000;

export const BROWSER_PDF_ASSETS: PdfAssets = {
  cMapUrl: `${VENDOR}/pdfjs/cmaps/`,
  standardFontDataUrl: `${VENDOR}/pdfjs/standard_fonts/`,
  wasmUrl: `${VENDOR}/pdfjs/wasm/`,
  iccUrl: `${VENDOR}/pdfjs/iccs/`,
};

type PdfjsRuntime = PdfjsModule & { GlobalWorkerOptions: { workerSrc: string } };

interface TesseractWorker {
  recognize(image: unknown, options: object, output: { blocks: boolean }): Promise<{ data: { blocks: { paragraphs: { lines: { words: { text: string; confidence: number; bbox: { x0: number; y0: number; x1: number; y1: number } }[] }[] }[] }[] | null } }>;
  setParameters(params: Record<string, string>): Promise<unknown>;
  terminate(): Promise<unknown>;
}
interface TesseractModule {
  createWorker(lang: string, oem: number, options: Record<string, unknown>): Promise<TesseractWorker>;
  OEM: { LSTM_ONLY: number };
}

/** Loads one of the app's own vendored modules by URL. */
export type ModuleLoader = (url: string) => Promise<unknown>;

/**
 * Build a PDF reader around a module loader. The app passes a dynamic
 * import of its own /vendor files; tests pass fakes.
 */
export function createPdfReader(load: ModuleLoader, idleMs = OCR_IDLE_MS): { reader: PdfReader; ocr: OcrEngine; stopOcr: () => Promise<void> } {
  let pdfjs: Promise<PdfjsRuntime> | null = null;
  let ocrWorker: Promise<TesseractWorker> | null = null;
  let idleTimer: ReturnType<typeof setTimeout> | null = null;

  const loadPdfjs = (): Promise<PdfjsRuntime> => {
    pdfjs ??= (load(PDFJS_URL) as Promise<PdfjsRuntime>).then((mod) => {
      mod.GlobalWorkerOptions.workerSrc = `${VENDOR}/pdfjs/pdf.worker.min.js`;
      return mod;
    });
    // A failed load is retried next time (e.g. after the files finish updating).
    pdfjs.catch(() => {
      pdfjs = null;
    });
    return pdfjs;
  };

  const startOcr = async (): Promise<TesseractWorker> => {
    const tesseract = ((await load(TESSERACT_URL)) as { default: TesseractModule }).default;
    const worker = await tesseract.createWorker("eng", tesseract.OEM.LSTM_ONLY, {
      workerPath: `${VENDOR}/tesseract/worker.min.js`,
      corePath: `${VENDOR}/tesseract/core`,
      langPath: `${VENDOR}/tesseract/lang`,
      // Load the worker from the app's own file (no blob: URL), and don't keep a copy of the language data elsewhere.
      workerBlobURL: false,
      cacheMethod: "none",
      gzip: true,
    });
    await worker.setParameters({ preserve_interword_spaces: "1" });
    return worker;
  };

  const stopOcr = async (): Promise<void> => {
    if (idleTimer) clearTimeout(idleTimer);
    idleTimer = null;
    const current = ocrWorker;
    ocrWorker = null;
    await current?.then((w) => w.terminate()).catch(() => undefined);
  };

  const scheduleStop = () => {
    if (idleTimer) clearTimeout(idleTimer);
    idleTimer = setTimeout(() => void stopOcr(), idleMs);
  };

  const ocr: OcrEngine = {
    async recognize(image: unknown): Promise<OcrWord[]> {
      ocrWorker ??= startOcr();
      ocrWorker.catch(() => {
        ocrWorker = null;
      });
      const worker = await ocrWorker;
      try {
        const { data } = await worker.recognize(image, {}, { blocks: true });
        const words: OcrWord[] = [];
        for (const block of data.blocks ?? []) for (const p of block.paragraphs) for (const l of p.lines) for (const w of l.words) words.push({ text: w.text, ...w.bbox, confidence: w.confidence });
        return words;
      } finally {
        scheduleStop();
      }
    },
  };

  const reader: PdfReader = async (bytes, options) => {
    let mod: PdfjsRuntime;
    try {
      mod = await loadPdfjs();
    } catch {
      return { kind: "unreadable", message: "The PDF reader couldn't start. Reload the app and try again." };
    }
    return extractPdf(mod, bytes, { ...options, assets: BROWSER_PDF_ASSETS, ocr: async () => ocr });
  };

  return { reader, ocr, stopOcr };
}

// The one line that needs a real browser; the e2e PDF tests cover it.
/* v8 ignore start */
const vendorImport: ModuleLoader = (url) => import(/* webpackIgnore: true */ /* turbopackIgnore: true */ url);
/* v8 ignore stop */

/** The app's PDF reader: pdf.js from /vendor with local text recognition for scanned pages. */
export const browserPdfReader: PdfReader = createPdfReader(vendorImport).reader;
