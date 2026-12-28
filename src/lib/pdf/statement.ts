/**
 * Read a PDF statement from its positioned text (PRD §4.1, §4.2, §5).
 *
 * Steps: lines and cells → decimal separator → the transaction table (a saved
 * owner layout first, then automatic heading detection) → header and summary
 * fields from the lines outside the table → statement kind, bank, identity →
 * resolve dates from the statement's own cycle → signed transactions.
 *
 * The result is the same ParsedStatement the CSV readers produce, so account
 * matching, duplicate handling, checks and the ledger are shared.
 */
import type { LocalDate } from "../dates";
import { REPORTING_CURRENCY, type CurrencyCode } from "../money";
import {
  MAX_SKIPPED_ROWS_KEPT,
  type CsvAmountSign,
  type CsvDateOrder,
  type PdfLayout,
  type ReportedFigures,
  type SkippedRow,
  type StatementField,
  type StatementFieldKey,
  type StatementKind,
} from "../workspace/schema";
import { cleanText, ValueError } from "../ledger/values";
import type { ParsedRow, ParsedStatement } from "../ledger/parsed";
import { documentLines } from "./lines";
import type { Line, PageText } from "./model";
import { buildPreview, layoutColumns, locateSaved, type PdfPreview } from "./pdf-layouts";
import {
  buildFields,
  collectCandidates,
  findAccountType,
  findCurrency,
  findIdentity,
  findKind,
  findPeriod,
  findProductName,
  findProvider,
  findRepayment,
  statementDateFrom,
} from "./summary";
import { findHeader, lineKey, readTables, type RawRow, type TableColumns, type TableResult } from "./table";
import { detectDecimalSeparator, readPrintedAmount, resolveDate, signedBalance, type DateContext, type PrintedAmount } from "./tokens";
import { leadingTypeCode } from "./vocabulary";

export const PDF_PARSER_VERSION = 1;
export const AUTO_PDF_LAYOUT_ID = "auto-pdf-v1";
export const AUTO_PDF_LAYOUT_NAME = "Read automatically from the PDF";

/** OCR words below this confidence are not trusted for amounts or dates. */
export const MIN_OCR_CONFIDENCE = 45;

const NO_YEAR = "has no year and the statement doesn't show its period";

export interface PdfReadOptions {
  readonly layouts: readonly PdfLayout[];
  /** Use this saved layout regardless of recognition (after the owner corrects one). */
  readonly forceLayout?: PdfLayout | null;
  readonly reportingCurrency?: CurrencyCode;
}

/** What the reader concluded, kept for the redacted layout report (no values). */
export interface PdfDiagnostics {
  readonly pages: readonly { page: number; source: "text" | "ocr"; lines: number }[];
  readonly decimalSeparator: "." | ",";
  readonly layout: "saved" | "automatic" | "none";
  readonly headerSignature: string | null;
  readonly columns: readonly { role: string; from: number; to: number }[];
  readonly amountLast: boolean;
  readonly kind: StatementKind;
  readonly provider: string | null;
  readonly rowsRead: number;
  readonly rowsUsed: number;
  readonly skippedReasons: readonly string[];
  readonly fieldLabels: readonly { key: StatementFieldKey; label: string; page: number | null }[];
  readonly hasPeriod: boolean;
  readonly hasIdentity: boolean;
}

export type PdfReadOutcome =
  | { readonly kind: "parsed"; readonly parsed: ParsedStatement; readonly diagnostics: PdfDiagnostics }
  | { readonly kind: "needs-layout"; readonly preview: PdfPreview; readonly diagnostics: PdfDiagnostics; readonly provider: string | null; readonly reason: string }
  | { readonly kind: "unreadable"; readonly message: string };

const NO_TRANSACTIONS = /\bno transactions\b|\bthere (were|have been) no transactions\b/i;

interface Located {
  index: number;
  skip: number;
  table: TableColumns;
  signature: string;
  layout: PdfLayout | null;
}

