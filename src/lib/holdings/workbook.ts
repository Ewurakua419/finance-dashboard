/**
 * The household valuation workbook (PRD §9.2, §13.4, I-9): two different
 * actions, **Download blank entry template** and **Export / update my
 * household valuations**, and a validated re-import of either.
 *
 *  - One column schema (below) drives the template, the export, the
 *    Instructions sheet and the parser, so they can't drift apart.
 *  - The export is a formatted workbook, not a data dump: Assets,
 *    Liabilities, Valuation history, Interest rates, Money set aside,
 *    Mortgage schedule and a Summary whose totals, net position and property
 *    equity are real Excel formulas (Excel 2016 functions only: SUM, SUMIF,
 *    COUNTIF, INDEX/MATCH, IF, ROUND). Missing values say MISSING and are
 *    never written as zero. Inputs are shaded yellow; calculated cells are
 *    grey italic and are never read back. Account numbers are masked.
 *  - Re-import matches rows by stable ID only (never by name for an
 *    existing record), previews every row as new / update / unchanged /
 *    conflict / error before anything changes, never deletes and never loses
 *    history (a changed value becomes a correction that names the original),
 *    and is one undoable change. Formulas in input cells are refused, not
 *    evaluated. The same file imported twice changes nothing.
 */
import { formatUkDate, daysInMonth, fromParts, isLocalDate, toParts, type LocalDate } from "../dates";
import { columnName, headerRowOf, writeXlsx, type XlsxCell, type XlsxColumn, type XlsxSheet } from "../export/xlsx";
import { dateFromSerial, readXlsx, type ReadCell, type ReadSheet } from "../export/xlsx-read";
import type { Id } from "../ids";
import { accountLabel } from "../ledger/accounts";
import { ChangeError } from "../ledger/errors";
import { appendAudit } from "../workspace/document";
import { isCurrencyCode, minorUnitExponent, money, toDecimalString, type CurrencyCode } from "../money";
import { rateFor } from "../reconcile/match";
import {
  ACCESS_LEVELS,
  ASSET_CLASSES,
  ASSET_TYPES,
  DEBT_TYPES,
  PERCENT_TEXT,
  type Access,
  type AllocationSlice,
  type Asset,
  type AssetClass,
  type AssetType,
  type DebtType,
  type Earmark,
  type EarmarkKind,
  type EarmarkStatus,
  type HoldingStatus,
  type Liability,
  type RateKind,
  type RateSource,
  type Valuation,
  type ValuationSource,
  type WorkspaceDocument,
} from "../workspace/schema";
import { schedule } from "./amortise";
import { addEarmark, EARMARK_KIND_LABELS, EARMARK_STATUS_LABELS, setEarmarkStatus, updateEarmark, type EarmarkInput } from "./earmarks";
import {
  ACCESS_LABELS,
  addAsset,
  addDebt,
  ASSET_CLASS_LABELS,
  ASSET_TYPE_LABELS,
  correctValue,
  DEBT_TYPE_LABELS,
  effectiveValuations,
  recordValue,
  setRates,
  updateAsset,
  updateDebt,
  VALUATION_SOURCE_LABELS,
  type AssetInput,
  type DebtInput,
  type DebtTermsInput,
  type HoldingId,
  type RateInput,
  type ValueInput,
} from "./holdings";
import { positionAt, type Position, type PositionContext } from "./position";

/** Written in the Instructions sheet; the parser refuses any other format. */
export const WORKBOOK_FORMAT = "Household valuations v1";

// ── Vocabularies (labels in the workbook; keys accepted too) ───────────────

const HOLDING_STATUS_LABELS: Record<HoldingStatus, string> = { active: "Active", closed: "Closed" };
const REPAYMENT_LABELS = { repayment: "Repayment", "interest-only": "Interest-only", mixed: "Part and part" } as const;
const METHOD_LABELS = { monthly: "Monthly (rate ÷ 12)", daily: "Daily", unknown: "Not known" } as const;
const RATE_KIND_LABELS: Record<RateKind, string> = { fixed: "Fixed", variable: "Variable", tracker: "Tracker" };
const RATE_SOURCE_LABELS: Record<RateSource, string> = { supplied: "From the lender or provider", assumed: "My assumption" };
const YES_NO = { yes: "Yes", no: "No" } as const;

interface Vocabulary<K extends string> {
  readonly name: string;
  readonly labels: Record<K, string>;
}
const V = {
  assetType: { name: "Asset type", labels: ASSET_TYPE_LABELS } as Vocabulary<AssetType>,
  debtType: { name: "Debt type", labels: DEBT_TYPE_LABELS } as Vocabulary<DebtType>,
  access: { name: "Access", labels: ACCESS_LABELS } as Vocabulary<Access>,
  status: { name: "Status", labels: HOLDING_STATUS_LABELS } as Vocabulary<HoldingStatus>,
  source: { name: "Value source", labels: VALUATION_SOURCE_LABELS } as Vocabulary<ValuationSource>,
  yesNo: { name: "Yes or No", labels: YES_NO } as Vocabulary<"yes" | "no">,
  repayment: { name: "Repayment", labels: REPAYMENT_LABELS } as Vocabulary<keyof typeof REPAYMENT_LABELS>,
  method: { name: "Interest method", labels: METHOD_LABELS } as Vocabulary<keyof typeof METHOD_LABELS>,
  rateKind: { name: "Rate kind", labels: RATE_KIND_LABELS } as Vocabulary<RateKind>,
  rateSource: { name: "Rate source", labels: RATE_SOURCE_LABELS } as Vocabulary<RateSource>,
  earmarkKind: { name: "Set aside for", labels: EARMARK_KIND_LABELS } as Vocabulary<EarmarkKind>,
  earmarkStatus: { name: "Set-aside status", labels: EARMARK_STATUS_LABELS } as Vocabulary<EarmarkStatus>,
  assetClass: { name: "Investment kind", labels: ASSET_CLASS_LABELS } as Vocabulary<AssetClass>,
};
type VocabKey = keyof typeof V;
const VOCAB_ORDER = Object.keys(V) as VocabKey[];

/** Key from a label or key, case and spacing ignored; null when not recognised. */
function fromVocab<K extends string>(vocab: Vocabulary<K>, text: string): K | null {
  const norm = (s: string) => s.toLowerCase().replace(/\s+/g, " ").trim();
  const t = norm(text);
  for (const [key, label] of Object.entries(vocab.labels) as [K, string][]) if (norm(key) === t || norm(label) === t) return key;
  return null;
}

// ── The column schema ──────────────────────────────────────────────────────

type Kind = "id" | "text" | "date" | "money" | "rate" | "count" | "vocab" | "calc";
interface Col {
  readonly key: string;
  readonly header: string;
  readonly width: number;
  readonly kind: Kind;
  readonly vocab?: VocabKey;
  readonly required?: boolean;
  readonly help: string;
}
const col = (key: string, header: string, width: number, kind: Kind, help: string, extra: Partial<Col> = {}): Col => ({ key, header, width, kind, help, ...extra });

const ASSET_COLS: readonly Col[] = [
  col("id", "ID", 22, "id", "Stable ID. Leave blank to add a new asset; never change or copy it."),
  col("name", "Name", 28, "text", "A short name, e.g. Rainy day saver.", { required: true }),
  col("type", "Type", 26, "vocab", "Choose from the list.", { vocab: "assetType", required: true }),
  col("provider", "Provider", 20, "text", "Bank, platform or provider (optional)."),
  col("currency", "Currency", 10, "text", "Three-letter code, e.g. GBP.", { required: true }),
  col("owners", "Owners", 20, "text", "People's names as in the app, separated by ; (blank = household)."),
  col("access", "Access", 22, "vocab", "How soon the money can be used.", { vocab: "access", required: true }),
  col("accessNote", "Access note", 20, "text", "e.g. 95 days' notice (optional)."),
  col("status", "Status", 10, "vocab", "Active or Closed.", { vocab: "status", required: true }),
  col("openedOn", "Opened", 12, "date", "Date opened (optional)."),
  col("closedOn", "Closed", 12, "date", "Date closed (optional)."),
  col("inHousehold", "In household", 12, "vocab", "Yes to count it in the household's figures.", { vocab: "yesNo", required: true }),
  col("noMortgage", "No mortgage", 12, "vocab", "Property only: Yes if there is no mortgage on it.", { vocab: "yesNo" }),
  col("allocation", "Investment split", 28, "text", "Optional, e.g. Global shares 80; Bonds 20 (whole %, adding to 100)."),
  col("account", "Statement account", 26, "calc", "The linked statement account (masked). Link accounts in the app."),
  col("newValue", "New value", 14, "money", "To record a value: the amount (not negative)."),
  col("newValueDate", "New value date", 13, "date", "The date of that value."),
  col("newValueSource", "New value source", 22, "vocab", "Where it came from (blank = your valuation workbook).", { vocab: "source" }),
  col("value", "Value on date", 15, "calc", "The value the app uses on the summary date, in the asset's currency."),
  col("valueDate", "Value dated", 12, "calc", "The date that value belongs to."),
  col("verification", "How it's known", 30, "calc", "Where the figure came from and whether it was checked."),
  col("missing", "Missing?", 14, "calc", "MISSING means no value on or before the date: not counted, never zero."),
  col("fx", "Exchange basis", 24, "calc", "The exchange rate used, when the currency isn't the reporting currency."),
  col("reporting", "Value (reporting currency)", 18, "calc", "Counted in the Summary totals."),
];

