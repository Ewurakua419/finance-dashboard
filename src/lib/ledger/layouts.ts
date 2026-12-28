/**
 * Bank CSV layouts (PRD §4.1 "configurable/adaptive local layouts", §4.2
 * "reusable institution/layout profiles or local configurable mappings").
 *
 * A layout says which column holds what. The owner maps an unfamiliar CSV
 * once; the layout is saved in the workspace and recognised next time by its
 * header row. Two starter layouts are built in for the owner's banks. They are
 * based on the publicly described export formats and are marked UNVERIFIED
 * until checked against the owner's own files (PRD §1.2: real statements are
 * validated only by the owner, locally).
 */
import { newId } from "../ids";
import { REPORTING_CURRENCY } from "../money";
import type { CsvRow } from "../csv/parse";
import { appendAudit } from "../workspace";
import {
  MAX_CSV_LAYOUTS,
  MAX_SKIPPED_ROWS_KEPT,
  SHORT_TEXT_MAX_LENGTH,
  type CsvColumnMap,
  type CsvLayout,
  type SkippedRow,
  type WorkspaceDocument,
} from "../workspace/schema";
import { ChangeError } from "./errors";
import { normaliseHeader } from "./headers";
import { EMPTY_REPORTED, StatementFileError, type ParsedRow, type ParsedStatement } from "./parsed";
import { cleanText, readAmount, readDate, readPositiveAmount, ValueError } from "./values";

export const LAYOUT_PARSER_VERSION = 1;

/** A layout plus whether it is built in and verified. */
export interface KnownLayout {
  readonly layout: CsvLayout;
  readonly builtIn: boolean;
  readonly verified: boolean;
}

const BUILT_IN_CREATED = "2026-12-26T00:00:00.000Z";

const NO_COLUMNS: Omit<CsvColumnMap, "date" | "description"> = {
  postedDate: null,
  amount: null,
  moneyIn: null,
  moneyOut: null,
  balance: null,
  typeCode: null,
  reference: null,
  accountNumber: null,
};

/** Built-in layouts. IDs are stable strings, not random IDs, so statements can refer to them. */
export const BUILT_IN_LAYOUTS: readonly KnownLayout[] = [
  {
    builtIn: true,
    verified: false,
    layout: {
      id: "builtin-lloyds-csv-v1" as CsvLayout["id"],
      name: "Lloyds Bank CSV export (unverified)",
      provider: "Lloyds Bank",
      hasHeader: true,
      headers: ["transaction date", "transaction type", "sort code", "account number", "transaction description", "debit amount", "credit amount", "balance"],
      columnCount: 8,
      columns: { ...NO_COLUMNS, date: 0, typeCode: 1, accountNumber: 3, description: 4, moneyOut: 5, moneyIn: 6, balance: 7 },
      dateOrder: "dmy",
      amountSign: "positive-in",
      decimalSeparator: ".",
      currency: REPORTING_CURRENCY,
      createdAt: BUILT_IN_CREATED,
    },
  },
  {
    builtIn: true,
    verified: false,
    layout: {
      id: "builtin-hsbc-csv-v1" as CsvLayout["id"],
      name: "HSBC UK CSV export (unverified)",
      provider: "HSBC UK",
      hasHeader: false,
      headers: [],
      columnCount: 3,
      columns: { ...NO_COLUMNS, date: 0, description: 1, amount: 2 },
      dateOrder: "dmy",
      amountSign: "positive-in",
      decimalSeparator: ".",
      currency: REPORTING_CURRENCY,
      createdAt: BUILT_IN_CREATED,
    },
  },
];

export function allLayouts(doc: WorkspaceDocument): KnownLayout[] {
  // The owner's own layouts come first, so a saved correction wins over a starter layout.
  return [...doc.csvLayouts.map((layout) => ({ layout, builtIn: false, verified: true })), ...BUILT_IN_LAYOUTS];
}

export function findLayout(doc: WorkspaceDocument, id: string | null): KnownLayout | null {
  if (id === null) return null;
  return allLayouts(doc).find((k) => k.layout.id === id) ?? null;
}

function firstRowLooksLikeData(layout: CsvLayout, row: CsvRow): boolean {
  try {
    readDate(row.cells[layout.columns.date] ?? "", layout.dateOrder);
    const amountColumn = layout.columns.amount ?? layout.columns.moneyIn ?? layout.columns.moneyOut;
    const candidates = layout.columns.amount !== null ? [layout.columns.amount] : [layout.columns.moneyIn, layout.columns.moneyOut];
    const filled = candidates.filter((c): c is number => c !== null).map((c) => row.cells[c] ?? "").filter((v) => v !== "");
    if (amountColumn === null || filled.length === 0) return false;
    readAmount(filled[0] ?? "", layout.currency, layout.decimalSeparator);
    return true;
  } catch {
    return false;
  }
}

