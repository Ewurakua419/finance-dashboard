/**
 * The app's own generic statement-data template (PRD §13.4): a CSV that the
 * owner, or another tool, can fill in for any bank. One file holds one
 * account's statement. Statement-level columns may be filled on every row or
 * only once; if they are filled more than once the values must agree.
 *
 * The blank template has a header row and no data rows: no sample records.
 * Uploading it unchanged is recognised as "no rows" and creates nothing.
 */
import { isCurrencyCode, REPORTING_CURRENCY, type CurrencyCode } from "../money";
import { writeCsv } from "../csv/write";
import type { CsvRow } from "../csv/parse";
import { ACCOUNT_TYPES, MAX_SKIPPED_ROWS_KEPT, PROVIDER_MAX_LENGTH, SHORT_TEXT_MAX_LENGTH, type AccountType, type SkippedRow } from "../workspace/schema";
import { normaliseHeader } from "./headers";
import { EMPTY_REPORTED, StatementFileError, type ParsedRow, type ParsedStatement } from "./parsed";
import { cleanText, readDate, readPositiveAmount, readSignedAmount, ValueError } from "./values";

export const TEMPLATE_VERSION = 1;
export const TEMPLATE_PARSER_VERSION = 1;
export const TEMPLATE_FILE_NAME = "statement-data-template-v1.csv";
export const TEMPLATE_GUIDE_FILE_NAME = "statement-data-template-guide-v1.txt";

export const TEMPLATE_COLUMNS = {
  provider: "Bank or provider",
  nickname: "Account nickname",
  accountType: "Account type",
  currency: "Currency",
  accountNumber: "Account or card number",
  periodStart: "Statement start date",
  periodEnd: "Statement end date",
  issueDate: "Statement issue date",
  openingBalance: "Opening balance",
  closingBalance: "Closing balance",
  totalIn: "Total money in",
  totalOut: "Total money out",
  date: "Transaction date",
  postedDate: "Posting date",
  description: "Description",
  moneyIn: "Money in",
  moneyOut: "Money out",
  balance: "Running balance",
  typeCode: "Type code",
  reference: "Reference",
  page: "Page",
} as const;

type TemplateKey = keyof typeof TEMPLATE_COLUMNS;
const KEYS = Object.keys(TEMPLATE_COLUMNS) as TemplateKey[];
const STATEMENT_KEYS: readonly TemplateKey[] = [
  "provider", "nickname", "accountType", "currency", "accountNumber", "periodStart", "periodEnd", "issueDate",
  "openingBalance", "closingBalance", "totalIn", "totalOut",
];
const ROW_KEYS: readonly TemplateKey[] = ["date", "postedDate", "description", "moneyIn", "moneyOut", "balance", "typeCode", "reference", "page"];
const HEADER_TO_KEY = new Map<string, TemplateKey>(KEYS.map((k) => [normaliseHeader(TEMPLATE_COLUMNS[k]), k]));

const TYPE_WORDS: Record<string, AccountType> = {
  current: "current",
  "current account": "current",
  savings: "savings",
  "savings account": "savings",
  "credit card": "credit-card",
  "credit-card": "credit-card",
  card: "credit-card",
  loan: "loan",
  mortgage: "mortgage",
  investment: "investment",
  isa: "investment",
  pension: "pension",
  other: "other",
};

export function blankTemplateCsv(): string {
  return writeCsv([KEYS.map((k) => TEMPLATE_COLUMNS[k])]);
}