const DEBT_COLS: readonly Col[] = [
  col("id", "ID", 22, "id", "Stable ID. Leave blank to add a new debt; never change or copy it."),
  col("name", "Name", 26, "text", "A short name, e.g. Home mortgage.", { required: true }),
  col("type", "Type", 22, "vocab", "Choose from the list.", { vocab: "debtType", required: true }),
  col("provider", "Provider", 20, "text", "Lender (optional)."),
  col("currency", "Currency", 10, "text", "Three-letter code, e.g. GBP.", { required: true }),
  col("owners", "Owners", 20, "text", "People's names as in the app, separated by ; (blank = household)."),
  col("status", "Status", 10, "vocab", "Active or Closed.", { vocab: "status", required: true }),
  col("openedOn", "Opened", 12, "date", "Date taken out (optional)."),
  col("closedOn", "Closed", 12, "date", "Date repaid or closed (optional)."),
  col("inHousehold", "In household", 12, "vocab", "Yes to count it in the household's figures.", { vocab: "yesNo", required: true }),
  col("propertyId", "Secured on (property ID)", 22, "text", "The property's ID, or the exact name of a property added in this same file."),
  col("repayment", "Repayment", 16, "vocab", "Fill to record the loan's terms; blank = no terms.", { vocab: "repayment" }),
  col("interestOnlyPart", "Interest-only part", 15, "money", "Part and part only: the interest-only amount."),
  col("instalment", "Monthly payment", 14, "money", "The contractual monthly payment (optional)."),
  col("paymentDay", "Payment day", 10, "count", "Day of the month, 1–31."),
  col("firstPaymentDate", "First payment", 13, "date", "Optional."),
  col("maturityDate", "End date", 12, "date", "When the loan ends."),
  col("interestMethod", "Interest method", 18, "vocab", "How the lender charges interest.", { vocab: "method" }),
  col("overpaymentAllowance", "Overpayment allowance %", 14, "rate", "Yearly overpayment allowed without a charge, e.g. 10."),
  col("earlyRepaymentCharge", "Early repayment charge %", 14, "rate", "e.g. 3."),
  col("earlyRepaymentUntil", "Charge applies until", 14, "date", "The last day the charge applies."),
  col("account", "Statement account", 26, "calc", "The linked statement account (masked). Link accounts in the app."),
  col("newValue", "New balance", 14, "money", "To record a balance owed: the amount (not negative)."),
  col("newValueDate", "New balance date", 13, "date", "The date of that balance."),
  col("newValueSource", "New balance source", 22, "vocab", "Where it came from (blank = your valuation workbook).", { vocab: "source" }),
  col("value", "Balance on date", 15, "calc", "The balance the app uses on the summary date (owed, positive)."),
  col("valueDate", "Balance dated", 12, "calc", "The date that balance belongs to (estimated balances are dated the summary date)."),
  col("verification", "How it's known", 30, "calc", "Lender's figure, your figure, or the app's estimate from payments and rates."),
  col("missing", "Missing?", 14, "calc", "MISSING means no balance on or before the date: not counted, never zero."),
  col("fx", "Exchange basis", 24, "calc", "The exchange rate used, when the currency isn't the reporting currency."),
  col("reporting", "Balance (reporting currency)", 18, "calc", "Counted in the Summary totals."),
];

const VALUE_COLS: readonly Col[] = [
  col("id", "Value ID", 22, "id", "Stable ID of the dated value. Blank = a new value."),
  col("holdingId", "Asset or debt ID", 22, "text", "The ID from the Assets or Liabilities sheet.", { required: true }),
  col("holding", "Asset or debt", 26, "calc", "Its name, for reading."),
  col("date", "Date", 12, "date", "The date the value belongs to.", { required: true }),
  col("amount", "Amount", 15, "money", "Value, or the balance owed (not negative).", { required: true }),
  col("currency", "Currency", 10, "calc", "The asset's or debt's currency."),
  col("source", "Source", 24, "vocab", "Where it came from (blank = your valuation workbook).", { vocab: "source" }),
  col("note", "Note", 30, "text", "Optional. No account numbers."),
  col("corrects", "Corrects", 22, "calc", "The value this one corrected, if any."),
  col("state", "In use?", 14, "calc", "In use, or Corrected (kept for history)."),
];

const RATE_COLS: readonly Col[] = [
  col("holdingId", "Asset or debt ID", 22, "text", "The ID, or the exact name of an asset or debt added in this same file.", { required: true }),
  col("holding", "Asset or debt", 26, "calc", "Its name, for reading."),
  col("from", "From", 12, "date", "First day of the rate.", { required: true }),
  col("until", "Until", 12, "date", "Last day (blank = until changed)."),
  col("kind", "Kind", 12, "vocab", "Fixed, Variable or Tracker.", { vocab: "rateKind", required: true }),
  col("rate", "Rate % a year", 12, "rate", "e.g. 4.29 for 4.29% (blank = not known yet).", {}),
  col("source", "Rate source", 24, "vocab", "From the lender or provider, or your assumption.", { vocab: "rateSource", required: true }),
  col("note", "Note", 26, "text", "Optional."),
];

const EARMARK_COLS: readonly Col[] = [
  col("id", "ID", 22, "id", "Stable ID. Blank = new."),
  col("purpose", "For", 30, "text", "What the money is for.", { required: true }),
  col("kind", "Kind", 22, "vocab", "Choose from the list.", { vocab: "earmarkKind", required: true }),
  col("accountId", "Held in (account ID)", 22, "text", "Optional: the statement account's ID from the Accounts list below the sheet's instructions."),
  col("account", "Held in", 26, "calc", "The account (masked)."),
  col("currency", "Currency", 10, "text", "Three-letter code.", { required: true }),
  col("amount", "Amount", 14, "money", "Positive amount set aside.", { required: true }),
  col("from", "From", 12, "date", "Set aside from this date.", { required: true }),
  col("until", "Expected release", 14, "date", "Optional."),
  col("status", "Status", 20, "vocab", "Set aside, Released or Used for its purpose.", { vocab: "earmarkStatus", required: true }),
  col("statusDate", "Status date", 12, "date", "When released or used."),
];

const SCHEDULE_COLS: readonly Col[] = [
  col("loanId", "Loan ID", 22, "calc", ""),
  col("loan", "Loan", 24, "calc", ""),
  col("date", "Payment date", 12, "calc", ""),
  col("opening", "Opening balance", 15, "calc", ""),
  col("rate", "Rate %", 9, "calc", ""),
  col("interest", "Interest", 12, "calc", ""),
  col("fees", "Fees added", 11, "calc", ""),
  col("payment", "Payment", 12, "calc", ""),
  col("overpayment", "Overpayment", 12, "calc", ""),
  col("closing", "Closing (workbook)", 15, "calc", ""),
  col("appClosing", "Closing (app)", 15, "calc", ""),
  col("difference", "Difference", 11, "calc", ""),
  col("paymentBasis", "Payment", 14, "calc", ""),
  col("balanceBasis", "Balance", 14, "calc", ""),
  col("note", "Note", 40, "calc", ""),
];

const SHEETS = {
  assets: { name: "Assets", cols: ASSET_COLS },
  debts: { name: "Liabilities", cols: DEBT_COLS },
  values: { name: "Valuation history", cols: VALUE_COLS },
  rates: { name: "Interest rates", cols: RATE_COLS },
  earmarks: { name: "Money set aside", cols: EARMARK_COLS },
} as const;
type SheetKey = keyof typeof SHEETS;

const at = (cols: readonly Col[], key: string) => cols.findIndex((c) => c.key === key);
const letter = (cols: readonly Col[], key: string) => columnName(at(cols, key));
const header = (c: Col) => (c.required ? `${c.header} *` : c.header);
const columns = (cols: readonly Col[]): XlsxColumn[] => cols.map((c) => ({ header: header(c), width: c.width }));
const quote = (name: string) => `'${name.replace(/'/g, "''")}'`;

// ── Export ─────────────────────────────────────────────────────────────────

const decimal = (minor: number, currency: CurrencyCode) => toDecimalString(money(minor, currency));
const inputText = (text: string | null): XlsxCell => (text === null || text === "" ? null : { text, role: "input" });
const inputDate = (date: LocalDate | null): XlsxCell => (date ? { date, role: "input" } : null);
const inputMoney = (minor: number | null, currency: CurrencyCode): XlsxCell => (minor === null ? null : { money: decimal(minor, currency), role: "input" });
const inputRate = (rate: string | null): XlsxCell => (rate === null ? null : { number: rate, role: "input" });
const calcText = (text: string | null): XlsxCell => (text ? { text, role: "calc" } : null);
const calcMoney = (minor: number | null, currency: CurrencyCode): XlsxCell => (minor === null ? null : { money: decimal(minor, currency), role: "calc" });
const vocab = <K extends string>(v: Vocabulary<K>, key: K | null): XlsxCell => inputText(key === null ? null : v.labels[key]);

function ownerNames(doc: WorkspaceDocument, ids: readonly string[]): string {
  return ids.map((id) => doc.persons.find((p) => p.id === id)?.nickname ?? "").filter(Boolean).join("; ");
}

function allocationText(slices: readonly AllocationSlice[]): string {
  return slices.map((s) => `${ASSET_CLASS_LABELS[s.assetClass]} ${s.percent}`).join("; ");
}

function fxBasis(doc: WorkspaceDocument, from: CurrencyCode, to: CurrencyCode, date: LocalDate | null): string | null {
  if (from === to) return null;
  const r = rateFor(doc, from, to, date ?? "");
  if (!r) return `No exchange rate from ${from} to ${to}`;
  return `${r.inverted ? `1 ÷ ${r.rate.rate}` : r.rate.rate} ${to} per ${from}${r.rate.date ? ` (rate dated ${r.rate.date})` : " (undated rate)"}`;
}

