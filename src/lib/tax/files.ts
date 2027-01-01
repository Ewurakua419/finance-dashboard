/**
 * Tax-year files (PRD §11.3 "official reference inputs maintained by tax
 * year"): a template the owner fills in once a year, a checked preview and
 * an import. Files are untrusted: formulas are refused and never run, and
 * links are kept as plain text. Nothing is ever looked up online.
 */
import { decodeText, numberCell, parseCsv, textCell, writeCsv, type CsvCell } from "../csv";
import { daysInMonth, formatUkDate, fromParts, isLocalDate, type LocalDate } from "../dates";
import { writeXlsx, type XlsxCell, type XlsxSheet } from "../export/xlsx";
import { dateFromSerial, MAX_XLSX_BYTES, readXlsx, type ReadCell } from "../export/xlsx-read";
import { newId } from "../ids";
import { ChangeError } from "../ledger/errors";
import { appendAudit } from "../workspace/document";
import { DECISION_TEXT_MAX, MAX_TAX_YEARS, TAX_VALUE_TEXT, TAX_YEAR_TEXT, type TaxKey, type TaxYearFigures, type TaxYearStatus, type WorkspaceDocument } from "../workspace/schema";
import { TAX_PARAMETERS, TAX_STATUS_LABELS, parameter } from "./parameters";
import { BUILT_IN_YEARS, type BuiltInYear } from "./years";

export const TAX_YEAR_FORMAT = "Tax year figures v1";
export const MAX_TAX_FILE_BYTES = MAX_XLSX_BYTES;
const SHEET = "Tax year";

export const TAX_YEAR_INSTRUCTIONS: readonly string[] = [
  "Fill in one file for each tax year, from the official pages on GOV.UK. It has no personal information in it.",
  "In the first rows, enter the tax year, whether the figures are official, where they came from and the date you checked them.",
  "Then type each figure in the Value column. Amounts are in pounds, without commas. 20 means 20%, not 0.2.",
  "Leave anything you can't find blank: don't guess. The app says when something it needs is missing.",
  "Type values, not formulas. Import the file in Pay & retirement → Tax years. You'll see every figure before it's saved.",
];

interface FileFacts {
  readonly year: string;
  readonly status: TaxYearStatus;
  readonly source: string;
  readonly checkedOn: LocalDate | null;
  readonly values: ReadonlyMap<TaxKey, string>;
}
const FACTS = [
  ["Tax year", "e.g. 2027/28"],
  ["Status", `${Object.values(TAX_STATUS_LABELS).join(", or ")}`],
  ["Source", "Where the figures came from"],
  ["Checked on", "YYYY-MM-DD"],
] as const;
const HEADERS = ["Section", "Figure", "Value", "Unit", "What it is", "Key"] as const;

const factValues = (f: FileFacts | null): string[] => (f ? [f.year, TAX_STATUS_LABELS[f.status], f.source, f.checkedOn ?? ""] : ["", "", "", ""]);

function csvOf(f: FileFacts | null): string {
  const facts = factValues(f);
  const rows: CsvCell[][] = FACTS.map(([label, help], i) => [textCell(label), textCell(""), facts[i] === "" ? null : textCell(facts[i] as string), textCell(""), textCell(help), textCell("")]);
  rows.push([], HEADERS.map(textCell));
  for (const p of TAX_PARAMETERS) {
    const v = f?.values.get(p.key);
    rows.push([textCell(p.group), textCell(p.label), v === undefined ? null : numberCell(v), textCell(p.unit), textCell(`${p.optional ? "Only if it applies that year. " : ""}${p.help}`.trim()), textCell(p.key)]);
  }
  return writeCsv(rows);
}

function xlsxOf(f: FileFacts | null, now: Date): Uint8Array {
  const title = f ? `Tax year figures: ${f.year}` : "Tax year figures: blank template";
  const facts = factValues(f);
  const sheet: XlsxSheet = {
    name: SHEET,
    columns: [26, 46, 16, 8, 70, 30].map((width, i) => ({ header: HEADERS[i] as string, width })),
    rows: [
      ...FACTS.map(([label, help], i): XlsxCell[] => [{ text: label }, null, facts[i] === "" ? null : { text: facts[i] as string }, null, { text: help, wrap: true }, null]),
      ...TAX_PARAMETERS.map((p): XlsxCell[] => {
        const v = f?.values.get(p.key);
        return [{ text: p.group }, { text: p.label }, v === undefined ? null : { number: v }, { text: p.unit }, { text: `${p.optional ? "Only if it applies that year. " : ""}${p.help}`.trim(), wrap: true }, { text: p.key }];
      }),
    ],
  };
  const guide: XlsxCell[][] = [["Format", TAX_YEAR_FORMAT], ...TAX_YEAR_INSTRUCTIONS.map((t, i) => [`Step ${i + 1}`, t])].map(([a, b]) => [{ text: a as string }, { text: b as string, wrap: true }]);
  return writeXlsx([{ name: "Instructions", preamble: [title], columns: [{ header: "Item", width: 16 }, { header: "Details", width: 100 }], rows: guide }, sheet], { title, createdAt: now });
}

