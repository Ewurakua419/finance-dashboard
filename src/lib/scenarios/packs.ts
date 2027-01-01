/**
 * Assumption packs (PRD §13): public or hypothetical planning figures filled
 * in outside the app (by hand, in Excel, or by another tool) and imported
 * from a CSV or Excel file.
 *
 *  - One column list drives both templates, the exports, the instructions
 *    and the reader, so they can't drift apart.
 *  - A file is checked and previewed first. Rows with problems are left out
 *    with a plain reason. An imported pack is switched off; switching it on
 *    only makes it available. It acts on nothing until the owner starts a
 *    scenario from it, and then only as that scenario's listed changes.
 *  - The same version can't be imported twice with different figures: a
 *    changed file needs a new version, and earlier versions stay.
 *  - Files are untrusted: formulas are refused and never run, links are kept
 *    as plain text and never opened, and measures with no calculation behind
 *    them are labelled as reference only.
 */
import { decodeText, parseCsv, writeCsv, textCell, numberCell, type CsvCell } from "../csv";
import { addDays, addMonths, formatUkDate, isLocalDate, fromParts, daysInMonth, type LocalDate } from "../dates";
import { columnName, headerRowOf, writeXlsx, type XlsxCell, type XlsxSheet } from "../export/xlsx";
import { dateFromSerial, MAX_XLSX_BYTES, readXlsx, type ReadCell, type ReadSheet } from "../export/xlsx-read";
import { nextRateChange } from "../holdings";
import { newId, type Id } from "../ids";
import { ChangeError } from "../ledger/errors";
import { isCurrencyCode, type CurrencyCode } from "../money";
import { appendAudit } from "../workspace/document";
import {
  MAX_CHANGE_PERCENT,
  MAX_PACK_ROWS,
  MAX_PACKS,
  PACK_VALUE_TEXT,
  RETURN_TEXT,
  type AssumptionPack,
  type PackMeasure,
  type PackRow,
  type PackRowType,
  type PackValueBasis,
  type ScenarioChange,
  type ScenarioPackRef,
  type WorkspaceDocument,
} from "../workspace/schema";

export const PACK_FORMAT = "Assumption pack v1";
export const MAX_PACK_BYTES = MAX_XLSX_BYTES;
/** Figures whose source is older than this get a note to check for a newer one. */
const OLD_SOURCE_MONTHS = 12;

export const MEASURE_LABELS: Record<PackMeasure, string> = {
  "household-inflation": "Household inflation",
  "education-inflation": "Education cost inflation",
  "income-change": "Change in regular income",
  "everyday-change": "Change in everyday spending",
  "investment-return": "Investment return",
  "mortgage-rate": "Mortgage rate",
  "fx-change": "Exchange rate change",
  "fx-rate": "Exchange rate",
  "property-growth": "Property price growth",
  "wage-growth": "Wage growth",
  "price-index": "Price index (past inflation)",
  "tax-parameter": "Tax rate or threshold",
  other: "Other",
};
export const ROW_TYPE_LABELS: Record<PackRowType, string> = { reference: "Published fact", forecast: "Forecast", hypothetical: "What-if" };
export const VALUE_BASIS_LABELS: Record<PackValueBasis, string> = { nominal: "Nominal", real: "Real (after inflation)", gross: "Gross", net: "Net", "not-stated": "Not stated" };

/** What each measure the app can use changes, and the unit its value must be in. The rest are for reference. */
export const MEASURE_USE: Partial<Record<PackMeasure, { readonly unit: "% a year" | "% change"; readonly affects: string }>> = {
  "household-inflation": { unit: "% a year", affects: "Everyday spending, and plans that grow with household inflation" },
  "education-inflation": { unit: "% a year", affects: "The costs of your education goals" },
  "income-change": { unit: "% change", affects: "All your regular income, between the dates given" },
  "everyday-change": { unit: "% change", affects: "Everyday spending, between the dates given" },
  "investment-return": { unit: "% a year", affects: "Goals that already have an assumed return" },
  "mortgage-rate": { unit: "% a year", affects: "Your mortgages, once the current fixed rate ends" },
  "fx-change": { unit: "% change", affects: "Future amounts in that currency" },
};

/** Why a row can't drive a calculation, or null when it can. */
export function referenceOnly(row: Pick<PackRow, "measure" | "type" | "valueBasis">): string | null {
  if (!MEASURE_USE[row.measure]) return "Reference only: the app has no calculation that uses this yet.";
  if (row.type === "reference") return "Reference only: published facts aren't used as assumptions about the future.";
  if (row.measure !== "income-change" && row.measure !== "everyday-change" && row.measure !== "fx-change" && row.valueBasis === "real") return "Reference only: the app needs the nominal rate (before taking off inflation).";
  return null;
}

// ── Columns ─────────────────────────────────────────────────────────────────