function liftHolding(doc: WorkspaceDocument, position: Position, key: string, cols: readonly Col[], rowNumber: number, currency: CurrencyCode): XlsxCell[] {
  const item = position.items.find((i) => i.key === key) ?? null;
  const v = letter(cols, "value");
  const ref = `${v}${rowNumber}`;
  const out: XlsxCell[] = [];
  out[at(cols, "value")] = item?.amount === null || !item ? null : calcMoney(item.amount, item.currency);
  out[at(cols, "valueDate")] = item?.valueDate ? { date: item.valueDate, role: "calc" } : null;
  out[at(cols, "verification")] = calcText(item ? `${item.verification}. ${item.source}${item.note ? `. ${item.note}` : ""}` : "Not counted on this date (not open, or not in the household)");
  out[at(cols, "missing")] = { formula: `IF(${ref}="","MISSING - not counted","")`, format: "text", cached: item?.amount == null ? "MISSING - not counted" : "" };
  out[at(cols, "fx")] = calcText(item ? fxBasis(doc, item.currency, currency, item.valueDate) : null);
  // Same currency: the reporting value is a formula on the value cell; otherwise the app's exact conversion.
  if (item && item.currency === currency) out[at(cols, "reporting")] = { formula: `IF(${ref}="","",${ref})`, format: "money", cached: item.amount === null ? "" : decimal(item.amount, currency) };
  else out[at(cols, "reporting")] = item?.converted == null ? null : calcMoney(item.converted, currency);
  return out;
}

function fill(cols: readonly Col[], values: Record<string, XlsxCell>, lifted: readonly XlsxCell[]): XlsxCell[] {
  return cols.map((c, i) => (c.key in values ? (values[c.key] ?? null) : (lifted[i] ?? null)));
}

export interface WorkbookOptions {
  readonly asOf: LocalDate;
  readonly context: PositionContext;
  readonly now: Date;
}

function listsSheet(): XlsxSheet {
  const lists = VOCAB_ORDER.map((k) => Object.values(V[k].labels) as string[]);
  const depth = Math.max(...lists.map((l) => l.length));
  return {
    name: "Lists",
    columns: VOCAB_ORDER.map((k) => ({ header: V[k].name, width: 30 })),
    rows: Array.from({ length: depth }, (_, r) => lists.map((l) => (l[r] === undefined ? null : { text: l[r] as string }))),
    preamble: ["Lists", "The choices for the drop-down cells. Don't edit this sheet."],
  };
}

function listsFor(cols: readonly Col[], listsHeader: number): { column: number; range: string }[] {
  return cols.flatMap((c, i) => {
    if (c.kind !== "vocab" || !c.vocab) return [];
    const li = VOCAB_ORDER.indexOf(c.vocab);
    const n = Object.keys(V[c.vocab].labels).length;
    const l = columnName(li);
    return [{ column: i, range: `Lists!$${l}$${listsHeader + 1}:$${l}$${listsHeader + n}` }];
  });
}

const PRIVACY = "Sensitive: this workbook holds your household's finances even without full account numbers. Keep it on this device and delete copies you don't need.";

function instructions(kind: "export" | "template", meta: { made: string; asOf: LocalDate | null; household: string | null }): XlsxSheet {
  const rows: XlsxCell[][] = [];
  const kv = (a: string, b: string) => rows.push([{ text: a }, { text: b, wrap: true }]);
  kv("Workbook format", WORKBOOK_FORMAT);
  kv("Made", meta.made);
  if (meta.household) kv("Workspace", meta.household);
  if (meta.asOf) kv("Summary date", meta.asOf);
  kv("", "");
  kv("How to use it", kind === "template" ? "Fill in rows on the Assets, Liabilities, Valuation history, Interest rates and Money set aside sheets, then import the file on Assets & debts → Workbook. Leave ID cells blank for new records. Every sheet is optional." : "Edit the yellow cells, add rows with a blank ID for new records, then import the file on Assets & debts → Workbook. You'll see every change before anything is saved, and you can undo the import.");
  kv("Yellow cells", "Inputs you can edit. Grey italic cells are worked out by the app or by formulas, and edits there are never read back.");
  kv("IDs", "Rows are matched to records by their ID only. Never type or copy an ID: a name alone never updates an existing record.");
  kv("History", "Nothing is deleted by an import. A changed value becomes a correction that keeps the original. To remove a record, use the app.");
  kv("Dates", "A date cell, or text as YYYY-MM-DD or DD/MM/YYYY.");
  kv("Amounts", "Plain numbers in the record's currency, e.g. 1234.56. Balances owed are positive.");
  kv("Rates", "Percent a year: 4.29 means 4.29% (a cell formatted as 4.29% works too).");
  kv("Missing", "MISSING means no value on or before the summary date. It isn't counted, and it is never shown as zero.");
  kv("Formulas", "Totals use ordinary formulas. Formulas typed in input cells aren't read: type the value.");
  kv("Privacy", PRIVACY);
  for (const key of Object.keys(SHEETS) as SheetKey[]) {
    kv("", "");
    kv(`${SHEETS[key].name} sheet`, "");
    for (const c of SHEETS[key].cols) kv(`  ${header(c)}`, `${c.kind === "calc" ? "Calculated (not read). " : c.required ? "Required. " : ""}${c.help}`);
  }
  return { name: "Instructions", columns: [{ header: "Item", width: 28 }, { header: "Details", width: 100 }], rows, preamble: [kind === "template" ? "Household valuations: blank entry template" : "Household valuations", PRIVACY] };
}

/** File name for the export or the blank template. */
export function workbookFileName(kind: "export" | "template", now: Date): string {
  const d = now.toISOString().slice(0, 10);
  return kind === "template" ? "HouseholdValuations_BlankTemplate.xlsx" : `HouseholdValuations_${d}.xlsx`;
}

function blankSheet(key: SheetKey, listsHeader: number, preamble: string[]): XlsxSheet {
  const cols = SHEETS[key].cols;
  return { name: SHEETS[key].name, columns: columns(cols), rows: [], preamble, lists: listsFor(cols, listsHeader) };
}

/** The blank entry template: every sheet, no data rows, no household values. */
export function blankTemplate(now: Date): Uint8Array {
  const lists = listsSheet();
  const lh = headerRowOf(lists);
  return writeXlsx(
    [
      instructions("template", { made: "Blank template", asOf: null, household: null }),
      blankSheet("assets", lh, ["Assets", "One row per asset. Leave ID blank."]),
      blankSheet("debts", lh, ["Liabilities", "One row per debt. Leave ID blank."]),
      blankSheet("values", lh, ["Valuation history", "Earlier values of assets and debts already in the app (use their IDs)."]),
      blankSheet("rates", lh, ["Interest rates", "Dated rates for loans and savings."]),
      blankSheet("earmarks", lh, ["Money set aside", "Amounts set aside within your cash."]),
      lists,
    ],
    { title: "Household valuations: blank entry template", createdAt: now },
  );
}

