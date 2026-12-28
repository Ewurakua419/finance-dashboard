/**
 * Owner-corrected PDF layouts (PRD §4.1 "configurable/adaptive local layouts",
 * §4.2 "reusable institution/layout profiles … retained when corrected").
 *
 * When a statement's columns aren't recognised (or are read wrongly), the
 * owner assigns each column band once. The layout is saved in the encrypted
 * workspace and recognised next time by its heading line (or, for a statement
 * without headings, by the bank's name), and is then used instead of the
 * automatic heading detection.
 */
import { newId } from "../ids";
import { appendAudit } from "../workspace";
import {
  MAX_PDF_LAYOUT_COLUMNS,
  MAX_PDF_LAYOUTS,
  NICKNAME_MAX_LENGTH,
  PDF_COLUMN_ROLES,
  type CsvAmountSign,
  type CsvDateOrder,
  type PdfColumnRole,
  type PdfLayout,
  type PdfLayoutColumn,
  type WorkspaceDocument,
} from "../workspace/schema";
import { ChangeError } from "../ledger/errors";
import { cleanText } from "../ledger/values";
import type { Line, PageText } from "./model";
import { headerSignature, type Column, type TableColumns } from "./table";
import { isAmountText, readPartialDate } from "./tokens";
import { headerRole } from "./vocabulary";

export const PDF_ROLE_LABELS: Record<PdfColumnRole, string> = {
  date: "Date",
  postedDate: "Posted / received date",
  description: "Description",
  typeCode: "Payment type code",
  moneyIn: "Money in",
  moneyOut: "Money out",
  amount: "Amount (one column)",
  balance: "Balance",
  ignore: "Not used",
};

// ── Preview for the correction screen ───────────────────────────────────────

export interface PreviewCell {
  readonly text: string;
  /** Position in ten-thousandths of the page width. */
  readonly from: number;
  readonly to: number;
}

export interface PreviewLine {
  readonly key: string;
  readonly page: number;
  readonly line: number;
  readonly cells: readonly PreviewCell[];
  readonly kind: "heading" | "row" | "other";
}

export interface PreviewBand {
  readonly from: number;
  readonly to: number;
  readonly samples: readonly string[];
  readonly suggested: PdfColumnRole;
}

export interface PdfPreview {
  readonly lines: readonly PreviewLine[];
  readonly bands: readonly PreviewBand[];
  /** Key of the line that looks most like column headings, if any. */
  readonly headingKey: string | null;
  readonly decimalSeparator: "." | ",";
  readonly suggestedKind: "deposit" | "card";
}

function headingAboveFirstRow(preview: readonly PreviewLine[], decimal: "." | ",", order: CsvDateOrder): string | null {
  const first = preview.findIndex((l) => l.kind === "row" && l.cells.some((c) => readPartialDate(c.text, order) !== null));
  if (first <= 0) return null;
  const firstRow = preview[first];
  const above = preview[first - 1];
  if (!firstRow || !above || above.page !== firstRow.page || above.cells.length < 2) return null;
  const looksLikeData = above.cells.some((c) => isAmountText(c.text, decimal) || readPartialDate(c.text, order) !== null || /\d{3,}/.test(c.text));
  return looksLikeData ? null : above.key;
}

const toUnits = (x: number, width: number) => Math.max(0, Math.min(10_000, Math.round((x / Math.max(width, 1)) * 10_000)));