type ColumnKey = "packKey" | "packName" | "packVersion" | "rowKey" | "scenario" | "measure" | "value" | "unit" | "currency" | "place" | "from" | "until" | "type" | "valueBasis" | "source" | "reference" | "sourceDate" | "notes";
interface Column {
  readonly key: ColumnKey;
  readonly header: string;
  readonly width: number;
  readonly required: boolean;
  readonly max: number;
  readonly help: string;
  readonly list?: "measure" | "type" | "valueBasis";
}
const column = (key: ColumnKey, header: string, width: number, required: boolean, max: number, help: string, list?: Column["list"]): Column => ({ key, header, width, required, max, help, ...(list ? { list } : {}) });

export const PACK_COLUMNS: readonly Column[] = [
  column("packKey", "Pack ID", 18, true, 200, "A short ID for the pack, the same on every row, e.g. cautious-outlook. Keep it when you make a new version."),
  column("packName", "Pack name", 26, true, 200, "A name for the pack, the same on every row."),
  column("packVersion", "Pack version", 14, true, 200, "The same on every row, e.g. 2027-01. Use a new one whenever figures change."),
  column("rowKey", "Row ID", 12, true, 80, "An ID for the row, different on each row, e.g. 1, 2, 3."),
  column("scenario", "Scenario", 18, true, 80, "Rows with the same scenario name are used together, e.g. Cautious."),
  column("measure", "Measure", 30, true, 80, "What the figure is. Choose from the list.", "measure"),
  column("value", "Value", 12, true, 20, "A plain number. 3.5 means 3.5%, not 0.035. Use a minus sign for a fall, e.g. -10."),
  column("unit", "Unit", 16, true, 80, "\"% a year\" for inflation, returns and mortgage rates. \"% change\" for income, spending and exchange rate changes. Any wording for reference figures."),
  column("currency", "Currency", 10, false, 3, "A three-letter code, e.g. GHS. Needed for an exchange rate change: +10 means one unit of this currency costs 10% more."),
  column("place", "Country or place", 18, false, 80, "Where the figure applies, e.g. UK or Ghana."),
  column("from", "From", 12, false, 10, "First day it applies, as YYYY-MM-DD. Blank means from now."),
  column("until", "Until", 12, false, 10, "Last day it applies, as YYYY-MM-DD. Blank means it carries on."),
  column("type", "Kind of figure", 16, true, 80, "Published fact, Forecast or What-if. Published facts are kept for reference only.", "type"),
  column("valueBasis", "Basis", 20, false, 80, "Whether the figure is before or after inflation, tax or fees. Blank means not stated.", "valueBasis"),
  column("source", "Source", 36, false, 200, "Who published it and its title. Leave blank if there isn't one."),
  column("reference", "Link", 36, false, 500, "A web address, kept as plain text. The app never opens it."),
  column("sourceDate", "Source date", 12, false, 10, "When the source was published or checked, as YYYY-MM-DD."),
  column("notes", "Notes", 40, false, 500, "Method, limits or anything else worth knowing."),
];

const LISTS = { measure: MEASURE_LABELS, type: ROW_TYPE_LABELS, valueBasis: VALUE_BASIS_LABELS } as const;
const LIST_ORDER = ["measure", "type", "valueBasis"] as const;
const LIST_HEADERS = { measure: "Measure", type: "Kind of figure", valueBasis: "Basis" } as const;
const header = (c: Column) => (c.required ? `${c.header} *` : c.header);
const SHEET = "Assumptions";

export const PACK_INSTRUCTIONS: readonly string[] = [
  "Put only public or made-up figures in this file. Never add account details, balances, names or other personal information.",
  "Each row is one figure. Columns marked * are required. Leave anything you don't know blank: don't guess.",
  "Give a source and its date for every published figure or forecast.",
  "Type values, not formulas. Formulas, macros and links are never run or opened, and a cell with a formula is refused.",
  "Import the file in Compare decisions → Assumption packs. You'll see every row before anything is saved, and nothing is used until you start a scenario from it.",
];

// ── Writing: templates, exports and the guide ───────────────────────────────

function workbook(rows: readonly (readonly XlsxCell[])[], title: string, now: Date): Uint8Array {
  const depth = Math.max(...LIST_ORDER.map((k) => Object.keys(LISTS[k]).length));
  const lists: XlsxSheet = {
    name: "Lists",
    preamble: ["Lists", "The choices for the drop-down cells. Don't edit this sheet."],
    columns: LIST_ORDER.map((k) => ({ header: LIST_HEADERS[k], width: 32 })),
    rows: Array.from({ length: depth }, (_, r) => LIST_ORDER.map((k) => (Object.values(LISTS[k])[r] === undefined ? null : { text: Object.values(LISTS[k])[r] as string }))),
  };
  const first = headerRowOf(lists) + 1;
  const guide: XlsxCell[][] = [["Format", PACK_FORMAT], ...PACK_INSTRUCTIONS.map((t, i) => [`Step ${i + 1}`, t]), ["", ""], ...PACK_COLUMNS.map((c) => [header(c), `${c.required ? "Required. " : ""}${c.help}`]), ["", ""], ...Object.entries(MEASURE_LABELS).map(([k, l]) => [l, useText(k as PackMeasure)])].map(([a, b]) => [{ text: a as string }, { text: b as string, wrap: true }]);
  return writeXlsx(
    [
      { name: "Instructions", preamble: [title], columns: [{ header: "Item", width: 30 }, { header: "Details", width: 100 }], rows: guide },
      {
        name: SHEET,
        columns: PACK_COLUMNS.map((c) => ({ header: header(c), width: c.width })),
        rows,
        lists: PACK_COLUMNS.flatMap((c, i) => {
          if (!c.list) return [];
          const l = columnName(LIST_ORDER.indexOf(c.list));
          return [{ column: i, range: `Lists!$${l}$${first}:$${l}$${first + Object.keys(LISTS[c.list]).length - 1}` }];
        }),
      },
      lists,
    ],
    { title, createdAt: now },
  );
}