/** The household valuation workbook, prefilled with everything recorded. */
export function exportWorkbook(doc: WorkspaceDocument, options: WorkbookOptions): Uint8Array {
  const { asOf, context, now } = options;
  const position = positionAt(doc, asOf, context);
  const currency = doc.household.reportingCurrency;
  const lists = listsSheet();
  const lh = headerRowOf(lists);
  const preamble = (title: string) => [`${title} on ${asOf}`, PRIVACY];
  const accountName = (id: string | null) => {
    const a = id ? doc.accounts.find((x) => x.id === id) : undefined;
    return a ? accountLabel(a) : null;
  };

  // Assets: every asset record, then statement accounts with no details yet.
  const assetPre = preamble("Assets");
  const assetFirst = headerRowOf({ preamble: assetPre }) + 1;
  const assetRows: XlsxCell[][] = [];
  for (const a of doc.assets) {
    const row = assetFirst + assetRows.length;
    assetRows.push(
      fill(
        ASSET_COLS,
        {
          id: { text: a.id, role: "calc" },
          name: inputText(a.nickname),
          type: vocab(V.assetType, a.type),
          provider: inputText(a.provider),
          currency: inputText(a.currency),
          owners: inputText(ownerNames(doc, a.ownerIds)),
          access: vocab(V.access, a.access),
          accessNote: inputText(a.accessNote),
          status: vocab(V.status, a.status),
          openedOn: inputDate(a.openedOn),
          closedOn: inputDate(a.closedOn),
          inHousehold: vocab(V.yesNo, a.inHousehold ? "yes" : "no"),
          noMortgage: a.type === "property" ? vocab(V.yesNo, a.noMortgage ? "yes" : "no") : null,
          allocation: inputText(allocationText(a.allocation)),
          account: calcText(accountName(a.accountId)),
          newValue: null,
          newValueDate: null,
          newValueSource: null,
        },
        liftHolding(doc, position, a.id, ASSET_COLS, row, currency),
      ),
    );
  }
  const linked = new Set([...doc.assets, ...doc.liabilities].map((h) => h.accountId).filter(Boolean) as string[]);
  const debtAccountKeys = new Set<string>();
  for (const item of position.items) {
    if (!item.account || linked.has(item.account.id)) continue;
    if (item.side === "debt") {
      debtAccountKeys.add(item.key);
      continue;
    }
    const row = assetFirst + assetRows.length;
    assetRows.push(fill(ASSET_COLS, { id: calcText("(statement account)"), name: calcText(item.name), type: calcText(item.typeLabel), currency: calcText(item.currency), account: calcText(accountLabel(item.account)), newValue: null, newValueDate: null, newValueSource: null }, liftHolding(doc, position, item.key, ASSET_COLS, row, currency)));
  }

  // Liabilities.
  const debtPre = preamble("Liabilities");
  const debtFirst = headerRowOf({ preamble: debtPre }) + 1;
  const debtRows: XlsxCell[][] = [];
  for (const l of doc.liabilities) {
    const row = debtFirst + debtRows.length;
    const t = l.terms;
    debtRows.push(
      fill(
        DEBT_COLS,
        {
          id: { text: l.id, role: "calc" },
          name: inputText(l.nickname),
          type: vocab(V.debtType, l.type),
          provider: inputText(l.provider),
          currency: inputText(l.currency),
          owners: inputText(ownerNames(doc, l.ownerIds)),
          status: vocab(V.status, l.status),
          openedOn: inputDate(l.openedOn),
          closedOn: inputDate(l.closedOn),
          inHousehold: vocab(V.yesNo, l.inHousehold ? "yes" : "no"),
          propertyId: inputText(l.propertyId),
          repayment: vocab(V.repayment, t?.repayment ?? null),
          interestOnlyPart: inputMoney(t?.interestOnlyPart ?? null, l.currency),
          instalment: inputMoney(t?.instalment ?? null, l.currency),
          paymentDay: t?.paymentDay ? { count: t.paymentDay, role: "input" } : null,
          firstPaymentDate: inputDate(t?.firstPaymentDate ?? null),
          maturityDate: inputDate(t?.maturityDate ?? null),
          interestMethod: vocab(V.method, t?.interestMethod ?? null),
          overpaymentAllowance: inputRate(t?.overpaymentAllowance ?? null),
          earlyRepaymentCharge: inputRate(t?.earlyRepaymentCharge ?? null),
          earlyRepaymentUntil: inputDate(t?.earlyRepaymentUntil ?? null),
          account: calcText(accountName(l.accountId)),
          newValue: null,
          newValueDate: null,
          newValueSource: null,
        },
        liftHolding(doc, position, l.id, DEBT_COLS, row, currency),
      ),
    );
  }
  for (const key of debtAccountKeys) {
    const item = position.items.find((i) => i.key === key);
    if (!item?.account) continue;
    const row = debtFirst + debtRows.length;
    debtRows.push(fill(DEBT_COLS, { id: calcText("(statement account)"), name: calcText(item.name), type: calcText(item.typeLabel), currency: calcText(item.currency), account: calcText(accountLabel(item.account)), newValue: null, newValueDate: null, newValueSource: null }, liftHolding(doc, position, item.key, DEBT_COLS, row, currency)));
  }

  // Valuation history: every observation, corrected ones kept and marked.
  const holdings = new Map<string, Asset | Liability>([...doc.assets, ...doc.liabilities].map((h) => [h.id, h]));
  const corrected = new Set(doc.valuations.map((v) => v.corrects).filter(Boolean) as string[]);
  const valueRows: XlsxCell[][] = [...doc.valuations]
    .sort((a, b) => (a.holdingId === b.holdingId ? (a.date === b.date ? (a.createdAt < b.createdAt ? -1 : 1) : a.date < b.date ? -1 : 1) : a.holdingId < b.holdingId ? -1 : 1))
    .map((v) => {
      const h = holdings.get(v.holdingId);
      const cur = h?.currency ?? currency;
      const old = corrected.has(v.id);
      return fill(
        VALUE_COLS,
        {
          id: { text: v.id, role: "calc" },
          holdingId: { text: v.holdingId, role: "calc" },
          holding: calcText(h?.nickname ?? null),
          date: old ? { date: v.date, role: "calc" } : inputDate(v.date),
          amount: old ? calcMoney(v.amount, cur) : inputMoney(v.amount, cur),
          currency: calcText(cur),
          source: old ? calcText(VALUATION_SOURCE_LABELS[v.source]) : vocab(V.source, v.source),
          note: old ? calcText(v.note) : inputText(v.note),
          corrects: calcText(v.corrects),
          state: calcText(old ? "Corrected" : "In use"),
        },
        [],
      );
    });

  // Interest rates.
  const rateRows: XlsxCell[][] = [];
  for (const h of [...doc.assets, ...doc.liabilities]) {
    const periods = "rates" in h ? h.rates : (h.terms?.ratePeriods ?? []);
    for (const r of periods) {
      rateRows.push(fill(RATE_COLS, { holdingId: { text: h.id, role: "calc" }, holding: calcText(h.nickname), from: inputDate(r.from), until: inputDate(r.until), kind: vocab(V.rateKind, r.kind), rate: inputRate(r.annualRate), source: vocab(V.rateSource, r.source), note: inputText(r.note) }, []));
    }
  }

  // Money set aside.
  const earmarkRows: XlsxCell[][] = doc.earmarks.map((e) =>
    fill(
      EARMARK_COLS,
      {
        id: { text: e.id, role: "calc" },
        purpose: inputText(e.purpose),
        kind: vocab(V.earmarkKind, e.kind),
        accountId: inputText(e.accountId),
        account: calcText(accountName(e.accountId)),
        currency: inputText(e.currency),
        amount: inputMoney(e.amount, e.currency),
        from: inputDate(e.from),
        until: inputDate(e.until),
        status: vocab(V.earmarkStatus, e.status),
        statusDate: inputDate(e.statusDate),
      },
      [],
    ),
  );
  const accountsNote = doc.accounts.length ? `Account IDs: ${doc.accounts.map((a) => `${a.id} = ${accountLabel(a)}`).join("; ")}` : "No statement accounts yet.";

  // Mortgage and loan schedules, with the workbook's own arithmetic beside the app's.
  const schedPre = preamble("Mortgage and loan schedules");
  schedPre.push("Interest and closing balances are formulas (monthly method); the app's figures are beside them with the difference. Re-anchored rows start again from a recorded balance.");
  const schedFirst = headerRowOf({ preamble: schedPre }) + 1;
  const schedRows: XlsxCell[][] = [];
  const C = (k: string) => letter(SCHEDULE_COLS, k);
  const until = lastDayMonthsAhead(asOf, 12);
  for (const l of doc.liabilities) {
    if (!l.terms || !l.inHousehold) continue;
    const obs = effectiveValuations(doc, l.id);
    if (!obs.length) continue;
    const pay = context.payments?.get(l.id);
    const s = schedule(l, obs, { today: context.today, until, anchorOnOrBefore: obs[0]?.date as LocalDate, payments: pay?.seen ?? [], paymentsCoverUntil: pay?.coverUntil ?? null, maxMonths: 420 });
    let prevFormulaClosing: number | null = null;
    s.rows.forEach((r, i) => {
      const row = schedFirst + schedRows.length;
      const reanchoredHere = r.closing !== r.opening + r.interest + r.feesAdded - r.payment - r.overpayment;
      const openingCell: XlsxCell = i > 0 && prevFormulaClosing === r.opening ? { formula: `${C("closing")}${row - 1}`, format: "money", cached: decimal(r.opening, l.currency) } : calcMoney(r.opening, l.currency);
      const interestCell: XlsxCell = l.terms?.interestMethod !== "daily" ? { formula: `ROUND(${C("opening")}${row}*${C("rate")}${row}/1200,2)`, format: "money", cached: decimal(r.interest, l.currency) } : calcMoney(r.interest, l.currency);
      const formulaClosing = r.opening + r.interest + r.feesAdded - r.payment - r.overpayment;
      schedRows.push(
        fill(
          SCHEDULE_COLS,
          {
            loanId: calcText(l.id),
            loan: calcText(l.nickname),
            date: { date: r.date, role: "calc" },
            opening: openingCell,
            rate: { number: r.rate, role: "calc" },
            interest: interestCell,
            fees: calcMoney(r.feesAdded, l.currency),
            payment: calcMoney(r.payment, l.currency),
            overpayment: calcMoney(r.overpayment, l.currency),
            closing: { formula: `${C("opening")}${row}+${C("interest")}${row}+${C("fees")}${row}-${C("payment")}${row}-${C("overpayment")}${row}`, format: "money", cached: decimal(formulaClosing, l.currency) },
            appClosing: calcMoney(r.closing, l.currency),
            difference: { formula: `${C("closing")}${row}-${C("appClosing")}${row}`, format: "money", cached: decimal(formulaClosing - r.closing, l.currency) },
            paymentBasis: calcText({ actual: "Seen in statements", assumed: "Assumed paid", holiday: "Payment holiday", projected: "Projected" }[r.paymentBasis]),
            balanceBasis: calcText({ lender: "Lender's balance", owner: "Your balance", estimate: "Estimate", projection: "Projection" }[r.balanceBasis]),
            note: calcText([reanchoredHere ? "Re-anchored to a recorded balance" : null, r.note].filter(Boolean).join(". ") || null),
          },
          [],
        ),
      );
      prevFormulaClosing = reanchoredHere ? null : r.closing;
    });
    if (s.stoppedReason) schedRows.push(fill(SCHEDULE_COLS, { loanId: calcText(l.id), loan: calcText(l.nickname), note: calcText(`Stops here: ${s.stoppedReason}`) }, []));
  }

  // Summary with formulas.
  const A = SHEETS.assets.name;
  const L = SHEETS.debts.name;
  const ar = letter(ASSET_COLS, "reporting");
  const lr = letter(DEBT_COLS, "reporting");
  const summaryPre = [`Summary on ${asOf} (${currency})`, PRIVACY];
  const sumFirst = headerRowOf({ preamble: summaryPre }) + 1;
  const summary: XlsxCell[][] = [];
  const money2 = (minor: number) => decimal(minor, currency);
  const line = (item: string, amount: XlsxCell, notes: string | null = null, extra: XlsxCell[] = [null, null, null]) => {
    summary.push([{ text: item }, amount, ...extra, notes ? { text: notes, wrap: true } : null]);
    return sumFirst + summary.length - 1;
  };
  line("Summary date", { date: asOf });
  const ta = line("Total assets", { formula: `SUM(${quote(A)}!$${ar}:$${ar})`, format: "money", cached: money2(position.totalAssets) }, "Sum of the reporting-currency column on Assets.");
  const tl = line("Total liabilities", { formula: `SUM(${quote(L)}!$${lr}:$${lr})`, format: "money", cached: money2(position.totalLiabilities) }, "Sum of the reporting-currency column on Liabilities.");
  const nw = line("Net position", { formula: `B${ta}-B${tl}`, format: "money", cached: money2(position.netWorth) }, position.complete ? "Assets less liabilities." : "Partial: some holdings have no value or no exchange rate (see below).");
  const app = line("Net position in the app", { money: money2(position.netWorth), role: "calc" }, "The app's own figure, for checking.");
  line("Difference (workbook − app)", { formula: `B${nw}-B${app}`, format: "money", cached: "0" }, "Zero unless cells were edited.");
  line("Assets without a value", { formula: `COUNTIF(${quote(A)}!$${letter(ASSET_COLS, "missing")}:$${letter(ASSET_COLS, "missing")},"MISSING*")`, format: "count", cached: String(position.items.filter((i) => i.side === "asset" && i.amount === null).length) }, "Not counted, never treated as zero.");
  line("Liabilities without a balance", { formula: `COUNTIF(${quote(L)}!$${letter(DEBT_COLS, "missing")}:$${letter(DEBT_COLS, "missing")},"MISSING*")`, format: "count", cached: String(position.items.filter((i) => i.side === "debt" && i.amount === null).length) }, "Not counted, never treated as zero.");
  for (const e of position.exclusions) line(`Left out: ${e.name}`, null, e.reason);
  line("Pensions (included above)", { formula: `SUMIF(${quote(A)}!$${letter(ASSET_COLS, "type")}:$${letter(ASSET_COLS, "type")},"${ASSET_TYPE_LABELS.pension}",${quote(A)}!$${ar}:$${ar})`, format: "money", cached: money2(position.pensions) });
  line("Cash you can use now", { money: money2(position.cash.accessible), role: "calc" }, "From the app.");
  line("Already set aside", { money: money2(position.cash.setAside), role: "calc" }, "From the app (Money set aside sheet).");
  if (position.cash.shortfall !== null) line("Shortfall (more set aside than held)", { money: money2(position.cash.shortfall), role: "calc" }, position.cash.notes.join(" ") || null);
  else line("Uncommitted cash", { money: money2(position.cash.uncommitted ?? 0), role: "calc" }, position.cash.notes.join(" ") || "From the app.");
  if (position.property.length) {
    summary.push([]);
    summary.push([{ text: "Property equity" }, { text: "Value" }, { text: "Mortgages" }, { text: "Equity" }, { text: "Loan to value" }, { text: "Notes" }]);
    for (const p of position.property) {
      const row = sumFirst + summary.length;
      const id = p.property.key;
      const valueF: XlsxCell = { formula: `IFERROR(INDEX(${quote(A)}!$${ar}:$${ar},MATCH("${id}",${quote(A)}!$A:$A,0)),"")`, format: "money", cached: p.property.converted === null ? "" : money2(p.property.converted) };
      const owed = p.mortgages.reduce((n, m) => n + (m.converted ?? 0), 0);
      const mortF: XlsxCell = { formula: `SUMIF(${quote(L)}!$${letter(DEBT_COLS, "propertyId")}:$${letter(DEBT_COLS, "propertyId")},"${id}",${quote(L)}!$${lr}:$${lr})`, format: "money", cached: money2(owed) };
      const confirmed = p.equity !== null;
      summary.push([
        { text: p.property.name },
        valueF,
        mortF,
        confirmed ? { formula: `IF(B${row}="","",B${row}-C${row})`, format: "money", cached: money2(p.equity as number) } : { text: "Can't confirm", role: "calc" },
        confirmed ? { formula: `IF(OR(B${row}="",B${row}=0),"",C${row}/B${row})`, format: "percent", cached: p.property.converted ? String(owed / p.property.converted) : "" } : null,
        p.note ? { text: p.note, wrap: true } : null,
      ]);
    }
  }

  return writeXlsx(
    [
      instructions("export", { made: now.toISOString(), asOf, household: doc.household.id }),
      { name: "Summary", columns: [{ header: "Item", width: 34 }, { header: `Amount (${currency})`, width: 18 }, { header: "Mortgages", width: 16 }, { header: "Equity", width: 16 }, { header: "Loan to value", width: 14 }, { header: "Notes", width: 70 }], rows: summary, preamble: summaryPre },
      { name: SHEETS.assets.name, columns: columns(ASSET_COLS), rows: assetRows, preamble: assetPre, lists: listsFor(ASSET_COLS, lh) },
      { name: SHEETS.debts.name, columns: columns(DEBT_COLS), rows: debtRows, preamble: debtPre, lists: listsFor(DEBT_COLS, lh) },
      { name: SHEETS.values.name, columns: columns(VALUE_COLS), rows: valueRows, preamble: preamble("Valuation history"), lists: listsFor(VALUE_COLS, lh) },
      { name: SHEETS.rates.name, columns: columns(RATE_COLS), rows: rateRows, preamble: preamble("Interest rates"), lists: listsFor(RATE_COLS, lh) },
      { name: SHEETS.earmarks.name, columns: columns(EARMARK_COLS), rows: earmarkRows, preamble: [...preamble("Money set aside"), accountsNote], lists: listsFor(EARMARK_COLS, lh) },
      { name: "Mortgage schedule", columns: columns(SCHEDULE_COLS), rows: schedRows, preamble: schedPre },
      lists,
    ],
    { title: "Household valuations", createdAt: now },
  );
}