/** Build the correction-screen preview: candidate rows and the column bands they form. */
export function buildPreview(pages: readonly PageText[], lines: readonly Line[], decimal: "." | ",", order: CsvDateOrder, suggestedKind: "deposit" | "card"): PdfPreview {
  const widths = new Map(pages.map((p) => [p.page, p.width]));
  const isRow = (line: Line) => line.cells.some((c) => isAmountText(c.text, decimal)) && line.cells.length >= 2;
  const roleCount = (line: Line) => line.cells.filter((c) => headerRole(c.text) !== null).length;
  let headingKey: string | null = null;
  let bestHeading = 1;
  const preview: PreviewLine[] = [];
  for (const line of lines) {
    const width = widths.get(line.page) ?? 595;
    const roles = roleCount(line);
    const kind: PreviewLine["kind"] = isRow(line) ? "row" : roles >= 2 ? "heading" : "other";
    const key = `${line.page}:${line.index}`;
    if (kind === "heading" && roles > bestHeading) {
      bestHeading = roles;
      headingKey = key;
    }
    preview.push({ key, page: line.page, line: line.index, kind, cells: line.cells.map((c) => ({ text: c.text, from: toUnits(c.x0, width), to: toUnits(c.x1, width) })) });
  }
  // Headings in words the app doesn't know (another language, unusual wording): suggest the
  // multi-cell line just above the first transaction row, provided it holds no amounts or dates.
  if (headingKey === null) headingKey = headingAboveFirstRow(preview, decimal, order);
  // Bands: overlapping cell intervals of row lines, merged left to right.
  const intervals = preview
    .filter((l) => l.kind === "row")
    .flatMap((l) => l.cells)
    .filter((c) => c.to - c.from < 5_000)
    .sort((a, b) => a.from - b.from);
  const bands: { from: number; to: number; samples: string[] }[] = [];
  for (const cell of intervals) {
    const band = bands.find((b) => cell.from < b.to && b.from < cell.to);
    if (band) {
      band.from = Math.min(band.from, cell.from);
      band.to = Math.max(band.to, cell.to);
      if (band.samples.length < 4 && !band.samples.includes(cell.text)) band.samples.push(cell.text);
    } else {
      bands.push({ from: cell.from, to: cell.to, samples: [cell.text] });
    }
  }
  bands.sort((a, b) => a.from - b.from);
  // Merge bands that ended up overlapping after growth.
  const merged: typeof bands = [];
  for (const band of bands) {
    const last = merged.at(-1);
    if (last && band.from < last.to) {
      last.to = Math.max(last.to, band.to);
      last.samples.push(...band.samples.filter((s) => !last.samples.includes(s)).slice(0, 4 - last.samples.length));
    } else merged.push({ ...band, samples: [...band.samples] });
  }
  const amountBands = merged.filter((b) => b.samples.filter((s) => isAmountText(s, decimal)).length > b.samples.length / 2);
  const suggestions = merged.map((band): PreviewBand => {
    const dates = band.samples.filter((s) => readPartialDate(s, order)).length;
    const amounts = band.samples.filter((s) => isAmountText(s, decimal)).length;
    let suggested: PdfColumnRole = "description";
    if (dates > band.samples.length / 2) suggested = "date";
    else if (amounts > band.samples.length / 2) {
      const i = amountBands.indexOf(band);
      suggested = amountBands.length === 1 ? "amount" : amountBands.length === 2 ? (i === 0 ? "amount" : "balance") : i === amountBands.length - 1 ? "balance" : i === 0 ? "moneyOut" : "moneyIn";
    } else if (band.samples.every((s) => /^[A-Z)]{2,4}$/.test(s))) suggested = "typeCode";
    return { from: band.from, to: band.to, samples: band.samples, suggested };
  });
  // Only one date and one description suggestion; later ones become "not used".
  const seen = new Set<PdfColumnRole>();
  const bandsOut = suggestions.map((b) => {
    if (b.suggested !== "ignore" && seen.has(b.suggested)) return { ...b, suggested: b.suggested === "date" ? ("postedDate" as const) : ("ignore" as const) };
    seen.add(b.suggested);
    return b;
  });
  return { lines: preview.slice(0, 400), bands: bandsOut, headingKey, decimalSeparator: decimal, suggestedKind };
}

// ── Building and saving a layout ────────────────────────────────────────────

export interface PdfLayoutInput {
  readonly name: string;
  readonly provider: string | null;
  /** Normalised text of the heading line the owner picked, or "" for none. */
  readonly headerSignature: string;
  readonly bands: readonly { readonly from: number; readonly to: number; readonly role: PdfColumnRole }[];
  readonly kind: "deposit" | "card";
  readonly amountSign: CsvAmountSign;
  readonly dateOrder: CsvDateOrder;
  readonly decimalSeparator: "." | ",";
}

/** Widen each used band to the midpoint of its neighbours, so values of other widths still land inside. */
export function bandsToColumns(bands: PdfLayoutInput["bands"]): PdfLayoutColumn[] {
  const sorted = [...bands].sort((a, b) => a.from - b.from);
  const columns: PdfLayoutColumn[] = [];
  for (let i = 0; i < sorted.length; i++) {
    const band = sorted[i] as PdfLayoutInput["bands"][number];
    const previous = sorted[i - 1];
    const next = sorted[i + 1];
    const from = previous ? Math.round((previous.to + band.from) / 2) : 0;
    const to = next ? Math.round((band.to + next.from) / 2) : 10_000;
    columns.push({ role: band.role, from, to: Math.max(to, from + 1) });
  }
  return columns;
}