/** Does this layout fit the file? Header layouts match by header row; headerless ones by shape and a readable first row. */
export function layoutMatches(layout: CsvLayout, rows: readonly CsvRow[]): boolean {
  const first = rows[0];
  if (!first) return false;
  if (layout.hasHeader) {
    const header = first.cells.map(normaliseHeader);
    while (header.length > layout.columnCount && header.at(-1) === "") header.pop();
    return header.length === layout.columnCount && header.every((h, i) => h === layout.headers[i]);
  }
  return first.cells.length === layout.columnCount && firstRowLooksLikeData(layout, first);
}

export function recogniseLayout(doc: WorkspaceDocument, rows: readonly CsvRow[]): KnownLayout | null {
  return allLayouts(doc).find((k) => layoutMatches(k.layout, rows)) ?? null;
}

class RowError extends Error {}

/** Read a bank CSV with a layout. Rows that can't be read are listed with reasons; they never block the rest. */
export function parseWithLayout(known: KnownLayout, rows: readonly CsvRow[]): ParsedStatement {
  const { layout } = known;
  const data = layout.hasHeader ? rows.slice(1) : rows;
  const c = layout.columns;
  const parsedRows: ParsedRow[] = [];
  const skipped: SkippedRow[] = [];
  let skippedCount = 0;
  let accountNumber: string | null = null;

  for (const row of data) {
    const get = (col: number | null) => (col === null ? "" : (row.cells[col] ?? "").trim());
    try {
      if (row.cells.length < layout.columnCount) throw new RowError(`has ${row.cells.length} columns; this layout expects ${layout.columnCount}`);
      const wrap = <T>(label: string, fn: () => T): T => {
        try {
          return fn();
        } catch (error) {
          if (error instanceof ValueError) throw new RowError(`${label}: ${error.message}`);
          throw error;
        }
      };
      const date = wrap("date", () => readDate(get(c.date), layout.dateOrder));
      const postedText = get(c.postedDate);
      const postedDate = postedText === "" ? null : wrap("posting date", () => readDate(postedText, layout.dateOrder));
      let amount: number;
      if (c.amount !== null) {
        const value = wrap("amount", () => readAmount(get(c.amount), layout.currency, layout.decimalSeparator));
        if (value.marker) amount = value.marker === "CR" ? value.magnitude : -value.magnitude;
        else {
          const positive = value.minus ? -value.magnitude : value.magnitude;
          amount = layout.amountSign === "positive-in" ? positive : -positive;
        }
      } else {
        const inText = get(c.moneyIn);
        const outText = get(c.moneyOut);
        const moneyIn = inText === "" ? 0 : wrap("money in", () => readPositiveAmount(inText, layout.currency, layout.decimalSeparator));
        const moneyOut = outText === "" ? 0 : wrap("money out", () => readPositiveAmount(outText, layout.currency, layout.decimalSeparator));
        if (inText === "" && outText === "") throw new RowError("has no amount");
        if (moneyIn !== 0 && moneyOut !== 0) throw new RowError("has both money in and money out");
        amount = moneyIn !== 0 ? moneyIn : -moneyOut;
      }
      const balanceText = get(c.balance);
      let balance: number | null = null;
      if (balanceText !== "") {
        const value = wrap("balance", () => readAmount(balanceText, layout.currency, layout.decimalSeparator));
        // For an ordinary account "DR" means overdrawn.
        balance = value.marker === "DR" || (value.marker === null && value.minus) ? -value.magnitude : value.magnitude;
      }
      const numberText = get(c.accountNumber).replace(/^'/, "");
      if (numberText !== "") {
        if (accountNumber !== null && accountNumber !== numberText) {
          throw new StatementFileError("This file contains transactions for more than one account. Export each account separately.");
        }
        accountNumber = numberText;
      }
      parsedRows.push({
        sourceRow: row.row,
        sourcePage: null,
        date,
        postedDate,
        dateBasis: "transaction",
        description: cleanText(get(c.description)),
        amount,
        balance,
        typeCode: cleanText(get(c.typeCode), SHORT_TEXT_MAX_LENGTH) || null,
        reference: cleanText(get(c.reference), SHORT_TEXT_MAX_LENGTH) || null,
      });
    } catch (error) {
      if (!(error instanceof RowError)) throw error;
      skippedCount += 1;
      if (skipped.length < MAX_SKIPPED_ROWS_KEPT) skipped.push({ row: row.row, reason: `Row ${row.row} ${error.message}` });
    }
  }
  if (data.length > 0 && parsedRows.length === 0) {
    throw new StatementFileError(
      `None of the ${data.length} rows could be read with the layout "${layout.name}". ${skipped[0]?.reason ?? ""} Check the column matching.`.trim(),
    );
  }
  return {
    format: "csv-layout",
    layoutId: layout.id,
    layoutName: layout.name,
    parserVersion: LAYOUT_PARSER_VERSION,
    currency: layout.currency,
    hint: { provider: layout.provider, nickname: null, productName: null, type: null, accountNumber },
    reported: EMPTY_REPORTED,
    rows: parsedRows,
    rowsRead: data.length,
    skipped,
    skippedCount,
    fields: [],
    pdf: null,
    expectedRepayment: null,
  };
}

// ── Owner-defined layouts ──────────────────────────────────────────────────

export interface LayoutInput {
  readonly name: string;
  readonly provider: string;
  readonly hasHeader: boolean;
  readonly columns: CsvColumnMap;
  readonly dateOrder: CsvLayout["dateOrder"];
  readonly amountSign: CsvLayout["amountSign"];
  readonly decimalSeparator: "." | ",";
  readonly currency: CsvLayout["currency"];
}

/** Build a layout from the column-matching screen for a given file's first row. */
export function buildLayout(input: LayoutInput, firstRow: CsvRow, now: Date = new Date()): CsvLayout {
  const name = cleanText(input.name, 80);
  if (name === "") throw new ChangeError("Give this layout a name, for example the bank and account type.");
  const columnCount = firstRow.cells.length;
  const c = input.columns;
  const used = Object.values(c).filter((v): v is number => v !== null);
  if (used.some((v) => v < 0 || v >= columnCount)) throw new ChangeError("A chosen column is not in this file.");
  if (new Set(used).size !== used.length) throw new ChangeError("The same column is chosen for two different things.");
  if (c.amount === null && c.moneyIn === null && c.moneyOut === null) throw new ChangeError("Choose the amount column, or the Money in and Money out columns.");
  if (c.amount !== null && (c.moneyIn !== null || c.moneyOut !== null)) throw new ChangeError("Choose either one amount column, or Money in / Money out columns, not both.");
  const provider = cleanText(input.provider, 80);
  return {
    id: newId("csvLayout"),
    name,
    provider: provider === "" ? null : provider,
    hasHeader: input.hasHeader,
    headers: input.hasHeader ? firstRow.cells.map(normaliseHeader) : [],
    columnCount,
    columns: { ...c },
    dateOrder: input.dateOrder,
    amountSign: input.amountSign,
    decimalSeparator: input.decimalSeparator,
    currency: input.currency,
    createdAt: now.toISOString(),
  };
}

export function saveLayout(doc: WorkspaceDocument, layout: CsvLayout, now: Date = new Date()): WorkspaceDocument {
  if (doc.csvLayouts.length >= MAX_CSV_LAYOUTS) throw new ChangeError(`You can save up to ${MAX_CSV_LAYOUTS} layouts. Remove one you no longer use.`);
  if (layout.hasHeader) {
    const clash = doc.csvLayouts.find((l) => l.hasHeader && l.headers.join("|") === layout.headers.join("|"));
    if (clash) {
      // Re-mapping a known header replaces the old layout (the owner corrected it).
      return appendAudit(
        { ...doc, csvLayouts: doc.csvLayouts.map((l) => (l.id === clash.id ? { ...layout, id: clash.id } : l)) },
        "layout.saved",
        `CSV layout "${layout.name}" updated.`,
        now,
      );
    }
  }
  return appendAudit({ ...doc, csvLayouts: [...doc.csvLayouts, layout] }, "layout.saved", `CSV layout "${layout.name}" saved.`, now);
}

export function removeLayout(doc: WorkspaceDocument, id: string, now: Date = new Date()): WorkspaceDocument {
  const layout = doc.csvLayouts.find((l) => l.id === id);
  if (!layout) throw new ChangeError("That layout is no longer saved.");
  return appendAudit({ ...doc, csvLayouts: doc.csvLayouts.filter((l) => l.id !== id) }, "layout.removed", `CSV layout "${layout.name}" removed.`, now);
}

/** First rows of an unrecognised CSV, for the column-matching screen. */
export interface CsvPreview {
  readonly rows: readonly CsvRow[];
  readonly columnCount: number;
  /** True when no cell of the first row reads as a date or amount: probably a header. */
  readonly firstRowLooksLikeHeader: boolean;
}

export function previewCsv(rows: readonly CsvRow[]): CsvPreview {
  const first = rows[0];
  const columnCount = Math.max(0, ...rows.slice(0, 20).map((r) => r.cells.length));
  const looksLikeValue = (cell: string) => {
    try {
      readDate(cell);
      return true;
    } catch {
      /* not a date */
    }
    try {
      readAmount(cell, REPORTING_CURRENCY);
      return true;
    } catch {
      return false;
    }
  };
  return { rows: rows.slice(0, 8), columnCount, firstRowLooksLikeHeader: !!first && !first.cells.some(looksLikeValue) };
}