/** Plain-text guide shipped beside the template (PRD §13.4 "separate readme"). */
export function templateGuide(): string {
  return [
    `Household Finance: statement data template, version ${TEMPLATE_VERSION}`,
    "",
    "Use this when a statement can't be imported directly. One file = one account's statement.",
    "Keep the header row exactly as it is. Add one row per transaction. Leave optional cells empty.",
    "Do not add formulas or extra columns: unknown columns are refused.",
    "",
    "STATEMENT DETAILS (fill once, on any row; if repeated, every value must be the same)",
    `  ${TEMPLATE_COLUMNS.provider}: optional, e.g. the bank's name.`,
    `  ${TEMPLATE_COLUMNS.nickname}: optional, your own name for the account. Used to match or create the account.`,
    `  ${TEMPLATE_COLUMNS.accountType}: optional. One of: current, savings, credit card, loan, mortgage, investment, pension, other.`,
    `  ${TEMPLATE_COLUMNS.currency}: optional three-letter code such as GBP or GHS. Empty means GBP.`,
    `  ${TEMPLATE_COLUMNS.accountNumber}: optional. Used only to recognise the account. The app keeps the last 4 digits and a`,
    "    scrambled fingerprint; the full number is never stored.",
    `  ${TEMPLATE_COLUMNS.periodStart} / ${TEMPLATE_COLUMNS.periodEnd} / ${TEMPLATE_COLUMNS.issueDate}: optional dates.`,
    `  ${TEMPLATE_COLUMNS.openingBalance} / ${TEMPLATE_COLUMNS.closingBalance}: optional. For current and savings accounts, the balance`,
    "    (negative if overdrawn). For credit cards, loans and mortgages, the amount you owe (positive).",
    `  ${TEMPLATE_COLUMNS.totalIn} / ${TEMPLATE_COLUMNS.totalOut}: optional totals printed on the statement, as positive amounts.`,
    "",
    "TRANSACTIONS (one row each)",
    `  ${TEMPLATE_COLUMNS.date}: the date the payment happened. Required unless ${TEMPLATE_COLUMNS.postedDate} is given.`,
    `  ${TEMPLATE_COLUMNS.postedDate}: optional date the bank posted it.`,
    `  ${TEMPLATE_COLUMNS.description}: the text on the statement.`,
    `  ${TEMPLATE_COLUMNS.moneyIn} / ${TEMPLATE_COLUMNS.moneyOut}: fill exactly one, as a positive amount.`,
    `  ${TEMPLATE_COLUMNS.balance}: optional, same convention as the opening balance.`,
    `  ${TEMPLATE_COLUMNS.typeCode}, ${TEMPLATE_COLUMNS.reference}, ${TEMPLATE_COLUMNS.page}: optional.`,
    "",
    "FORMATS",
    "  Dates: dd/mm/yyyy (e.g. 05/03/2025) or yyyy-mm-dd. Two-digit years are refused.",
    "  Amounts: digits with a decimal point, e.g. 1234.56 or 1,234.56. No more decimal places than the currency uses.",
    "  Currency symbols are allowed and ignored. Save the file as CSV (UTF-8).",
    "",
    "For other tools: fill this schema with data only. Do not include formulas, macros or links.",
  ].join("\r\n");
}

/** True when the header row looks like this template (most of its columns are template columns). */
export function looksLikeTemplate(header: readonly string[]): boolean {
  const known = header.filter((h) => HEADER_TO_KEY.has(normaliseHeader(h))).length;
  return known >= 5;
}

class RowError extends Error {}