const factsOf = (t: TaxYearFigures): FileFacts => ({ ...t, values: new Map(t.values.map((v) => [v.key, v.value])) });
const builtInFacts = (b: BuiltInYear): FileFacts => ({ year: b.year, status: "official", source: b.source, checkedOn: b.checkedOn, values: new Map(Object.entries(b.values) as [TaxKey, string][]) });
/** The owner's figures for a year, or the built-in ones. */
function factsFor(doc: WorkspaceDocument, year: string): FileFacts {
  const own = doc.taxYears.find((t) => t.year === year);
  const built = BUILT_IN_YEARS.find((b) => b.year === year);
  if (!own && !built) throw new ChangeError(`There are no figures for ${year}.`);
  return own ? factsOf(own) : builtInFacts(built as BuiltInYear);
}

export const taxYearTemplateCsv = (): string => csvOf(null);
export const taxYearTemplateXlsx = (now: Date): Uint8Array => xlsxOf(null, now);
export const exportTaxYearCsv = (doc: WorkspaceDocument, year: string): string => csvOf(factsFor(doc, year));
export const exportTaxYearXlsx = (doc: WorkspaceDocument, year: string, now: Date): Uint8Array => xlsxOf(factsFor(doc, year), now);

// ── Reading ─────────────────────────────────────────────────────────────────

interface Cell {
  readonly text: string;
  readonly bad: string | null;
  readonly date: LocalDate | null;
}
type Row = ReadonlyMap<number, Cell>;

export interface TaxFigureRow {
  readonly key: TaxKey;
  readonly value: string | null;
  /** The figure used for the closest earlier year, to compare with. */
  readonly before: string | null;
  readonly problem: string | null;
  /** Something to look at twice. */
  readonly check: string | null;
}

export interface TaxYearPreview {
  readonly fileName: string;
  readonly refused: string | null;
  readonly facts: { readonly year: string; readonly status: TaxYearStatus; readonly source: string; readonly checkedOn: LocalDate | null } | null;
  /** The year the "before" figures belong to. */
  readonly comparedWith: string | null;
  readonly rows: readonly TaxFigureRow[];
  readonly warnings: readonly string[];
}

const norm = (s: string) => s.toLowerCase().replace(/\s+/g, " ").trim();
const clean = (s: string) => s.normalize("NFC").replace(/[\s\u0000-\u001f\u007f-\u009f]+/g, " ").trim();

function excelCell(c: ReadCell): Cell {
  if (c.kind === "formula") return { text: "", bad: "has a formula. Type the value instead.", date: null };
  if (c.kind === "error") return { text: "", bad: "has an error.", date: null };
  if (c.kind === "bool") return { text: c.value ? "Yes" : "No", bad: null, date: null };
  if (c.kind === "text") return { text: clean(c.text), bad: null, date: null };
  if (c.date) return { text: c.raw, bad: null, date: dateFromSerial(c.value) };
  const n = Number((c.percent ? c.value * 100 : c.value).toFixed(4));
  return { text: Math.abs(n) >= 1e9 ? c.raw : n.toFixed(4).replace(/\.?0+$/, ""), bad: null, date: null };
}

function readDate(c: Cell | undefined): LocalDate | null {
  if (!c) return null;
  if (c.date) return c.date;
  if (isLocalDate(c.text)) return c.text;
  const uk = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(c.text);
  if (!uk) return null;
  const [day, month, year] = [Number(uk[1]), Number(uk[2]), Number(uk[3])];
  return month >= 1 && month <= 12 && year >= 1900 && year <= 2200 && day >= 1 && day <= daysInMonth(year, month) ? fromParts(year, month, day) : null;
}