function useText(measure: PackMeasure): string {
  const use = MEASURE_USE[measure];
  return use ? `Unit: ${use.unit}. Changes: ${use.affects}.` : "Reference only: kept and shown, but no calculation uses it yet.";
}

export const packTemplateXlsx = (now: Date): Uint8Array => workbook([], "Assumption pack: blank template", now);
export const packTemplateCsv = (): string => writeCsv([PACK_COLUMNS.map((c) => textCell(header(c)))]);

/** A plain-text description of the format, for filling a pack in with another tool. */
export function packGuide(): string {
  return [
    `${PACK_FORMAT}: how to fill in a file`,
    "",
    ...PACK_INSTRUCTIONS.map((t, i) => `${i + 1}. ${t}`),
    "",
    "If you ask another tool to fill this in, give it only this guide and the blank template. For example:",
    "\"Fill in this template with public or hypothetical planning assumptions only. Include units, dates and sources. Leave unknown cells blank. Use no personal data and no formulas.\"",
    "Check what it gives you against the sources: a figure isn't verified because a tool wrote it.",
    "",
    "Columns (* means required), in this order, as CSV (UTF-8) or as the Assumptions sheet of the Excel template:",
    ...PACK_COLUMNS.map((c) => `- ${header(c)}: ${c.help}`),
    "",
    "Measures:",
    ...Object.entries(MEASURE_LABELS).map(([k, l]) => `- ${l}. ${useText(k as PackMeasure)}`),
    "",
    `Kinds of figure: ${Object.values(ROW_TYPE_LABELS).join(", ")}.`,
    `Basis: ${Object.values(VALUE_BASIS_LABELS).join(", ")}.`,
    `One pack in each file, up to ${MAX_PACK_ROWS.toLocaleString("en-GB")} rows.`,
    "",
  ].join("\r\n");
}

function rowText(pack: AssumptionPack, r: PackRow): Record<ColumnKey, string> {
  return {
    packKey: pack.packKey,
    packName: pack.name,
    packVersion: pack.version,
    rowKey: r.rowKey,
    scenario: r.scenario,
    measure: MEASURE_LABELS[r.measure],
    value: r.value,
    unit: r.unit,
    currency: r.currency ?? "",
    place: r.place,
    from: r.from ?? "",
    until: r.until ?? "",
    type: ROW_TYPE_LABELS[r.type],
    valueBasis: VALUE_BASIS_LABELS[r.valueBasis],
    source: r.source,
    reference: r.reference,
    sourceDate: r.sourceDate ?? "",
    notes: r.notes,
  };
}

export function exportPackCsv(pack: AssumptionPack): string {
  return writeCsv([
    PACK_COLUMNS.map((c) => textCell(header(c))),
    ...pack.rows.map((r) => {
      const t = rowText(pack, r);
      return PACK_COLUMNS.map((c): CsvCell => (t[c.key] === "" ? null : c.key === "value" ? numberCell(t.value) : textCell(t[c.key])));
    }),
  ]);
}

export function exportPackXlsx(pack: AssumptionPack, now: Date): Uint8Array {
  const rows = pack.rows.map((r) => {
    const t = rowText(pack, r);
    return PACK_COLUMNS.map((c): XlsxCell => {
      if (t[c.key] === "") return null;
      if (c.key === "value") return { number: t.value };
      if (c.key === "from" || c.key === "until" || c.key === "sourceDate") return { date: t[c.key] as LocalDate };
      return { text: t[c.key] };
    });
  });
  return workbook(rows, `Assumption pack: ${pack.name}, version ${pack.version}`, now);
}

// ── Reading ─────────────────────────────────────────────────────────────────

interface RawCell {
  readonly text: string;
  /** A formula, or an error value: refused. */
  readonly bad: string | null;
  /** Already a date (a date cell in Excel). */
  readonly date: LocalDate | null;
}
interface RawRow {
  readonly row: number;
  readonly cells: ReadonlyMap<ColumnKey, RawCell>;
}

export type PackRowStatus = "new" | "changed" | "unchanged" | "conflict" | "error";
export const PACK_ROW_STATUS_LABELS: Record<PackRowStatus, string> = { new: "New", changed: "Changed", unchanged: "No change", conflict: "Clashes", error: "Can't import" };