function lastDayMonthsAhead(date: LocalDate, months: number): LocalDate {
  const { year, month } = toParts(date);
  const total = year * 12 + (month - 1) + months;
  const y = Math.floor(total / 12);
  const m = (total % 12) + 1;
  return fromParts(y, m, daysInMonth(y, m));
}

// ── Import ─────────────────────────────────────────────────────────────────

export type RowAction = "add" | "update" | "unchanged" | "conflict" | "error";

export interface RowOutcome {
  readonly sheet: string;
  /** Worksheet row number (as Excel shows it). */
  readonly row: number;
  readonly action: RowAction;
  readonly label: string;
  /** What changes, or why not. */
  readonly messages: readonly string[];
}

export interface ImportPreview {
  readonly fileName: string;
  /** Problems with the file as a whole: nothing can be imported. */
  readonly refused: string | null;
  readonly warnings: readonly string[];
  readonly rows: readonly RowOutcome[];
  readonly counts: Readonly<Record<RowAction, number>>;
}

interface ParsedRow {
  readonly row: number;
  readonly cells: ReadonlyMap<string, ReadCell>;
}
interface ParsedSheet {
  readonly key: SheetKey;
  readonly rows: readonly ParsedRow[];
  readonly warnings: readonly string[];
}
export interface ParsedWorkbook {
  readonly fileName: string;
  readonly refused: string | null;
  readonly made: string | null;
  readonly household: string | null;
  readonly sheets: readonly ParsedSheet[];
  readonly warnings: readonly string[];
}

const cellText = (c: ReadCell | undefined): string => {
  if (!c) return "";
  if (c.kind === "text") return c.text.trim();
  if (c.kind === "number") return c.raw;
  if (c.kind === "bool") return c.value ? "Yes" : "No";
  if (c.kind === "error") return c.text;
  return c.cached;
};

function readInstructions(sheet: ReadSheet | undefined): { format: string | null; made: string | null; household: string | null } {
  const out = { format: null as string | null, made: null as string | null, household: null as string | null };
  if (!sheet) return out;
  for (const cells of sheet.rows.values()) {
    const k = cellText(cells.get(0));
    const v = cellText(cells.get(1));
    if (k === "Workbook format") out.format = v;
    else if (k === "Made") out.made = v;
    else if (k === "Workspace") out.household = v;
  }
  return out;
}

function parseSheet(key: SheetKey, sheet: ReadSheet): ParsedSheet {
  const cols = SHEETS[key].cols;
  const byHeader = new Map(cols.map((c) => [c.header.toLowerCase(), c]));
  const warnings: string[] = [];
  let headerRow = -1;
  const mapping = new Map<number, Col>();
  for (const [r, cells] of [...sheet.rows.entries()].sort((a, b) => a[0] - b[0])) {
    const found = new Map<number, Col>();
    for (const [ci, cell] of cells) {
      const c = byHeader.get(cellText(cell).replace(/\s*\*$/, "").toLowerCase());
      if (c) found.set(ci, c);
    }
    if (found.size >= 2 && [...found.values()].some((c) => c.required)) {
      headerRow = r;
      for (const [ci, c] of found) mapping.set(ci, c);
      for (const [ci, cell] of cells) if (!found.has(ci) && cellText(cell)) warnings.push(`${SHEETS[key].name}: the column "${cellText(cell)}" isn't part of the format, so it was ignored.`);
      break;
    }
  }
  if (headerRow < 0) return { key, rows: [], warnings: sheet.rows.size ? [`${SHEETS[key].name}: the header row wasn't found, so the sheet was skipped.`] : [] };
  const missing = cols.filter((c) => c.required && ![...mapping.values()].includes(c));
  if (missing.length) return { key, rows: [], warnings: [`${SHEETS[key].name}: the required column${missing.length > 1 ? "s" : ""} ${missing.map((c) => `"${c.header}"`).join(", ")} ${missing.length > 1 ? "are" : "is"} missing, so the sheet was skipped.`] };
  const rows: ParsedRow[] = [];
  for (const [r, cells] of [...sheet.rows.entries()].sort((a, b) => a[0] - b[0])) {
    if (r <= headerRow) continue;
    const out = new Map<string, ReadCell>();
    for (const [ci, cell] of cells) {
      const c = mapping.get(ci);
      if (c && c.kind !== "calc") out.set(c.key, cell);
    }
    if ([...out.entries()].some(([k, c]) => k !== "id" && cellText(c) !== "") || (out.has("id") && [...out.keys()].length > 1)) rows.push({ row: r, cells: out });
  }
  return { key, rows, warnings };
}

/** Read an .xlsx file: refuses anything that isn't this app's valuation workbook format. */
export async function parseWorkbook(bytes: Uint8Array, fileName: string): Promise<ParsedWorkbook> {
  const base = { fileName, made: null, household: null, sheets: [], warnings: [] };
  let sheets: ReadSheet[];
  try {
    sheets = await readXlsx(bytes);
  } catch (e) {
    return { ...base, refused: e instanceof Error ? e.message : "This file couldn't be read." };
  }
  return parseSheets(sheets, fileName);
}