function check(doc: WorkspaceDocument, fileName: string, grid: readonly Row[], today: LocalDate): TaxYearPreview {
  const warnings: string[] = [];
  const refuse = (refused: string, rows: readonly TaxFigureRow[] = [], facts: TaxYearPreview["facts"] = null): TaxYearPreview => ({ fileName, refused, facts, comparedWith: null, rows, warnings });
  const heading = grid.map((r) => new Map([...r].map(([i, c]) => [norm(c.text), i]))).find((h) => h.has("key") && h.has("value"));
  const keyAt = heading?.get("key");
  const valueAt = heading?.get("value");
  if (keyAt === undefined || valueAt === undefined) return refuse("The Key and Value columns weren't found. Download the blank template and fill that in.");
  const fact = (label: string) => grid.find((r) => norm(r.get(0)?.text ?? "") === norm(label))?.get(valueAt);
  const yearText = (fact("Tax year")?.text ?? "").replace(/^(20\d{2})\s*[-–/]\s*(?:20)?(\d{2})$/, "$1/$2");
  const m = TAX_YEAR_TEXT.exec(yearText);
  if (!m || Number(m[2]) !== (Number(m[1]) + 1) % 100) return refuse("Enter the tax year in the first rows, like 2027/28.");
  const statusText = norm(fact("Status")?.text ?? "");
  const status = (Object.entries(TAX_STATUS_LABELS) as [TaxYearStatus, string][]).find(([k, l]) => statusText === k || statusText === norm(l))?.[0];
  if (!status) return refuse(`Enter the status in the first rows: ${Object.values(TAX_STATUS_LABELS).join(", or ")}.`);
  const source = fact("Source")?.text ?? "";
  if ([...source].length > DECISION_TEXT_MAX) return refuse(`Keep the source to ${DECISION_TEXT_MAX} characters.`);
  const checkedCell = fact("Checked on");
  const checkedOn = readDate(checkedCell);
  if (checkedCell && checkedCell.text !== "" && !checkedOn) return refuse("The date you checked the figures isn't a date. Use YYYY-MM-DD.");
  if (checkedOn && checkedOn > today) warnings.push(`The date checked, ${formatUkDate(checkedOn)}, is in the future.`);
  if (source === "") warnings.push("No source is given, so the figures can't be checked later.");
  const facts = { year: yearText, status, source, checkedOn };

  const byKey = new Map<string, Cell>();
  const known = new Set<string>(TAX_PARAMETERS.map((p) => p.key));
  for (const r of grid) {
    const key = r.get(keyAt)?.text ?? "";
    if (key === "" || norm(key) === "key") continue;
    if (!known.has(key)) warnings.push(`"${[...key].slice(0, 40).join("")}" isn't a figure the app uses, so it was ignored.`);
    else if (byKey.has(key)) return refuse(`"${parameter(key as TaxKey).label}" is in the file twice.`);
    else byKey.set(key, r.get(valueAt) ?? { text: "", bad: null, date: null });
  }
  const earlier = [...new Set([...doc.taxYears.map((t) => t.year), ...BUILT_IN_YEARS.map((b) => b.year)])].filter((y) => y <= yearText).sort().at(-1) ?? null;
  const before = earlier === null ? null : factsFor(doc, earlier).values;
  const rows = TAX_PARAMETERS.map((p): TaxFigureRow => {
    const cell = byKey.get(p.key);
    const was = before?.get(p.key) ?? null;
    const base = { key: p.key, before: was };
    if (!cell || (cell.text === "" && !cell.bad)) return { ...base, value: null, problem: null, check: p.optional || was === null ? null : "Blank: anything that needs it will say it's missing." };
    if (cell.bad || cell.date) return { ...base, value: null, problem: cell.bad ?? "is a date, not a number.", check: null };
    const value = cell.text.replace(/^£\s*/, "").replace(/\s*%$/, "").replace(/,(?=\d{3}(\D|$))/g, "").replace(/(\.\d*?)0+$/, "$1").replace(/\.$/, "");
    const n = Number(value);
    if (!TAX_VALUE_TEXT.test(value)) return { ...base, value: null, problem: "isn't a plain number.", check: null };
    if (p.unit === "£" && Number(n.toFixed(2)) !== n) return { ...base, value: null, problem: "has more than 2 decimals.", check: null };
    if (p.unit === "%" && n > 100) return { ...base, value: null, problem: "is more than 100%.", check: null };
    const old = was === null ? null : Number(was);
    const odd = p.unit === "%" ? (n > 0 && n < 1 ? `Read as ${value}%. Is that right?` : null) : old !== null && old > 0 && (n > old * 1.5 || n < old * 0.5) ? "Very different from before. Is it for the right period?" : null;
    return { ...base, value, problem: null, check: odd };
  });
  const limits = (name: string, keys: readonly TaxKey[]) => {
    const values = keys.map((k) => rows.find((r) => r.key === k)?.value ?? null);
    return values.every((v) => v !== null) && values.some((v, i) => i > 0 && Number(v) <= Number(values[i - 1])) ? `The ${name} limits must go up from one band to the next.` : null;
  };
  const wrong = limits("income tax", ["uk-basic-to", "uk-higher-to"]) ?? limits("Scottish income tax", ["scot-starter-to", "scot-basic-to", "scot-intermediate-to", "scot-higher-to", "scot-advanced-to"]);
  if (wrong) return refuse(wrong, rows, facts);
  if (rows.some((r) => r.problem)) return refuse("Fix the figures marked below, then import the file again.", rows, facts);
  if (!rows.some((r) => r.value !== null)) return refuse("The file has no figures yet. Fill in the Value column, then import it.", rows, facts);
  if (doc.taxYears.some((t) => t.year === yearText)) warnings.push(`This replaces the ${yearText} figures you imported before.`);
  else if (BUILT_IN_YEARS.some((b) => b.year === yearText)) warnings.push(`This is used instead of the built-in ${yearText} figures. Remove it to go back to them.`);
  return { fileName, refused: null, facts, comparedWith: earlier, rows, warnings };
}