export interface PackPreviewRow {
  readonly row: number;
  readonly status: PackRowStatus;
  readonly data: PackRow | null;
  /** What to show when the row couldn't be read. */
  readonly label: string;
  /** Problems, then things to check. */
  readonly messages: readonly string[];
  /** What it can change, or why it's for reference only. */
  readonly use: string | null;
}

export interface PackPreview {
  readonly fileName: string;
  /** Why nothing can be imported, or null. */
  readonly refused: string | null;
  readonly pack: { readonly packKey: string; readonly name: string; readonly version: string } | null;
  readonly rows: readonly PackPreviewRow[];
  readonly warnings: readonly string[];
  readonly counts: Readonly<Record<PackRowStatus, number>>;
}

const norm = (s: string) => s.toLowerCase().replace(/\s+/g, " ").replace(/\s*\*$/, "").trim();
const clean = (s: string) => s.normalize("NFC").replace(/[\s\u0000-\u001f\u007f-\u009f]+/g, " ").trim();
const LONG_NUMBER = /\d{6,}/;

/** ISO (YYYY-MM-DD) or UK (DD/MM/YYYY) dates only. */
function readDate(text: string): LocalDate | null {
  if (isLocalDate(text)) return text;
  const uk = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(text);
  if (!uk) return null;
  const [day, month, year] = [Number(uk[1]), Number(uk[2]), Number(uk[3])];
  return month >= 1 && month <= 12 && year >= 1900 && day >= 1 && day <= daysInMonth(year, month) ? fromParts(year, month, day) : null;
}

function excelCell(c: ReadCell): RawCell {
  if (c.kind === "formula") return { text: "", bad: "has a formula. Type the value instead", date: null };
  if (c.kind === "error") return { text: "", bad: "has an error", date: null };
  if (c.kind === "bool") return { text: c.value ? "Yes" : "No", bad: null, date: null };
  if (c.kind === "text") return { text: clean(c.text), bad: null, date: null };
  if (c.date) return { text: c.raw, bad: null, date: dateFromSerial(c.value) };
  // Excel keeps 3.5% as 0.035, and 3.3 as 3.3000000000000003.
  const n = Number((c.percent ? c.value * 100 : c.value).toFixed(6));
  return { text: Math.abs(n) >= 1e9 ? c.raw : n.toFixed(6).replace(/\.?0+$/, ""), bad: null, date: null };
}