/** The same as parseWorkbook, from sheets already read. */
export function parseSheets(sheets: readonly ReadSheet[], fileName: string): ParsedWorkbook {
  const base = { fileName, made: null, household: null, sheets: [], warnings: [] };
  const meta = readInstructions(sheets.find((s) => s.name === "Instructions"));
  if (meta.format !== WORKBOOK_FORMAT) {
    return { ...base, refused: meta.format ? `This workbook is in the format "${meta.format}", which this version of the app doesn't read.` : "This isn't a household valuation workbook (its Instructions sheet is missing or was changed). Download the blank template or export your valuations, and fill that in." };
  }
  const parsed: ParsedSheet[] = [];
  for (const key of Object.keys(SHEETS) as SheetKey[]) {
    const sheet = sheets.find((s) => s.name === SHEETS[key].name);
    if (sheet) parsed.push(parseSheet(key, sheet));
  }
  return { fileName, refused: null, made: meta.made && meta.made !== "Blank template" ? meta.made : null, household: meta.household, sheets: parsed, warnings: parsed.flatMap((p) => p.warnings) };
}

// Cell readers: each returns a value or throws a message naming the column.
class CellError extends Error {}

function textOf(row: ParsedRow, c: Col): string {
  const cell = row.cells.get(c.key);
  if (cell?.kind === "formula") throw new CellError(`${c.header}: the cell holds a formula. Type the value instead; formulas in input cells aren't read.`);
  if (cell?.kind === "error") throw new CellError(`${c.header}: the cell shows an error (${cell.text}).`);
  const t = cellText(cell);
  if (c.required && t === "") throw new CellError(`${c.header} is required.`);
  return t;
}

function dateOf(row: ParsedRow, c: Col): LocalDate | null {
  const cell = row.cells.get(c.key);
  const t = textOf(row, c);
  if (t === "") return null;
  if (cell?.kind === "number") {
    const d = Number.isInteger(cell.value) ? dateFromSerial(cell.value) : null;
    if (d) return d;
    throw new CellError(`${c.header}: "${t}" isn't a date.`);
  }
  const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(t);
  const uk = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(t);
  const candidate = iso ? `${iso[1]}-${iso[2]}-${iso[3]}` : uk ? `${uk[3]}-${(uk[2] as string).padStart(2, "0")}-${(uk[1] as string).padStart(2, "0")}` : null;
  if (candidate && isLocalDate(candidate)) return candidate;
  throw new CellError(`${c.header}: "${t}" isn't a date. Use a date cell, YYYY-MM-DD or DD/MM/YYYY.`);
}

function moneyOf(row: ParsedRow, c: Col, currency: string): number | null {
  const cell = row.cells.get(c.key);
  const t = textOf(row, c);
  if (t === "") return null;
  const exp = isCurrencyCode(currency) ? minorUnitExponent(currency) : 2;
  const scale = 10 ** exp;
  let value: number;
  if (cell?.kind === "number") value = cell.value;
  else {
    const clean = t.replace(/^[£$€₵]/, "").replace(/,(?=\d{3}(\D|$))/g, "");
    if (!/^-?\d+(\.\d+)?$/.test(clean)) throw new CellError(`${c.header}: "${t}" isn't an amount.`);
    value = Number(clean);
  }
  const minor = Math.round(value * scale);
  if (Math.abs(value * scale - minor) > 1e-6) throw new CellError(`${c.header}: ${t} has more than ${exp} decimal places.`);
  if (!Number.isSafeInteger(minor)) throw new CellError(`${c.header}: ${t} is too large.`);
  return minor;
}

function rateOf(row: ParsedRow, c: Col): string | null {
  const cell = row.cells.get(c.key);
  const t = textOf(row, c);
  if (t === "") return null;
  let text = t.replace(/%$/, "").trim();
  if (cell?.kind === "number" && cell.percent) text = String(Math.round(cell.value * 100 * 1e6) / 1e6);
  if (!PERCENT_TEXT.test(text)) throw new CellError(`${c.header}: "${t}" isn't a percentage such as 4.29 (up to 4 decimal places).`);
  return text;
}

function vocabOf<K extends string>(row: ParsedRow, c: Col, v: Vocabulary<K>): K | null {
  const t = textOf(row, c);
  if (t === "") return null;
  const k = fromVocab(v, t);
  if (k === null) throw new CellError(`${c.header}: "${t}" isn't one of the choices (see the Lists sheet).`);
  return k;
}

function countOf(row: ParsedRow, c: Col): number | null {
  const t = textOf(row, c);
  if (t === "") return null;
  if (!/^\d{1,2}$/.test(t)) throw new CellError(`${c.header}: "${t}" isn't a whole number.`);
  return Number(t);
}

const colOf = (key: SheetKey, k: string) => SHEETS[key].cols.find((c) => c.key === k) as Col;

interface RunState {
  doc: WorkspaceDocument;
  readonly now: Date;
  readonly made: string | null;
  /** Names of holdings added in this file → their new IDs. */
  readonly added: Map<string, HoldingId>;
  readonly outcomes: RowOutcome[];
}

function owners(doc: WorkspaceDocument, text: string): Id<"person">[] {
  if (text === "") return [];
  return text.split(/[;,]/).map((n) => n.trim()).filter(Boolean).map((n) => {
    const p = doc.persons.find((x) => x.nickname.toLowerCase() === n.toLowerCase());
    if (!p) throw new CellError(`Owners: there's no one called "${n}" in this workspace. Add them under People first.`);
    return p.id;
  });
}

function allocation(text: string): AllocationSlice[] {
  if (text === "") return [];
  return text.split(";").map((part) => part.trim()).filter(Boolean).map((part) => {
    const m = /^(.+?)\s+(\d{1,3})\s*%?$/.exec(part);
    const cls = m ? fromVocab(V.assetClass, m[1] as string) : null;
    if (!m || cls === null || !ASSET_CLASSES.includes(cls)) throw new CellError(`Investment split: "${part}" should be a kind and a whole percentage, e.g. Global shares 80.`);
    return { assetClass: cls, percent: Number(m[2]) };
  });
}

/** Fields that differ between two records (ignoring timestamps), for the preview. */
function changedFields(before: object, after: object, labels: Record<string, string>): string[] {
  const out: string[] = [];
  for (const [k, label] of Object.entries(labels)) {
    if (JSON.stringify((before as Record<string, unknown>)[k]) !== JSON.stringify((after as Record<string, unknown>)[k])) out.push(label);
  }
  return out;
}

const ASSET_FIELD_LABELS: Record<string, string> = { nickname: "Name", type: "Type", provider: "Provider", currency: "Currency", ownerIds: "Owners", access: "Access", accessNote: "Access note", status: "Status", openedOn: "Opened", closedOn: "Closed", inHousehold: "In household", noMortgage: "No mortgage", allocation: "Investment split" };
const DEBT_FIELD_LABELS: Record<string, string> = { nickname: "Name", type: "Type", provider: "Provider", currency: "Currency", ownerIds: "Owners", status: "Status", openedOn: "Opened", closedOn: "Closed", inHousehold: "In household", propertyId: "Secured on", terms: "Loan terms" };

function newValueOf(row: ParsedRow, key: "assets" | "debts", currency: string): ValueInput | null {
  const amount = moneyOf(row, colOf(key, "newValue"), currency);
  const date = dateOf(row, colOf(key, "newValueDate"));
  if (amount === null && date === null) return null;
  if (amount === null || date === null) throw new CellError(`Fill both ${colOf(key, "newValue").header} and ${colOf(key, "newValueDate").header}, or neither.`);
  return { date, amount, source: vocabOf(row, colOf(key, "newValueSource"), V.source) ?? "workbook", note: "" };
}

/** Record a value unless the same one is already there; a different one on that date is a conflict. */
function amountText(state: RunState, holdingId: string, minor: number): string {
  const h = [...state.doc.assets, ...state.doc.liabilities].find((x) => x.id === holdingId);
  return decimal(minor, h?.currency ?? state.doc.household.reportingCurrency);
}

function applyNewValue(state: RunState, holdingId: HoldingId, value: ValueInput, messages: string[]): "added" | "same" {
  const same = effectiveValuations(state.doc, holdingId).find((v) => v.date === value.date);
  if (same) {
    if (same.amount === value.amount) return "same";
    throw new ConflictError(`There is already a value of ${amountText(state, holdingId, same.amount)} on ${formatUkDate(value.date)}. To change it, edit that row on the Valuation history sheet.`);
  }
  state.doc = recordValue(state.doc, holdingId, value, state.now).doc;
  messages.push(`Value ${amountText(state, holdingId, value.amount)} on ${formatUkDate(value.date)}`);
  return "added";
}

class ConflictError extends Error {}

function edited(record: { updatedAt: string }, made: string | null): boolean {
  return made !== null && record.updatedAt > made;
}

function runRow(state: RunState, sheet: string, row: number, label: string, fn: (messages: string[]) => RowAction): void {
  const messages: string[] = [];
  const before = state.doc;
  try {
    const action = fn(messages);
    state.outcomes.push({ sheet, row, action, label, messages });
  } catch (e) {
    state.doc = before;
    if (e instanceof ConflictError) state.outcomes.push({ sheet, row, action: "conflict", label, messages: [e.message] });
    else if (e instanceof CellError || e instanceof ChangeError) state.outcomes.push({ sheet, row, action: "error", label, messages: [e.message] });
    else throw e;
  }
}