function locator(pages: readonly PageText[], layouts: readonly PdfLayout[], provider: string | null, force: PdfLayout | null) {
  const widths = new Map(pages.map((p) => [p.page, p.width]));
  const candidates = force ? [force] : layouts.filter((l) => l.headerSignature !== "" || (provider !== null && l.provider === provider));
  let usedLayout: PdfLayout | null = null;
  const locate = (lines: readonly Line[], from: number): Located | null => {
    let best: Located | null = null;
    for (const layout of usedLayout ? [usedLayout] : candidates) {
      const index = locateSaved(layout, lines, from);
      if (index === null) continue;
      const line = lines[index] as Line;
      const located: Located = {
        index,
        skip: layout.headerSignature === "" ? 0 : 1,
        table: layoutColumns(layout, widths.get(line.page) ?? 595),
        signature: layout.headerSignature,
        layout,
      };
      if (!best || located.index < best.index) best = located;
    }
    if (best) {
      usedLayout = best.layout;
      return best;
    }
    if (force || usedLayout) return null;
    const header = findHeader(lines, from);
    if (!header) return null;
    return { index: header.index, skip: header.match.second ? 2 : 1, table: { columns: header.match.columns, zones: false }, signature: header.match.signature, layout: null };
  };
  return { locate, used: () => usedLayout };
}

function interpretAmount(row: RawRow, kind: StatementKind, sign: CsvAmountSign, currency: CurrencyCode, decimal: "." | ","): number {
  const read = (text: string): PrintedAmount => readPrintedAmount(text, currency, decimal);
  if (row.moneyIn && row.moneyOut) {
    const a = read(row.moneyIn.text);
    const b = read(row.moneyOut.text);
    if (a.magnitude !== 0 && b.magnitude !== 0) throw new ValueError("the row has amounts in both Money in and Money out");
    return a.magnitude !== 0 ? a.magnitude : -b.magnitude;
  }
  if (row.moneyIn) return read(row.moneyIn.text).magnitude;
  if (row.moneyOut) return -read(row.moneyOut.text).magnitude;
  if (!row.amount) throw new ValueError("no amount was found on the row");
  const value = read(row.amount.text);
  if (kind === "card") {
    // Card statements print purchases plain and payments/refunds as CR or with a minus.
    return value.marker === "CR" || value.marker === "minus" ? value.magnitude : -value.magnitude;
  }
  const negative = value.marker === "DR" || value.marker === "minus";
  const inward = sign === "positive-in" ? !negative : negative;
  return inward ? value.magnitude : -value.magnitude;
}

function lowConfidence(row: RawRow): boolean {
  const cells = [row.moneyIn, row.moneyOut, row.amount].filter((c) => c !== null);
  return cells.some((c) => c.confidence !== null && c.confidence < MIN_OCR_CONFIDENCE);
}

interface Converted {
  rows: ParsedRow[];
  skipped: SkippedRow[];
  skippedCount: number;
}

function convertRows(raw: readonly RawRow[], context: DateContext, kind: StatementKind, sign: CsvAmountSign, currency: CurrencyCode, decimal: "." | ",", hasPostedOnly: boolean): Converted {
  const rows: ParsedRow[] = [];
  const skipped: SkippedRow[] = [];
  let skippedCount = 0;
  let ordinal = 0;
  const owed = kind === "card";
  for (const row of raw) {
    ordinal += 1;
    const where = `Page ${row.page}, line ${row.line}`;
    try {
      if (lowConfidence(row)) throw new ValueError("the amount on this scanned page couldn't be read clearly");
      const primary = hasPostedOnly ? row.postedDate : (row.date ?? row.postedDate);
      if (!primary) throw new ValueError("no date was found for the row");
      const date = resolveDate(primary, context);
      if (!date) throw new ValueError(`the date "${row.dateText ?? ""}" ${NO_YEAR}`);
      const posted = !hasPostedOnly && row.date && row.postedDate ? resolveDate(row.postedDate, context) : null;
      let description = cleanText(row.description);
      let typeCode = row.typeCode ? cleanText(row.typeCode, 10) : null;
      const amount = interpretAmount(row, kind, sign, currency, decimal);
      if (!typeCode) {
        const lead = leadingTypeCode(description, amount);
        if (lead) {
          typeCode = lead.code;
          description = lead.rest;
        }
      }
      // Text recognition can add specks ("~~", "|") at the edges of a description.
      if (row.ocr) description = description.replace(/^[^\p{L}\p{N}]+/u, "").replace(/[^\p{L}\p{N}).]+$/u, "");
      const balance = row.balance ? signedBalance(readPrintedAmount(row.balance.text, currency, decimal), owed) : null;
      rows.push({
        sourceRow: ordinal,
        sourcePage: row.page,
        date,
        postedDate: posted,
        dateBasis: hasPostedOnly || (!row.date && row.postedDate) ? "posting" : "transaction",
        description,
        amount,
        balance,
        typeCode,
        reference: null,
      });
    } catch (error) {
      if (!(error instanceof ValueError)) throw error;
      skippedCount += 1;
      if (skipped.length < MAX_SKIPPED_ROWS_KEPT) skipped.push({ row: ordinal, reason: `${where}: ${error.message}.` });
    }
  }
  return { rows, skipped, skippedCount };
}