/** Read and check a CSV or Excel file. Nothing is saved. */
export async function readTaxYear(doc: WorkspaceDocument, bytes: Uint8Array, fileName: string, today: LocalDate): Promise<TaxYearPreview> {
  const name = [...clean(fileName)].slice(-200).join("") || "tax year";
  const refuse = (refused: string): TaxYearPreview => ({ fileName: name, refused, facts: null, comparedWith: null, rows: [], warnings: [] });
  if (bytes.length > MAX_TAX_FILE_BYTES) return refuse(`The file is larger than ${MAX_TAX_FILE_BYTES / 1024 / 1024} MB. A tax year file is much smaller.`);
  try {
    if (bytes[0] === 0x50 && bytes[1] === 0x4b) {
      if (/\.(xlsm|xltm|xlsb)$/i.test(name)) return refuse("Files with macros aren't read. Save it as an .xlsx file.");
      const sheet = (await readXlsx(bytes)).find((s) => s.name === SHEET);
      if (!sheet) return refuse(`The workbook has no "${SHEET}" sheet. Download the blank template and fill that in.`);
      return check(doc, name, [...sheet.rows.entries()].sort((a, b) => a[0] - b[0]).map(([, cells]) => new Map([...cells].map(([i, c]) => [i, excelCell(c)]))), today);
    }
    const { rows } = parseCsv(decodeText(bytes).text);
    return check(doc, name, rows.map((r) => new Map(r.cells.map((c, i) => [i, { text: clean(/^'[=+\-@]/.test(c) ? c.slice(1) : c), bad: null, date: null }]))), today);
  } catch (e) {
    return refuse(e instanceof Error ? e.message : "This file couldn't be read.");
  }
}

/** Save the figures for a year, in place of any imported before. */
export function importTaxYear(doc: WorkspaceDocument, p: TaxYearPreview, now: Date = new Date()): { doc: WorkspaceDocument; year: TaxYearFigures } {
  if (p.refused || !p.facts) throw new ChangeError(p.refused ?? "This file can't be imported.");
  const facts = p.facts;
  const others = doc.taxYears.filter((t) => t.year !== facts.year);
  if (others.length >= MAX_TAX_YEARS) throw new ChangeError(`Up to ${MAX_TAX_YEARS} tax years.`);
  const values = p.rows.flatMap((r) => (r.value === null ? [] : [{ key: r.key, value: r.value }]));
  const year: TaxYearFigures = { id: newId("taxYear"), ...facts, fileName: p.fileName, importedAt: now.toISOString(), values };
  return { doc: appendAudit({ ...doc, taxYears: [...others, year].sort((a, b) => (a.year < b.year ? -1 : 1)) }, "tax-year.imported", `Tax figures for ${facts.year} imported (${values.length} figures).`, now), year };
}

export function removeTaxYear(doc: WorkspaceDocument, year: string, now: Date = new Date()): WorkspaceDocument {
  if (!doc.taxYears.some((t) => t.year === year)) throw new ChangeError(`You haven't imported any figures for ${year}.`);
  return appendAudit({ ...doc, taxYears: doc.taxYears.filter((t) => t.year !== year) }, "tax-year.removed", `Imported tax figures for ${year} removed.`, now);
}