function assetRow(state: RunState, row: ParsedRow): void {
  const c = (k: string) => colOf("assets", k);
  const label = cellText(row.cells.get("name")) || cellText(row.cells.get("id")) || `Row ${row.row}`;
  runRow(state, SHEETS.assets.name, row.row, label, (messages) => {
    const id = textOf(row, c("id"));
    if (id.startsWith("(")) return "unchanged"; // a statement account listed for reading
    const currency = textOf(row, c("currency")).toUpperCase();
    const type = vocabOf(row, c("type"), V.assetType) as AssetType;
    if (!ASSET_TYPES.includes(type)) throw new CellError("Type isn't an asset type.");
    const existing = id ? state.doc.assets.find((a) => a.id === id) : undefined;
    if (id && !existing) throw new CellError(state.doc.liabilities.some((l) => l.id === id) ? "That ID is a debt: put it on the Liabilities sheet." : "No asset in this workspace has this ID. IDs can't be typed or copied; leave it blank to add a new asset.");
    if (!existing) nameClash(state, textOf(row, c("name")));
    const access = vocabOf(row, c("access"), V.access) as Access;
    if (!ACCESS_LEVELS.includes(access)) throw new CellError("Access isn't recognised.");
    const input: AssetInput = {
      type,
      nickname: textOf(row, c("name")),
      provider: textOf(row, c("provider")),
      currency,
      ownerIds: owners(state.doc, textOf(row, c("owners"))),
      accountId: existing?.accountId ?? null,
      inHousehold: vocabOf(row, c("inHousehold"), V.yesNo) === "yes",
      status: vocabOf(row, c("status"), V.status) as HoldingStatus,
      openedOn: dateOf(row, c("openedOn")),
      closedOn: dateOf(row, c("closedOn")),
      access,
      accessNote: textOf(row, c("accessNote")),
      allocation: allocation(textOf(row, c("allocation"))),
      noMortgage: vocabOf(row, c("noMortgage"), V.yesNo) === "yes",
    };
    const value = newValueOf(row, "assets", currency);
    if (!existing) {
      const name = input.nickname.trim().toLowerCase();
      const r = addAsset(state.doc, input, null, state.now);
      state.doc = r.doc;
      state.added.set(name, r.asset.id);
      messages.push(`New ${ASSET_TYPE_LABELS[type].toLowerCase()}`);
      if (value) applyNewValue(state, r.asset.id, value, messages);
      return "add";
    }
    const next = updateAsset(state.doc, existing.id, input, state.now);
    const changed = changedFields(existing, next.assets.find((a) => a.id === existing.id) as Asset, ASSET_FIELD_LABELS);
    if (changed.length && edited(existing, state.made)) throw new ConflictError(`Changed in the app after this workbook was made (${changed.join(", ")} differ). Export a new workbook and make the change there.`);
    if (changed.length) {
      state.doc = next;
      messages.push(`Changes: ${changed.join(", ")}`);
    }
    const v = value ? applyNewValue(state, existing.id, value, messages) : "same";
    return changed.length || v === "added" ? "update" : "unchanged";
  });
}

/** A new row named like an existing asset or debt is a likely duplicate: never added, never merged by name. */
function nameClash(state: RunState, nickname: string): void {
  const name = nickname.normalize("NFC").replace(/\s+/g, " ").trim().toLowerCase();
  const clash = [...state.doc.assets, ...state.doc.liabilities].find((h) => h.nickname.toLowerCase() === name);
  if (clash) throw new ConflictError(`"${clash.nickname}" is already recorded. To update it, use its row from an exported workbook (with its ID); to add a different one, give it a different name.`);
}

function propertyRef(state: RunState, text: string): Id<"asset"> | null {
  if (text === "") return null;
  if (state.doc.assets.some((a) => a.id === text)) return text as Id<"asset">;
  const added = state.added.get(text.toLowerCase());
  if (added && state.doc.assets.some((a) => a.id === added)) return added as Id<"asset">;
  throw new CellError(`Secured on: "${text}" isn't a property ID, or the name of a property added in this file.`);
}

function debtRow(state: RunState, row: ParsedRow): void {
  const c = (k: string) => colOf("debts", k);
  const label = cellText(row.cells.get("name")) || cellText(row.cells.get("id")) || `Row ${row.row}`;
  runRow(state, SHEETS.debts.name, row.row, label, (messages) => {
    const id = textOf(row, c("id"));
    if (id.startsWith("(")) return "unchanged";
    const currency = textOf(row, c("currency")).toUpperCase();
    const type = vocabOf(row, c("type"), V.debtType) as DebtType;
    if (!DEBT_TYPES.includes(type)) throw new CellError("Type isn't a debt type.");
    const existing = id ? state.doc.liabilities.find((l) => l.id === id) : undefined;
    if (id && !existing) throw new CellError(state.doc.assets.some((a) => a.id === id) ? "That ID is an asset: put it on the Assets sheet." : "No debt in this workspace has this ID. IDs can't be typed or copied; leave it blank to add a new debt.");
    if (!existing) nameClash(state, textOf(row, c("name")));
    const repayment = vocabOf(row, c("repayment"), V.repayment);
    const termsFields = ["interestOnlyPart", "instalment", "paymentDay", "firstPaymentDate", "maturityDate", "interestMethod", "overpaymentAllowance", "earlyRepaymentCharge", "earlyRepaymentUntil"];
    let terms: DebtTermsInput | null = null;
    if (repayment === null) {
      if (termsFields.some((k) => textOf(row, c(k)) !== "")) throw new CellError("Choose the Repayment type to record the loan's terms.");
      if (existing?.terms) throw new CellError("Repayment is blank, but this loan has terms recorded. Fill it in (terms can't be removed by an import).");
    } else {
      terms = {
        repayment,
        interestOnlyPart: moneyOf(row, c("interestOnlyPart"), currency),
        instalment: moneyOf(row, c("instalment"), currency),
        paymentDay: countOf(row, c("paymentDay")),
        firstPaymentDate: dateOf(row, c("firstPaymentDate")),
        maturityDate: dateOf(row, c("maturityDate")),
        interestMethod: vocabOf(row, c("interestMethod"), V.method) ?? "unknown",
        overpaymentAllowance: rateOf(row, c("overpaymentAllowance")),
        earlyRepaymentCharge: rateOf(row, c("earlyRepaymentCharge")),
        earlyRepaymentUntil: dateOf(row, c("earlyRepaymentUntil")),
        paymentSeriesId: existing?.terms?.paymentSeriesId ?? null,
      };
    }
    const input: DebtInput = {
      type,
      nickname: textOf(row, c("name")),
      provider: textOf(row, c("provider")),
      currency,
      ownerIds: owners(state.doc, textOf(row, c("owners"))),
      accountId: existing?.accountId ?? null,
      inHousehold: vocabOf(row, c("inHousehold"), V.yesNo) === "yes",
      status: vocabOf(row, c("status"), V.status) as HoldingStatus,
      openedOn: dateOf(row, c("openedOn")),
      closedOn: dateOf(row, c("closedOn")),
      propertyId: propertyRef(state, textOf(row, c("propertyId"))),
      terms,
    };
    const value = newValueOf(row, "debts", currency);
    if (!existing) {
      const name = input.nickname.trim().toLowerCase();
      const r = addDebt(state.doc, input, null, state.now);
      state.doc = r.doc;
      state.added.set(name, r.liability.id);
      messages.push(`New ${DEBT_TYPE_LABELS[type].toLowerCase()}`);
      if (value) applyNewValue(state, r.liability.id, value, messages);
      return "add";
    }
    const next = updateDebt(state.doc, existing.id, input, state.now);
    const changed = changedFields(existing, next.liabilities.find((l) => l.id === existing.id) as Liability, DEBT_FIELD_LABELS);
    if (changed.length && edited(existing, state.made)) throw new ConflictError(`Changed in the app after this workbook was made (${changed.join(", ")} differ). Export a new workbook and make the change there.`);
    if (changed.length) {
      state.doc = next;
      messages.push(`Changes: ${changed.join(", ")}`);
    }
    const v = value ? applyNewValue(state, existing.id, value, messages) : "same";
    return changed.length || v === "added" ? "update" : "unchanged";
  });
}

function holdingRef(state: RunState, text: string): Asset | Liability {
  const h = [...state.doc.assets, ...state.doc.liabilities].find((x) => x.id === text);
  if (h) return h;
  const added = state.added.get(text.toLowerCase());
  const a = added ? [...state.doc.assets, ...state.doc.liabilities].find((x) => x.id === added) : undefined;
  if (a) return a;
  throw new CellError(`"${text}" isn't the ID of an asset or debt in this workspace (or the name of one added in this file).`);
}

function valueRow(state: RunState, row: ParsedRow): void {
  const c = (k: string) => colOf("values", k);
  const holdingText = cellText(row.cells.get("holdingId"));
  const name = [...state.doc.assets, ...state.doc.liabilities].find((h) => h.id === holdingText)?.nickname ?? holdingText;
  let when = cellText(row.cells.get("date"));
  try {
    when = dateOf(row, c("date")) ?? when;
  } catch {
    // The row's own error says what's wrong with the date.
  }
  runRow(state, SHEETS.values.name, row.row, `${name} on ${when}`, (messages) => {
    const id = textOf(row, c("id"));
    const holding = holdingRef(state, textOf(row, c("holdingId")));
    const input: ValueInput = { date: dateOf(row, c("date")) as LocalDate, amount: moneyOf(row, c("amount"), holding.currency) as number, source: vocabOf(row, c("source"), V.source) ?? "workbook", note: textOf(row, c("note")) };
    if (input.amount < 0) throw new CellError("Amount can't be negative. Balances owed are positive.");
    if (!id) return applyNewValue(state, holding.id, input, messages) === "added" ? "add" : "unchanged";
    const existing = state.doc.valuations.find((v) => v.id === id);
    if (!existing) throw new CellError("No value in this workspace has this Value ID. Leave it blank to add a new value.");
    if (existing.holdingId !== holding.id) throw new CellError("This value belongs to a different asset or debt. IDs can't be moved between rows.");
    const same = existing.date === input.date && existing.amount === input.amount && existing.source === input.source && existing.note === input.note.normalize("NFC").replace(/\s+/g, " ").trim();
    if (same) return "unchanged";
    if (state.doc.valuations.some((v) => v.corrects === existing.id)) {
      // Already corrected: the same correction again changes nothing; a different one is a conflict.
      let latest: Valuation = existing;
      for (let next = state.doc.valuations.find((v) => v.corrects === latest.id); next; next = state.doc.valuations.find((v) => v.corrects === latest.id)) latest = next;
      if (latest.date === input.date && latest.amount === input.amount && latest.source === input.source && latest.note === input.note.normalize("NFC").replace(/\s+/g, " ").trim()) return "unchanged";
      throw new ConflictError("This value was corrected after the workbook was made. Export a new workbook and correct the newest value.");
    }
    state.doc = correctValue(state.doc, existing.id, input, state.now).doc;
    messages.push(`Corrected: ${amountText(state, holding.id, existing.amount)} on ${formatUkDate(existing.date)} → ${amountText(state, holding.id, input.amount)} on ${formatUkDate(input.date)} (the original is kept)`);
    return "update";
  });
}