/** For a single signed Amount column on a bank account, let the running balances confirm which sign is money in. */
function signFromBalances(raw: readonly RawRow[], kind: StatementKind, currency: CurrencyCode, decimal: "." | ",", context: DateContext): CsvAmountSign {
  if (kind === "card" || !raw.some((r) => r.amount) || raw.some((r) => r.moneyIn || r.moneyOut)) return "positive-in";
  const score = (sign: CsvAmountSign) => {
    const converted = convertRows(raw, context, kind, sign, currency, decimal, false).rows;
    let agree = 0;
    let previous: number | null = null;
    for (const row of converted) {
      if (row.balance === null) continue;
      if (previous !== null && previous + row.amount === row.balance) agree += 1;
      previous = row.balance;
    }
    return agree;
  };
  return score("positive-out") > score("positive-in") ? "positive-out" : "positive-in";
}

function money(fields: readonly StatementField[], key: StatementFieldKey, owed: boolean | null): number | null {
  const field = fields.find((f) => f.key === key);
  if (!field || field.value.type !== "money") return null;
  const amount: PrintedAmount = { magnitude: field.value.minor, marker: field.value.marker };
  return owed === null ? amount.magnitude : signedBalance(amount, owed);
}

function figures(fields: readonly StatementField[], table: TableResult, kind: StatementKind, period: { start: LocalDate; end: LocalDate } | null, statementDate: LocalDate | null, currency: CurrencyCode, decimal: "." | ","): ReportedFigures {
  const owed = kind === "card";
  const evidence = (which: "opening" | "closing") => {
    const values = new Set(table.balances.filter((b) => b.kind === which).map((b) => signedBalance(readPrintedAmount(b.cell.text, currency, decimal), owed)));
    return values.size === 1 ? ([...values][0] ?? null) : null;
  };
  const total = (side: "moneyIn" | "moneyOut") => {
    const values = new Set(table.totals.map((t) => t[side]).filter((c) => c !== null).map((c) => readPrintedAmount(c.text, currency, decimal).magnitude));
    return values.size === 1 ? ([...values][0] ?? null) : null;
  };
  const opening = owed ? (money(fields, "previous-balance", true) ?? money(fields, "opening-balance", true)) : (money(fields, "opening-balance", false) ?? evidence("opening"));
  const closing = owed ? (money(fields, "new-balance", true) ?? money(fields, "closing-balance", true)) : (money(fields, "closing-balance", false) ?? evidence("closing"));
  const moneyIn = owed ? (money(fields, "credits", null) ?? money(fields, "money-in", null)) : (money(fields, "money-in", null) ?? money(fields, "credits", null) ?? total("moneyIn"));
  const moneyOut = owed ? (money(fields, "debits", null) ?? money(fields, "money-out", null)) : (money(fields, "money-out", null) ?? money(fields, "debits", null) ?? total("moneyOut"));
  return {
    periodStart: period?.start ?? null,
    periodEnd: period?.end ?? null,
    issueDate: statementDate,
    openingBalance: owed ? (opening ?? evidence("opening")) : opening,
    closingBalance: owed ? (closing ?? evidence("closing")) : closing,
    moneyIn,
    moneyOut,
  };
}