/** The apostrophe the app's own CSV export adds in front of text that looks like a formula. */
const csvCell = (s: string): RawCell => ({ text: clean(/^'[=+\-@]/.test(s) ? s.slice(1) : s), bad: null, date: null });

interface Grid {
  readonly row: number;
  readonly cells: ReadonlyMap<number, RawCell>;
}

function fromGrid(grid: readonly Grid[]): { rows: RawRow[]; refused: string | null; warnings: string[] } {
  const known = new Map(PACK_COLUMNS.map((c) => [norm(c.header), c]));
  const at = grid.findIndex((g) => [...g.cells.values()].filter((c) => known.has(norm(c.text))).length >= 3);
  if (at < 0) return { rows: [], refused: "The column headings weren't found. Download the blank template and fill that in.", warnings: [] };
  const mapping = new Map<number, ColumnKey>();
  const warnings: string[] = [];
  for (const [i, c] of (grid[at] as Grid).cells) {
    const col = known.get(norm(c.text));
    if (col && [...mapping.values()].includes(col.key)) return { rows: [], refused: `The column "${col.header}" appears twice.`, warnings };
    if (col) mapping.set(i, col.key);
    else if (c.text !== "") warnings.push(`The column "${[...c.text].slice(0, 60).join("")}" isn't part of the format, so it was ignored.`);
  }
  const missing = PACK_COLUMNS.filter((c) => c.required && ![...mapping.values()].includes(c.key));
  if (missing.length > 0) return { rows: [], refused: `Required column${missing.length === 1 ? "" : "s"} missing: ${missing.map((c) => c.header).join(", ")}.`, warnings };
  const rows = grid.slice(at + 1).flatMap((g): RawRow[] => {
    const cells = new Map<ColumnKey, RawCell>();
    for (const [i, key] of mapping) {
      const c = g.cells.get(i);
      if (c && (c.text !== "" || c.bad)) cells.set(key, c);
    }
    return cells.size > 0 ? [{ row: g.row, cells }] : [];
  });
  return { rows, refused: null, warnings };
}

function fromVocabulary<K extends string>(labels: Record<K, string>, text: string): K | null {
  const t = norm(text);
  return (Object.entries(labels) as [K, string][]).find(([k, l]) => norm(k) === t || norm(l) === t)?.[0] ?? null;
}

/** One row checked: its data, or what's wrong with it. */
function checkRow(raw: RawRow, home: CurrencyCode, today: LocalDate): { data: PackRow | null; errors: string[]; notes: string[] } {
  const errors: string[] = [];
  const notes: string[] = [];
  const get = (key: ColumnKey) => raw.cells.get(key)?.text ?? "";
  for (const c of PACK_COLUMNS) {
    const cell = raw.cells.get(c.key);
    if (cell?.bad) errors.push(`${c.header} ${cell.bad}.`);
    else if (c.required && get(c.key) === "") errors.push(`${c.header} is missing.`);
    else if ([...get(c.key)].length > c.max && !cell?.date) errors.push(`${c.header} is longer than ${c.max} characters.`);
  }
  const dateOf = (key: "from" | "until" | "sourceDate", label: string): LocalDate | null => {
    const cell = raw.cells.get(key);
    if (!cell || cell.bad) return null;
    const d = cell.date ?? readDate(cell.text);
    if (!d) errors.push(`${label} isn't a date. Use YYYY-MM-DD.`);
    return d;
  };
  const from = dateOf("from", "From");
  const until = dateOf("until", "Until");
  const sourceDate = dateOf("sourceDate", "Source date");
  if (from && until && until < from) errors.push("Until is before From.");
  const measure = fromVocabulary(MEASURE_LABELS, get("measure"));
  if (!measure && get("measure")) errors.push(`"${get("measure")}" isn't a measure in the list.`);
  const type = fromVocabulary(ROW_TYPE_LABELS, get("type"));
  if (!type && get("type")) errors.push(`"${get("type")}" isn't a kind of figure in the list.`);
  const valueBasis = get("valueBasis") === "" ? "not-stated" : fromVocabulary(VALUE_BASIS_LABELS, get("valueBasis"));
  if (!valueBasis) errors.push(`"${get("valueBasis")}" isn't a basis in the list.`);
  const code = get("currency").toUpperCase();
  const currency = code === "" ? null : isCurrencyCode(code) ? code : null;
  if (code !== "" && !currency) errors.push(`"${get("currency")}" isn't a currency code.`);

  const value = get("value").replace("−", "-").replace(/^\+/, "").replace(/\s*%$/, "").replace(/(\.\d*?)0+$/, "$1").replace(/\.$/, "");
  const use = measure ? MEASURE_USE[measure] : undefined;
  const n = Number(value);
  if (get("value") !== "") {
    if (!PACK_VALUE_TEXT.test(value)) errors.push("Value isn't a plain number with up to 6 decimals.");
    else if (use) {
      const unit = norm(get("unit")).replace(/per year|p\.?a\.?$/, "a year").replace("percent", "%").replace(/%\s*/, "% ").trim();
      if (get("unit") !== "" && unit !== use.unit) errors.push(`Unit must be "${use.unit}" for ${MEASURE_LABELS[measure as PackMeasure].toLowerCase()}.`);
      if (use.unit === "% change" && (n < -100 || n > MAX_CHANGE_PERCENT || (measure === "fx-change" && n === -100))) errors.push(`Value must be between −100 and ${MAX_CHANGE_PERCENT}.`);
      else if (use.unit === "% change" && Number(n.toFixed(2)) !== n) errors.push("Value can have up to 2 decimals.");
      if (use.unit === "% a year" && !RETURN_TEXT.test(value)) errors.push("Value must be under 1,000, with up to 4 decimals.");
      else if (use.unit === "% a year" && n <= -100) errors.push("Value must be above −100.");
      else if (use.unit === "% a year" && n < 0 && measure !== "investment-return") errors.push("The app can't use a negative rate here. Use 0, or keep it as a published fact under Other.");
      if (n !== 0 && Math.abs(n) < 0.5) notes.push(`Check this: ${value} is read as ${value}%, not ${Number((n * 100).toFixed(4))}%.`);
    }
  }
  if (measure === "fx-change" && currency === null && code === "") errors.push("Currency is missing: say which currency moves.");
  if (measure === "fx-change" && currency === home) errors.push(`Use the other currency: your household's figures are in ${home}. +10 means one unit of it costs 10% more ${home}.`);
  if (measure === "fx-rate" && !/\bper\b/i.test(get("unit"))) notes.push("Say which way round the rate is in Unit, e.g. GHS per 1 GBP.");
  if (until && until < today) notes.push(`It ended on ${formatUkDate(until)}.`);
  if (type && type !== "hypothetical" && get("source") === "") notes.push("No source is given, so it can't be checked.");
  if (sourceDate && sourceDate < addMonths(today, -OLD_SOURCE_MONTHS)) notes.push(`Its source is from ${formatUkDate(sourceDate)}. Look for a newer one.`);
  if (sourceDate && sourceDate > today) notes.push("Its source date is in the future.");
  if (errors.length > 0 || !measure || !type || !valueBasis) return { data: null, errors, notes };
  return { data: { rowKey: get("rowKey"), scenario: get("scenario"), measure, value, unit: get("unit"), currency, place: get("place"), from, until, type, valueBasis, source: get("source"), reference: get("reference"), sourceDate, notes: get("notes") }, errors, notes };
}

const sameRow = (a: PackRow, b: PackRow) => (Object.keys(a) as (keyof PackRow)[]).every((k) => a[k] === b[k]);
const overlaps = (a: PackRow, b: PackRow) => (a.until === null || b.from === null || a.until >= b.from) && (b.until === null || a.from === null || b.until >= a.from);

const COUNTS = { new: 0, changed: 0, unchanged: 0, conflict: 0, error: 0 };

function preview(doc: WorkspaceDocument, fileName: string, read: ReturnType<typeof fromGrid>, today: LocalDate): PackPreview {
  const refuse = (refused: string, rows: readonly PackPreviewRow[] = [], pack: PackPreview["pack"] = null): PackPreview => ({ fileName, refused, pack, rows, warnings: read.warnings, counts: count(rows) });
  const count = (rows: readonly PackPreviewRow[]) => rows.reduce((c, r) => ({ ...c, [r.status]: c[r.status] + 1 }), { ...COUNTS });
  if (read.refused) return refuse(read.refused);
  if (read.rows.length === 0) return refuse("The file has no rows yet. Fill in the template, then import it.");
  if (read.rows.length > MAX_PACK_ROWS) return refuse(`A pack can have up to ${MAX_PACK_ROWS.toLocaleString("en-GB")} rows. This file has ${read.rows.length.toLocaleString("en-GB")}.`);
  const head = (key: "packKey" | "packName" | "packVersion") => read.rows.map((r) => r.cells.get(key)?.text ?? "").find((t) => t !== "") ?? "";
  const pack = { packKey: head("packKey"), name: head("packName"), version: head("packVersion") };
  for (const [what, text] of [["Pack ID", pack.packKey], ["Pack name", pack.name], ["Pack version", pack.version]] as const) {
    if (text === "") return refuse(`${what} is missing. It goes on every row.`);
    if ([...text].length > 200) return refuse(`${what} is longer than 200 characters.`);
    if (LONG_NUMBER.test(text)) return refuse(`${what} can't have 6 or more digits in a row, in case it's an account number. Write a date as 2027-01.`);
  }
  const versions = doc.assumptionPacks.filter((p) => p.packKey.toLowerCase() === pack.packKey.toLowerCase());
  const earlier = versions.at(-1) ?? null;
  const before = new Map(earlier?.rows.map((r) => [r.rowKey, r]));
  const accepted: { row: number; data: PackRow }[] = [];
  const rows = read.rows.map((raw): PackPreviewRow => {
    const { data, errors, notes } = checkRow(raw, doc.household.reportingCurrency, today);
    const label = [raw.cells.get("scenario")?.text, raw.cells.get("measure")?.text].filter(Boolean).join(": ") || "Row";
    const fail = (status: "error" | "conflict", messages: string[]): PackPreviewRow => ({ row: raw.row, status, data: null, label, messages, use: null });
    const sameAs = (key: "packKey" | "packName" | "packVersion", value: string) => (raw.cells.get(key)?.text ?? value) === value;
    if (!sameAs("packKey", pack.packKey) || !sameAs("packName", pack.name) || !sameAs("packVersion", pack.version)) errors.push("It has a different pack ID, name or version. Put one pack in each file.");
    if (!data || errors.length > 0) return fail("error", errors);
    const twin = accepted.find((a) => a.data.rowKey === data.rowKey);
    if (twin) return fail("error", [`Row ID "${data.rowKey}" is already used on row ${twin.row}.`]);
    const reference = referenceOnly(data);
    const clash = reference ? undefined : accepted.find((a) => !referenceOnly(a.data) && a.data.scenario === data.scenario && a.data.measure === data.measure && a.data.currency === data.currency && a.data.place === data.place && overlaps(a.data, data));
    if (clash) return fail("conflict", [`Its dates overlap row ${clash.row}, which sets the same figure for "${data.scenario}". Give them different dates, or different scenario names.`]);
    accepted.push({ row: raw.row, data });
    const old = before.get(data.rowKey);
    return { row: raw.row, status: !old ? "new" : sameRow(old, data) ? "unchanged" : "changed", data, label, messages: notes, use: reference ?? MEASURE_USE[data.measure]?.affects ?? null };
  });
  const existing = versions.find((p) => p.version.toLowerCase() === pack.version.toLowerCase());
  if (existing) {
    const identical = existing.rows.length === accepted.length && existing.rows.every((r, i) => sameRow(r, (accepted[i] as { data: PackRow }).data));
    return refuse(identical ? "You've already imported this version, and nothing in it has changed." : `You've already imported version ${pack.version}, with different figures. Give this file a new version, so the earlier one is kept.`, rows, pack);
  }
  if (accepted.length === 0) return refuse("None of the rows can be imported. Fix the problems below and import the file again.", rows, pack);
  return { fileName, refused: null, pack, rows, warnings: read.warnings, counts: count(rows) };
}

/** Read and check a CSV or Excel file. Nothing is saved. */
export async function readPack(doc: WorkspaceDocument, bytes: Uint8Array, fileName: string, today: LocalDate): Promise<PackPreview> {
  const name = [...clean(fileName)].slice(-200).join("") || "pack";
  const refuse = (refused: string): PackPreview => preview(doc, name, { rows: [], refused, warnings: [] }, today);
  if (bytes.length > MAX_PACK_BYTES) return refuse(`The file is larger than ${MAX_PACK_BYTES / 1024 / 1024} MB. An assumption pack is much smaller.`);
  const zip = bytes[0] === 0x50 && bytes[1] === 0x4b;
  try {
    if (zip) {
      if (/\.(xlsm|xltm|xlsb)$/i.test(name)) return refuse("Files with macros aren't read. Save it as an .xlsx file.");
      const sheets: ReadSheet[] = await readXlsx(bytes);
      const sheet = sheets.find((s) => s.name === SHEET);
      if (!sheet) return refuse(`The workbook has no "${SHEET}" sheet. Download the blank template and fill that in.`);
      const grid = [...sheet.rows.entries()].sort((a, b) => a[0] - b[0]).map(([row, cells]): Grid => ({ row, cells: new Map([...cells].map(([i, c]) => [i, excelCell(c)])) }));
      return preview(doc, name, fromGrid(grid), today);
    }
    const { rows } = parseCsv(decodeText(bytes).text);
    return preview(doc, name, fromGrid(rows.map((r) => ({ row: r.row, cells: new Map(r.cells.map((c, i) => [i, csvCell(c)])) }))), today);
  } catch (e) {
    return refuse(e instanceof Error ? e.message : "This file couldn't be read.");
  }
}

// ── The store ───────────────────────────────────────────────────────────────

/** Save the rows that passed the checks as a new pack version, switched off. */
export function importPack(doc: WorkspaceDocument, p: PackPreview, now: Date = new Date()): { doc: WorkspaceDocument; pack: AssumptionPack } {
  if (p.refused || !p.pack) throw new ChangeError(p.refused ?? "This file can't be imported.");
  const identity = p.pack;
  if (doc.assumptionPacks.length >= MAX_PACKS) throw new ChangeError(`Up to ${MAX_PACKS} packs. Remove some you no longer need.`);
  if (doc.assumptionPacks.some((x) => x.packKey.toLowerCase() === identity.packKey.toLowerCase() && x.version.toLowerCase() === identity.version.toLowerCase())) throw new ChangeError("You've already imported this version.");
  const rows = p.rows.flatMap((r) => (r.data ? [r.data] : []));
  const pack: AssumptionPack = { id: newId("assumptionPack"), ...identity, fileName: p.fileName, importedAt: now.toISOString(), enabled: false, rows };
  return { doc: appendAudit({ ...doc, assumptionPacks: [...doc.assumptionPacks, pack] }, "pack.imported", `An assumption pack imported with ${rows.length} row${rows.length === 1 ? "" : "s"}, switched off.`, now), pack };
}

export function setPackEnabled(doc: WorkspaceDocument, id: Id<"assumptionPack">, enabled: boolean, now: Date = new Date()): WorkspaceDocument {
  if (!doc.assumptionPacks.some((p) => p.id === id)) throw new ChangeError("That pack has been removed.");
  return appendAudit({ ...doc, assumptionPacks: doc.assumptionPacks.map((p) => (p.id === id ? { ...p, enabled } : p)) }, "pack.changed", `An assumption pack switched ${enabled ? "on" : "off"}.`, now);
}

/** Saved scenarios keep their own copy of what came from the pack. */
export function removePack(doc: WorkspaceDocument, id: Id<"assumptionPack">, now: Date = new Date()): WorkspaceDocument {
  if (!doc.assumptionPacks.some((p) => p.id === id)) throw new ChangeError("That pack has been removed.");
  return appendAudit({ ...doc, assumptionPacks: doc.assumptionPacks.filter((p) => p.id !== id) }, "pack.removed", "An assumption pack removed.", now);
}

// ── From a pack to a scenario ───────────────────────────────────────────────

export interface PackUse {
  readonly changes: readonly ScenarioChange[];
  readonly pack: ScenarioPackRef;
  /** Rows that made no change, and why. */
  readonly unused: readonly { readonly row: PackRow; readonly reason: string }[];
}

export const packScenarioNames = (pack: AssumptionPack): string[] => [...new Set(pack.rows.map((r) => r.scenario))];

/** The changes one of the pack's scenarios makes to this household's plan, for the owner to look over and save. */
export function packChanges(doc: WorkspaceDocument, pack: AssumptionPack, scenario: string, today: LocalDate): PackUse {
  if (!pack.enabled) throw new ChangeError("Switch the pack on before using it.");
  const changes: ScenarioChange[] = [];
  const unused: { row: PackRow; reason: string }[] = [];
  const skip = (row: PackRow, reason: string) => void unused.push({ row, reason });
  const usable = new Map<PackMeasure, PackRow[]>();
  for (const row of pack.rows.filter((r) => r.scenario === scenario)) {
    const reference = referenceOnly(row);
    if (reference) skip(row, reference);
    else if (row.until !== null && row.until <= today) skip(row, `It ended on ${formatUkDate(row.until)}.`);
    else usable.set(row.measure, [...(usable.get(row.measure) ?? []), row]);
  }
  const rowsOf = (m: PackMeasure) => [...(usable.get(m) ?? [])].sort((a, b) => ((a.from ?? "") < (b.from ?? "") ? -1 : 1));
  const startOf = (r: PackRow) => (r.from !== null && r.from > today ? r.from : addDays(today, 1));
  const places = (rows: readonly PackRow[]) => new Set(rows.map((r) => r.place.toLowerCase())).size > 1;
  const severalPlaces = "The pack has this for more than one place, and the app can't tell which is yours. Add the one you want to the scenario yourself.";

  const inflation = rowsOf("household-inflation");
  if (places(inflation)) inflation.forEach((r) => skip(r, severalPlaces));
  else if (inflation.length > 0) {
    const planned = doc.planning.inflationRate;
    const now = inflation.find((r) => r.from === null || r.from <= today);
    const first = inflation[0] as PackRow;
    // Outside the pack's dates the plan's own rate applies, where there is one.
    const periods = new Map<LocalDate, string>();
    for (const r of inflation) {
      if (r !== now && r.from !== null && (planned !== null || r !== first)) periods.set(r.from, r.value);
      if (r.until !== null && planned !== null && !inflation.some((x) => x.from === addDays(r.until as LocalDate, 1))) periods.set(addDays(r.until, 1), planned);
    }
    changes.push({ kind: "inflation", rate: now?.value ?? planned ?? first.value, periods: [...periods].map(([from, rate]) => ({ from, rate })).sort((a, b) => (a.from < b.from ? -1 : 1)) });
  }

  const goalChange = (goalId: Id<"goal">, patch: Partial<Extract<ScenarioChange, { kind: "goal" }>>) => changes.push({ kind: "goal", goalId, costPercent: 0, shiftMonths: 0, monthlySaving: null, assumedReturn: null, inflationRate: null, ...patch });
  const perGoal = (measure: PackMeasure, goals: WorkspaceDocument["goals"], none: string, patch: (r: PackRow) => Parameters<typeof goalChange>[1]) => {
    const rows = rowsOf(measure);
    const [first, ...rest] = rows;
    if (!first) return;
    if (places(rows)) return rows.forEach((r) => skip(r, severalPlaces));
    if (goals.length === 0) return rows.forEach((r) => skip(r, none));
    rest.forEach((r) => skip(r, "A goal can have one rate for its whole life, so only the first is used."));
    goals.forEach((g) => goalChange(g.id, patch(first)));
  };
  const active = doc.goals.filter((g) => g.status === "active");
  perGoal("education-inflation", active.filter((g) => g.kind === "education"), "You have no active education goals.", (r) => ({ inflationRate: r.value }));
  perGoal("investment-return", active.filter((g) => g.assumedReturn !== null), "None of your goals has an assumed return to change.", (r) => ({ assumedReturn: r.value }));

  for (const [measure, kind] of [["income-change", "income"], ["everyday-change", "everyday"]] as const) {
    for (const r of rowsOf(measure)) {
      if (Number(r.value) === 0) skip(r, "It makes no change (0%).");
      else if (kind === "income") changes.push({ kind, seriesId: null, percent: Number(r.value), from: startOf(r), until: r.until });
      else changes.push({ kind, percent: Number(r.value), from: startOf(r), until: r.until });
    }
  }

  const mortgages = doc.liabilities.filter((l) => l.type === "mortgage" && l.status === "active" && l.terms !== null);
  const used = new Set<string>();
  for (const r of rowsOf("mortgage-rate")) {
    const fits = mortgages.filter((l) => (r.currency === null || r.currency === l.currency) && !used.has(l.id));
    if (fits.length === 0) {
      skip(r, mortgages.length === 0 ? "You have no active mortgage with its terms entered." : used.size > 0 ? "A scenario changes a mortgage's rate once, so only the first is used." : `You have no mortgage in ${r.currency}.`);
      continue;
    }
    for (const l of fits) {
      // A fixed rate is a fact: the assumption starts when it ends.
      const fixEnds = nextRateChange(l.terms?.ratePeriods ?? [], today)?.date ?? null;
      const from = startOf(r);
      changes.push({ kind: "loan-rate", debtId: l.id, from: fixEnds !== null && fixEnds > from ? fixEnds : from, rate: r.value });
      used.add(l.id);
    }
  }

  for (const r of rowsOf("fx-change")) {
    const currency = r.currency as CurrencyCode;
    if (!doc.fxRates.some((x) => x.from === currency || x.to === currency)) skip(r, `You have no exchange rate for ${currency} to move. Add one in Reconciliation → Exchange rates.`);
    else if (changes.some((c) => c.kind === "fx" && c.currency === currency)) skip(r, "A scenario moves each currency once, so only the first is used.");
    else if (currency === doc.household.reportingCurrency) skip(r, `Your figures are in ${currency}.`);
    else changes.push({ kind: "fx", currency, percent: Number(r.value) });
  }
  return { changes, pack: { packKey: pack.packKey, name: pack.name, version: pack.version }, unused };
}