function rateRows(state: RunState, rows: readonly ParsedRow[]): void {
  const c = (k: string) => colOf("rates", k);
  const groups = new Map<string, { holding: Asset | Liability; rows: { row: number; input: RateInput }[] }>();
  // Each holding's rows are set together; a row that can't be read is reported on its own.
  for (const row of rows) {
    try {
      const holding = holdingRef(state, textOf(row, c("holdingId")));
      const input: RateInput = { from: dateOf(row, c("from")) as LocalDate, until: dateOf(row, c("until")), kind: vocabOf(row, c("kind"), V.rateKind) as RateKind, annualRate: rateOf(row, c("rate")), source: vocabOf(row, c("source"), V.rateSource) as RateSource, note: textOf(row, c("note")) };
      const g = groups.get(holding.id) ?? { holding, rows: [] };
      g.rows.push({ row: row.row, input });
      groups.set(holding.id, g);
    } catch (e) {
      if (!(e instanceof CellError)) throw e;
      state.outcomes.push({ sheet: SHEETS.rates.name, row: row.row, action: "error", label: `Rate for ${cellText(row.cells.get("holdingId")) || "?"}`, messages: [e.message] });
    }
  }
  for (const g of groups.values()) {
    const first = g.rows[0]?.row ?? 0;
    runRow(state, SHEETS.rates.name, first, `${g.holding.nickname}: ${g.rows.length} rate period${g.rows.length === 1 ? "" : "s"}`, (messages) => {
      const current = "rates" in g.holding ? g.holding.rates : (g.holding.terms?.ratePeriods ?? []);
      const strip = (list: readonly { from: string; until: string | null; kind: string; annualRate: string | null; source: string; note: string }[]) => JSON.stringify([...list].map((r) => [r.from, r.until, r.kind, r.annualRate, r.source, r.note]).sort());
      if (strip(current) === strip(g.rows.map((r) => ({ ...r.input, note: r.input.note.normalize("NFC").replace(/\s+/g, " ").trim() })))) return "unchanged";
      if ("updatedAt" in g.holding && edited(g.holding, state.made)) throw new ConflictError("Rates or details changed in the app after this workbook was made. Export a new workbook and make the change there.");
      // Periods recorded in the app but missing from the sheet are kept.
      const kept = current.filter((p) => !g.rows.some((r) => r.input.from === p.from)).map((p) => ({ from: p.from, until: p.until, kind: p.kind, annualRate: p.annualRate, source: p.source, note: p.note }));
      state.doc = setRates(state.doc, g.holding.id, [...kept, ...g.rows.map((r) => r.input)], state.now);
      messages.push(`Rates set from rows ${g.rows.map((r) => r.row).join(", ")}${kept.length ? `; ${kept.length} earlier period${kept.length === 1 ? "" : "s"} kept` : ""}`);
      return "update";
    });
  }
}

function earmarkRow(state: RunState, row: ParsedRow): void {
  const c = (k: string) => colOf("earmarks", k);
  runRow(state, SHEETS.earmarks.name, row.row, cellText(row.cells.get("purpose")) || `Row ${row.row}`, (messages) => {
    const id = textOf(row, c("id"));
    const accountText = textOf(row, c("accountId"));
    if (accountText && !state.doc.accounts.some((a) => a.id === accountText)) throw new CellError("Held in: no statement account has this ID.");
    const currency = textOf(row, c("currency")).toUpperCase();
    if (!isCurrencyCode(currency)) throw new CellError(`Currency: "${currency}" isn't a currency code.`);
    const input: EarmarkInput = {
      accountId: accountText ? (accountText as Id<"account">) : null,
      currency: currency as CurrencyCode,
      amount: moneyOf(row, c("amount"), currency) as number,
      purpose: textOf(row, c("purpose")),
      kind: vocabOf(row, c("kind"), V.earmarkKind) as EarmarkKind,
      from: dateOf(row, c("from")) as LocalDate,
      until: dateOf(row, c("until")),
    };
    const status = vocabOf(row, c("status"), V.earmarkStatus) as EarmarkStatus;
    const statusDate = dateOf(row, c("statusDate"));
    if (status !== "active" && statusDate === null) throw new CellError("Status date is needed when the money was released or used.");
    const existing: Earmark | undefined = id ? state.doc.earmarks.find((e) => e.id === id) : undefined;
    if (id && !existing) throw new CellError("No money set aside in this workspace has this ID. Leave it blank to add new.");
    if (!existing) {
      const twin = state.doc.earmarks.find((e) => e.purpose.toLowerCase() === input.purpose.trim().toLowerCase() && e.amount === input.amount && e.currency === input.currency && e.from === input.from && e.accountId === input.accountId);
      if (twin) throw new ConflictError(`"${twin.purpose}" is already recorded with the same amount and date. To change it, use its row from an exported workbook (with its ID).`);
      const r = addEarmark(state.doc, input, state.now);
      state.doc = r.doc;
      if (status !== "active") state.doc = setEarmarkStatus(state.doc, r.earmark.id, status, statusDate, state.now);
      messages.push(`New: ${decimal(input.amount, input.currency)} ${currency} for ${input.purpose.trim()}`);
      return "add";
    }
    const fields = { accountId: existing.accountId, currency: existing.currency, amount: existing.amount, purpose: existing.purpose, kind: existing.kind, from: existing.from, until: existing.until };
    const sameFields = JSON.stringify(fields) === JSON.stringify({ ...input, purpose: input.purpose.trim() });
    const sameStatus = existing.status === status && existing.statusDate === (status === "active" ? null : statusDate);
    if (sameFields && sameStatus) return "unchanged";
    if (!sameFields) {
      state.doc = updateEarmark(state.doc, existing.id, input, state.now);
      messages.push("Details changed");
    }
    if (!sameStatus) {
      state.doc = setEarmarkStatus(state.doc, existing.id, status, status === "active" ? null : statusDate, state.now);
      messages.push(`Now: ${EARMARK_STATUS_LABELS[status]}`);
    }
    return "update";
  });
}

function run(doc: WorkspaceDocument, parsed: ParsedWorkbook, now: Date): { doc: WorkspaceDocument; preview: ImportPreview } {
  const empty = { add: 0, update: 0, unchanged: 0, conflict: 0, error: 0 };
  if (parsed.refused) return { doc, preview: { fileName: parsed.fileName, refused: parsed.refused, warnings: [], rows: [], counts: empty } };
  if (parsed.household && parsed.household !== doc.household.id) {
    return { doc, preview: { fileName: parsed.fileName, refused: "This workbook was exported from a different workspace, so its IDs don't belong here. Use the blank template to add records to this workspace.", warnings: [], rows: [], counts: empty } };
  }
  const state: RunState = { doc, now, made: parsed.made, added: new Map(), outcomes: [] };
  const rowsOf = (key: SheetKey) => parsed.sheets.find((s) => s.key === key)?.rows ?? [];
  for (const r of rowsOf("assets")) assetRow(state, r);
  for (const r of rowsOf("debts")) debtRow(state, r);
  rateRows(state, rowsOf("rates"));
  for (const r of rowsOf("values")) valueRow(state, r);
  for (const r of rowsOf("earmarks")) earmarkRow(state, r);
  const counts = { ...empty };
  for (const o of state.outcomes) counts[o.action] += 1;
  const warnings = [...parsed.warnings];
  if (state.outcomes.length === 0) warnings.push("The workbook has no rows to import.");
  return { doc: state.doc, preview: { fileName: parsed.fileName, refused: null, warnings, rows: state.outcomes, counts } };
}

/** What importing would do, row by row. Nothing is saved. */
export function previewImport(doc: WorkspaceDocument, parsed: ParsedWorkbook, now: Date = new Date()): ImportPreview {
  return run(doc, parsed, now).preview;
}

/**
 * Import the rows that can be imported (new, update); conflicts and errors
 * are skipped and listed. One audit entry; the session's Undo reverses it all.
 */
export function applyImport(doc: WorkspaceDocument, parsed: ParsedWorkbook, now: Date = new Date()): { doc: WorkspaceDocument; preview: ImportPreview } {
  const result = run(doc, parsed, now);
  if (result.preview.refused) throw new ChangeError(result.preview.refused);
  const { add, update, conflict, error } = result.preview.counts;
  if (add + update === 0) return { doc, preview: result.preview };
  const detail = `Valuation workbook imported: ${add} new, ${update} updated${conflict + error ? `, ${conflict + error} skipped` : ""}.`;
  return { doc: appendAudit(result.doc, "workbook.imported", detail, now), preview: result.preview };
}

export const WORKBOOK_SHEETS = SHEETS;
