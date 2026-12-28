/**
 * Positioned text from a PDF page, independent of how it was obtained: from
 * the PDF's own text layer (pdf.js) or from local text recognition of a
 * scanned page (tesseract). Everything after this point (lines, columns,
 * tables, summaries) works on this model only, so it is tested without a PDF
 * engine and both sources are read by exactly the same rules.
 *
 * Coordinates are in PDF points with the origin at the TOP-left of the page
 * (y grows downwards), which is how people read a statement.
 */

export interface TextItem {
  readonly text: string;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  /** Recognition confidence 0–100 for OCR words; null for a real text layer. */
  readonly confidence: number | null;
}

export type PageSource = "text" | "ocr";

export interface PageText {
  /** 1-based page number. */
  readonly page: number;
  readonly width: number;
  readonly height: number;
  readonly source: PageSource;
  readonly items: readonly TextItem[];
}

/** A run of items on one line close enough together to be one value. */
export interface Cell {
  readonly text: string;
  readonly x0: number;
  readonly x1: number;
  readonly top: number;
  readonly bottom: number;
  readonly confidence: number | null;
}

export interface Line {
  readonly page: number;
  /** 1-based line number within the page (provenance). */
  readonly index: number;
  readonly top: number;
  readonly bottom: number;
  /** Typical text height on the line. */
  readonly height: number;
  readonly cells: readonly Cell[];
  /** All cell text joined with single spaces. */
  readonly text: string;
}

/** Limits that keep a hostile or huge PDF from exhausting memory or time (OWASP A04/A06). */
export const MAX_PDF_BYTES = 30 * 1024 * 1024;
export const MAX_PDF_PAGES = 100;
export const MAX_OCR_PAGES = 30;
export const MAX_ITEMS_PER_PAGE = 20_000;
export const MAX_ITEM_TEXT = 2_000;
/** Pages with fewer readable characters than this are treated as images. */
export const MIN_TEXT_CHARS_PER_PAGE = 20;