export function parseTemplate(rows: readonly CsvRow[]): ParsedStatement | "blank" {
  const [header, ...data] = rows;
  if (!header) throw new StatementFileError("The file is empty.");
  const index = new Map<TemplateKey, number>();
  header.cells.forEach((cell, i) => {
    const key = HEADER_TO_KEY.get(normaliseHeader(cell));
    if (!key) {
      if (cell.trim() === "") return;
      throw new StatementFileError(`The column "${cell}" isn't part of the statement template. Remove it, or download a fresh template.`);
    }
    if (index.has(key)) throw new StatementFileError(`The column "${cell}" appears twice.`);
    index.set(key, i);
  });
  for (const required of ["description", "moneyIn", "moneyOut"] as const) {
    if (!index.has(required)) throw new StatementFileError(`The column "${TEMPLATE_COLUMNS[required]}" is missing. Download a fresh template.`);
  }
  if (!index.has("date") && !index.has("postedDate")) {
    throw new StatementFileError(`The column "${TEMPLATE_COLUMNS.date}" is missing. Download a fresh template.`);
  }
  const cell = (row: CsvRow, key: TemplateKey): string => {
    const i = index.get(key);
    return i === undefined ? "" : (row.cells[i] ?? "").trim();
  };

  // Statement-level values must agree wherever they appear.
  const statementValues = new Map<TemplateKey, { value: string; row: number }>();
  for (const row of data) {
    for (const key of STATEMENT_KEYS) {
      const value = cell(row, key);
      if (value === "") continue;
      const seen = statementValues.get(key);
      if (seen && seen.value !== value) {
        throw new StatementFileError(
          `"${TEMPLATE_COLUMNS[key]}" is "${seen.value}" on row ${seen.row} but "${value}" on row ${row.row}. One file holds one statement; split it into separate files.`,
        );
      }
      if (!seen) statementValues.set(key, { value, row: row.row });
    }
  }
  const sv = (key: TemplateKey) => statementValues.get(key)?.value ?? "";
  const dataRows = data.filter((row) => ROW_KEYS.some((k) => cell(row, k) !== ""));
  if (dataRows.length === 0 && statementValues.size === 0) return "blank";

  const currencyText = sv("currency").toUpperCase();
  if (currencyText !== "" && !isCurrencyCode(currencyText)) {
    throw new StatementFileError(`"${sv("currency")}" isn't a currency code the app knows. Use a three-letter code such as GBP.`);
  }
  const currency: CurrencyCode = currencyText === "" ? REPORTING_CURRENCY : (currencyText as CurrencyCode);
  const typeText = sv("accountType").toLowerCase().replace(/\s+/g, " ");
  let type: AccountType | null = null;
  if (typeText !== "") {
    type = TYPE_WORDS[typeText] ?? ACCOUNT_TYPES.find((t) => t === typeText) ?? null;
    if (!type) throw new StatementFileError(`"${sv("accountType")}" isn't an account type the app knows. Use current, savings, credit card, loan, mortgage, investment, pension or other.`);
  }
  const statementField = <T>(key: TemplateKey, read: (v: string) => T): T | null => {
    const v = sv(key);
    if (v === "") return null;
    try {
      return read(v);
    } catch (error) {
      if (error instanceof ValueError) throw new StatementFileError(`${TEMPLATE_COLUMNS[key]}: ${error.message}.`);
      throw error;
    }
  };
  const reported = {
    ...EMPTY_REPORTED,
    periodStart: statementField("periodStart", (v) => readDate(v)),
    periodEnd: statementField("periodEnd", (v) => readDate(v)),
    issueDate: statementField("issueDate", (v) => readDate(v)),
    openingBalance: statementField("openingBalance", (v) => readSignedAmount(v, currency)),
    closingBalance: statementField("closingBalance", (v) => readSignedAmount(v, currency)),
    moneyIn: statementField("totalIn", (v) => readPositiveAmount(v, currency)),
    moneyOut: statementField("totalOut", (v) => readPositiveAmount(v, currency)),
  };
  if (reported.periodStart && reported.periodEnd && reported.periodEnd < reported.periodStart) {
    throw new StatementFileError("The statement end date is before the start date.");
  }

  const parsedRows: ParsedRow[] = [];
  const skipped: SkippedRow[] = [];
  let skippedCount = 0;
  for (const row of dataRows) {
    try {
      const read = <T>(key: TemplateKey, fn: (v: string) => T): T | null => {
        const v = cell(row, key);
        if (v === "") return null;
        try {
          return fn(v);
        } catch (error) {
          if (error instanceof ValueError) throw new RowError(`${TEMPLATE_COLUMNS[key]}: ${error.message}`);
          throw error;
        }
      };
      const date = read("date", (v) => readDate(v));
      const postedDate = read("postedDate", (v) => readDate(v));
      if (!date && !postedDate) throw new RowError(`${TEMPLATE_COLUMNS.date} is empty`);
      const moneyIn = read("moneyIn", (v) => readPositiveAmount(v, currency));
      const moneyOut = read("moneyOut", (v) => readPositiveAmount(v, currency));
      if (moneyIn === null && moneyOut === null) throw new RowError(`fill ${TEMPLATE_COLUMNS.moneyIn} or ${TEMPLATE_COLUMNS.moneyOut}`);
      if (moneyIn !== null && moneyOut !== null) throw new RowError(`fill only one of ${TEMPLATE_COLUMNS.moneyIn} and ${TEMPLATE_COLUMNS.moneyOut}`);
      const page = read("page", (v) => {
        if (!/^\d{1,5}$/.test(v) || Number(v) < 1) throw new ValueError(`"${v}" is not a page number`);
        return Number(v);
      });
      parsedRows.push({
        sourceRow: row.row,
        sourcePage: page,
        date: (date ?? postedDate) as NonNullable<typeof date>,
        postedDate,
        dateBasis: date ? "transaction" : "posting",
        description: cleanText(cell(row, "description")),
        amount: moneyIn !== null ? moneyIn : -(moneyOut as number),
        balance: read("balance", (v) => readSignedAmount(v, currency)),
        typeCode: cleanText(cell(row, "typeCode"), SHORT_TEXT_MAX_LENGTH) || null,
        reference: cleanText(cell(row, "reference"), SHORT_TEXT_MAX_LENGTH) || null,
      });
    } catch (error) {
      if (!(error instanceof RowError)) throw error;
      skippedCount += 1;
      if (skipped.length < MAX_SKIPPED_ROWS_KEPT) skipped.push({ row: row.row, reason: error.message });
    }
  }

  const provider = cleanText(sv("provider"), PROVIDER_MAX_LENGTH) || null;
  const nickname = cleanText(sv("nickname"), 80) || null;
  return {
    format: "csv-template",
    layoutId: null,
    layoutName: `Statement data template v${TEMPLATE_VERSION}`,
    parserVersion: TEMPLATE_PARSER_VERSION,
    currency,
    hint: { provider, nickname, productName: null, type, accountNumber: sv("accountNumber") || null },
    reported,
    rows: parsedRows,
    rowsRead: dataRows.length,
    skipped,
    skippedCount,
    fields: [],
    pdf: null,
    expectedRepayment: null,
  };
}