function maskedFrom(last4: string | null): string | null {
  return last4 ? `••${last4}` : null;
}

/** Read a statement from page text. Pure: no PDF engine, no I/O. */
export function readPdfStatement(pages: readonly PageText[], options: PdfReadOptions): PdfReadOutcome {
  const lines = documentLines(pages);
  const totalChars = lines.reduce((n, l) => n + l.text.replace(/\s/g, "").length, 0);
  if (totalChars === 0) {
    return { kind: "unreadable", message: "We could not read text from this PDF. It may be a scanned image that local text recognition couldn't read. Use a readable bank PDF or the blank statement-data template." };
  }
  const order: CsvDateOrder = options.forceLayout?.dateOrder ?? "dmy";
  const decimal = options.forceLayout?.decimalSeparator ?? detectDecimalSeparator(lines.flatMap((l) => l.cells.map((c) => c.text)));
  const heights = new Map(pages.map((p) => [p.page, p.height]));
  const allText = lines.map((l) => l.text).join("\n");

  // Bank name from the whole document first (needed to pick a headerless saved layout).
  const providerGuess = findProvider(lines, heights);
  const { locate, used } = locator(pages, options.layouts, providerGuess, options.forceLayout ?? null);
  const table = readTables(lines, locate, decimal, order);
  const saved = used();
  const outside = lines.filter((l) => !table.tableLines.has(lineKey(l)));
  const outsideText = outside.map((l) => l.text).join("\n");

  const provider = findProvider(outside, heights) ?? providerGuess;
  const hasPostedColumn = table.rows.some((r) => r.postedDate !== null);
  const kind: StatementKind = saved ? saved.kind : findKind(outsideText, hasPostedColumn);
  const currency = findCurrency(allText, options.reportingCurrency ?? REPORTING_CURRENCY);
  const period = findPeriod(outside, order);
  const candidates = collectCandidates(outside, currency, decimal, order);
  const statementDate = statementDateFrom(candidates, period);
  const context: DateContext = { periodStart: period?.start ?? null, periodEnd: period?.end ?? null, statementDate };
  const fields = buildFields(candidates, context);
  if (period) {
    fields.unshift(
      { key: "period-start", label: period.label, page: period.page, value: { type: "date", date: period.start } },
      { key: "period-end", label: period.label, page: period.page, value: { type: "date", date: period.end } },
    );
  }
  const identity = findIdentity(outside);

  const pageFacts = pages.map((p) => ({ page: p.page, source: p.source, lines: lines.filter((l) => l.page === p.page).length }));
  const headerColumns = (() => {
    if (saved) return saved.columns.map((c) => ({ role: c.role, from: c.from, to: c.to }));
    const found = findHeader(lines, 0);
    const width = pages[0]?.width ?? 595;
    return found ? found.match.columns.map((c) => ({ role: c.role, from: Math.round((c.x0 / width) * 10_000), to: Math.round((c.x1 / width) * 10_000) })) : [];
  })();
  const baseDiagnostics = {
    pages: pageFacts,
    decimalSeparator: decimal,
    layout: saved ? ("saved" as const) : table.headerSignature !== null ? ("automatic" as const) : ("none" as const),
    headerSignature: table.headerSignature,
    columns: headerColumns,
    amountLast: table.amountLast,
    kind,
    provider,
    fieldLabels: fields.map((f) => ({ key: f.key, label: f.label, page: f.page })),
    hasPeriod: period !== null,
    hasIdentity: identity.number !== null,
  };

  const noTable = table.headerSignature === null && !saved;
  if (noTable && !NO_TRANSACTIONS.test(allText)) {
    const preview = buildPreview(pages, lines, decimal, order, kind === "card" ? "card" : "deposit");
    return {
      kind: "needs-layout",
      preview,
      provider,
      reason: "The app couldn't find the transaction table's column headings in this PDF.",
      diagnostics: { ...baseDiagnostics, rowsRead: 0, rowsUsed: 0, skippedReasons: [] },
    };
  }

  const hasPostedOnly = table.rows.length > 0 && table.rows.every((r) => r.date === null && r.postedDate !== null);
  const sign = saved ? saved.amountSign : signFromBalances(table.rows, kind, currency, decimal, context);
  const converted = convertRows(table.rows, context, kind, sign, currency, decimal, hasPostedOnly);
  for (const orphan of table.orphans) {
    converted.skippedCount += 1;
    if (converted.skipped.length < MAX_SKIPPED_ROWS_KEPT) {
      converted.skipped.push({ row: converted.rows.length + converted.skippedCount, reason: `Page ${orphan.page}, line ${orphan.line}: a dated line with no amount (${cleanText(orphan.text, 60) || "no description"}).` });
    }
  }
  const rowsRead = table.rows.length + table.orphans.length;
  // Matching columns can't supply a missing year: say so plainly instead of offering it.
  const yearless = converted.skipped.length > 0 && converted.skipped.every((s) => s.reason.includes(NO_YEAR));
  if (rowsRead > 0 && converted.rows.length === 0 && yearless && !context.periodEnd && !context.statementDate) {
    return {
      kind: "unreadable",
      message:
        "The transaction dates in this PDF have no year, and the statement doesn't show its period or statement date, so the dates can't be placed safely. Use a PDF that includes the statement summary (usually the first page), or the blank statement-data template.",
    };
  }
  if (rowsRead > 0 && converted.rows.length === 0 && !saved) {
    const preview = buildPreview(pages, lines, decimal, order, kind === "card" ? "card" : "deposit");
    return {
      kind: "needs-layout",
      preview,
      provider,
      reason: `None of the ${rowsRead} rows in the table could be read automatically. ${converted.skipped[0]?.reason ?? ""}`.trim(),
      diagnostics: { ...baseDiagnostics, rowsRead, rowsUsed: 0, skippedReasons: converted.skipped.map((s) => s.reason) },
    };
  }

  const reported = figures(fields, table, kind, period, statementDate, currency, decimal);
  const ocrPages = pages.filter((p) => p.source === "ocr");
  const ocrConfidences = ocrPages.flatMap((p) => p.items.map((i) => i.confidence)).filter((c): c is number => c !== null);
  const parsed: ParsedStatement = {
    format: "pdf",
    layoutId: saved?.id ?? AUTO_PDF_LAYOUT_ID,
    layoutName: saved ? saved.name : AUTO_PDF_LAYOUT_NAME,
    parserVersion: PDF_PARSER_VERSION,
    currency,
    hint: {
      provider,
      nickname: null,
      productName: findProductName(outside),
      type: findAccountType(outsideText, kind),
      accountNumber: identity.number,
    },
    reported,
    rows: converted.rows,
    rowsRead,
    skipped: converted.skipped,
    skippedCount: converted.skippedCount,
    fields,
    pdf: {
      pages: pages.length,
      ocrPages: ocrPages.length,
      ocrConfidence: ocrConfidences.length ? Math.round(ocrConfidences.reduce((a, b) => a + b, 0) / ocrConfidences.length) : null,
      kind,
      provider,
      maskedNumber: maskedFrom(identity.last4),
    },
    expectedRepayment: kind === "card" ? findRepayment(outsideText.replace(/\n/g, " "), currency, context, order) : null,
  };
  return {
    kind: "parsed",
    parsed,
    diagnostics: { ...baseDiagnostics, rowsRead, rowsUsed: converted.rows.length, skippedReasons: converted.skipped.map((s) => s.reason) },
  };
}


/** The correction-screen preview for text already read (used by "Change column matching"). */
export function pdfPreviewFor(pages: readonly PageText[]): PdfPreview {
  const lines = documentLines(pages);
  const decimal = detectDecimalSeparator(lines.flatMap((l) => l.cells.map((c) => c.text)));
  const outsideText = lines.map((l) => l.text).join("\n");
  const kind = findKind(outsideText, false);
  return buildPreview(pages, lines, decimal, "dmy", kind === "card" ? "card" : "deposit");
}