export function buildPdfLayout(input: PdfLayoutInput, now: Date = new Date()): PdfLayout {
  const name = cleanText(input.name, NICKNAME_MAX_LENGTH + 1);
  if (name === "" || name.length > NICKNAME_MAX_LENGTH) throw new ChangeError("Give the layout a name of up to 80 characters, for example the bank and account type.");
  if (input.bands.length === 0 || input.bands.length > MAX_PDF_LAYOUT_COLUMNS) throw new ChangeError(`Use 1 to ${MAX_PDF_LAYOUT_COLUMNS} columns.`);
  for (const band of input.bands) {
    if (!PDF_COLUMN_ROLES.includes(band.role)) throw new ChangeError("Choose what each column holds.");
  }
  const roles = input.bands.map((b) => b.role).filter((r) => r !== "ignore");
  if (new Set(roles).size !== roles.length) throw new ChangeError("Each kind of column can be chosen once. Two columns have the same choice.");
  if (!roles.includes("date")) throw new ChangeError("Choose which column holds the date.");
  if (!roles.includes("description")) throw new ChangeError("Choose which column holds the description.");
  const hasAmount = roles.includes("amount");
  const hasInOut = roles.includes("moneyIn") || roles.includes("moneyOut");
  if (!hasAmount && !hasInOut) throw new ChangeError("Choose the amount column, or the Money in and Money out columns.");
  if (hasAmount && hasInOut) throw new ChangeError("Choose either one Amount column or Money in / Money out columns, not both.");
  if (input.headerSignature === "" && !input.provider) {
    throw new ChangeError("This statement has no heading row and its bank wasn't recognised, so the layout couldn't be recognised next time. Pick the heading row.");
  }
  return {
    id: newId("pdfLayout"),
    name,
    provider: input.provider,
    headerSignature: input.headerSignature.slice(0, 400),
    columns: bandsToColumns(input.bands),
    kind: input.kind,
    amountSign: input.amountSign,
    dateOrder: input.dateOrder,
    decimalSeparator: input.decimalSeparator,
    createdAt: now.toISOString(),
  };
}

/** Save a layout; one with the same heading (and bank) is replaced. */
export function savePdfLayout(doc: WorkspaceDocument, layout: PdfLayout, now: Date = new Date()): WorkspaceDocument {
  const same = (l: PdfLayout) => l.headerSignature === layout.headerSignature && (l.headerSignature !== "" || l.provider === layout.provider);
  const others = doc.pdfLayouts.filter((l) => !same(l));
  if (others.length >= MAX_PDF_LAYOUTS) throw new ChangeError(`You can save up to ${MAX_PDF_LAYOUTS} PDF layouts. Remove one you no longer use.`);
  const replaced = others.length !== doc.pdfLayouts.length;
  return appendAudit({ ...doc, pdfLayouts: [...others, layout] }, "layout.saved", replaced ? "PDF statement layout updated." : "PDF statement layout saved.", now);
}

export function removePdfLayout(doc: WorkspaceDocument, id: string, now: Date = new Date()): WorkspaceDocument {
  if (!doc.pdfLayouts.some((l) => l.id === id)) throw new ChangeError("That layout is no longer saved.");
  return appendAudit({ ...doc, pdfLayouts: doc.pdfLayouts.filter((l) => l.id !== id) }, "layout.removed", "PDF statement layout removed.", now);
}

/** Saved layout columns in page points. */
export function layoutColumns(layout: PdfLayout, pageWidth: number): TableColumns {
  const columns: Column[] = layout.columns.map((c) => ({ role: c.role, x0: (c.from / 10_000) * pageWidth, x1: (c.to / 10_000) * pageWidth }));
  return { columns, zones: true };
}

/**
 * Where a saved layout's table starts at or after `from`: its heading line, or
 * for a layout without headings, the first line with a date and an amount.
 */
export function locateSaved(layout: PdfLayout, lines: readonly Line[], from: number): number | null {
  for (let i = from; i < lines.length; i++) {
    const line = lines[i] as Line;
    if (layout.headerSignature !== "") {
      if (headerSignature(line.cells) === layout.headerSignature) return i;
    } else if (line.cells.some((c) => readPartialDate(c.text, layout.dateOrder)) && line.cells.some((c) => isAmountText(c.text, layout.decimalSeparator))) {
      return i;
    }
  }
  return null;
}
