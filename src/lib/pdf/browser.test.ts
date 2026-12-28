/**
 * The app's PDF reader wiring, with fake modules in place of the vendored
 * pdf.js and text-recognition engine (the real ones run in the e2e tests).
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { pagesOf, nodePdfjs } from "../../../tests/support/pdf";
import { statement } from "../../../tests/synthetic/csv-statements";
import { lloydsStylePdf } from "../../../tests/synthetic/pdf-statements";
import { BROWSER_PDF_ASSETS, createPdfReader, type ModuleLoader } from "./browser";

afterEach(() => {
  vi.useRealTimers();
});

const word = (text: string, x0: number) => ({ text, confidence: 88, bbox: { x0, y0: 10, x1: x0 + 30, y1: 30 } });

function fakeTesseract(blocks: unknown = [{ paragraphs: [{ lines: [{ words: [word("SYNTHETIC", 0), word("BANK", 40)] }] }] }]) {
  const worker = {
    recognize: vi.fn(async () => ({ data: { blocks } })),
    setParameters: vi.fn(async () => undefined),
    terminate: vi.fn(async () => undefined),
  };
  const createWorker = vi.fn(async () => worker);
  return { worker, createWorker, module: { default: { createWorker, OEM: { LSTM_ONLY: 1 } } } };
}

describe("loading the vendored modules", () => {
  it("loads pdf.js from the app's own files once, points its worker at the app's own file, and reads with local assets", async () => {
    const real = await nodePdfjs();
    const runtime = { ...real, GlobalWorkerOptions: { workerSrc: "" } };
    const load = vi.fn<ModuleLoader>(async () => runtime);
    const { reader } = createPdfReader(load);
    const bytes = lloydsStylePdf(statement({ seed: 1, transactionCount: 2 }));
    const result = await reader(bytes, {});
    expect(result.kind).toBe("pages");
    await reader(bytes, {});
    expect(load).toHaveBeenCalledTimes(1);
    expect(load).toHaveBeenCalledWith("/vendor/pdfjs/pdf.min.js");
    expect(runtime.GlobalWorkerOptions.workerSrc).toBe("/vendor/pdfjs/pdf.worker.min.js");
    expect(Object.values(BROWSER_PDF_ASSETS).every((url) => url.startsWith("/vendor/pdfjs/"))).toBe(true);
    // Same text as the Node reader gives.
    expect(result.kind === "pages" ? result.pages[0]?.items.length : 0).toBe((await pagesOf(bytes))[0]?.items.length);
  });

  it("reports a reader that couldn't start, and tries again next time", async () => {
    const load = vi.fn<ModuleLoader>(async () => {
      throw new Error("404");
    });
    const { reader } = createPdfReader(load);
    expect(await reader(new Uint8Array([1]), {})).toEqual({ kind: "unreadable", message: "The PDF reader couldn't start. Reload the app and try again." });
    await reader(new Uint8Array([1]), {});
    expect(load).toHaveBeenCalledTimes(2);
  });
});

describe("local text recognition", () => {
  it("starts the engine on first use with local files only, returns every word, and stops after a quiet minute", async () => {
    vi.useFakeTimers();
    const tesseract = fakeTesseract();
    const load = vi.fn<ModuleLoader>(async () => tesseract.module);
    const { ocr } = createPdfReader(load, 60_000);
    expect(await ocr.recognize("canvas-1")).toEqual([
      { text: "SYNTHETIC", x0: 0, y0: 10, x1: 30, y1: 30, confidence: 88 },
      { text: "BANK", x0: 40, y0: 10, x1: 70, y1: 30, confidence: 88 },
    ]);
    await ocr.recognize("canvas-2");
    expect(load).toHaveBeenCalledWith("/vendor/tesseract/tesseract.esm.min.js");
    expect(tesseract.createWorker).toHaveBeenCalledTimes(1);
    expect(tesseract.createWorker).toHaveBeenCalledWith("eng", 1, expect.objectContaining({ workerBlobURL: false, cacheMethod: "none", workerPath: "/vendor/tesseract/worker.min.js", corePath: "/vendor/tesseract/core", langPath: "/vendor/tesseract/lang" }));
    expect(tesseract.worker.setParameters).toHaveBeenCalledWith({ preserve_interword_spaces: "1" });

    await vi.advanceTimersByTimeAsync(59_000);
    expect(tesseract.worker.terminate).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(2_000);
    expect(tesseract.worker.terminate).toHaveBeenCalledTimes(1);

    // The next scanned page starts a fresh engine.
    await ocr.recognize("canvas-3");
    expect(tesseract.createWorker).toHaveBeenCalledTimes(2);
  });

  it("handles a page with no recognised blocks", async () => {
    const tesseract = fakeTesseract(null);
    const { ocr, stopOcr } = createPdfReader(async () => tesseract.module);
    expect(await ocr.recognize("canvas")).toEqual([]);
    await stopOcr();
    expect(tesseract.worker.terminate).toHaveBeenCalledTimes(1);
  });

  it("retries starting the engine after a failure", async () => {
    const tesseract = fakeTesseract();
    let attempts = 0;
    const { ocr, stopOcr } = createPdfReader(async () => {
      attempts += 1;
      if (attempts === 1) throw new Error("not yet");
      return tesseract.module;
    });
    await expect(ocr.recognize("canvas")).rejects.toThrow("not yet");
    expect(await ocr.recognize("canvas")).toHaveLength(2);
    await stopOcr();
    await stopOcr();
  });
});
