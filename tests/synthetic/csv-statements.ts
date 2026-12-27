/**
 * Synthetic CSV statement files for import tests (PRD §1.2: synthetic data
 * only). Each generator renders a SyntheticStatement in one file format:
 *
 *  - the app's own statement-data template;
 *  - a Lloyds-style export (the column layout of the built-in starter layout);
 *  - an HSBC-style export (headerless date, description, signed amount).
 *
 * Account numbers are always fake 9999xxxx values, never realistic ones. The
 * layouts imitate column ORDER only; nothing here comes from a real statement.
 */
import { formatUkDate, type LocalDate } from "../../src/lib/dates";
import { toDecimalString, type Money } from "../../src/lib/money";
import { generateStatement, type StatementOptions, type SyntheticStatement } from "./statements";

export const FAKE_ACCOUNT_A = "99990001";
export const FAKE_ACCOUNT_B = "99990002";
export const FAKE_SORT_CODE = "99-99-99";

const uk = (d: LocalDate) => formatUkDate(d);
const dec = (m: Money | null) => (m ? toDecimalString(m) : "");

function csvLine(cells: readonly string[]): string {
  return cells.map((c) => (/[",\r\n]/.test(c) ? `"${c.replace(/"/g, '""')}"` : c)).join(",");
}

export const TEMPLATE_HEADER = [
  "Bank or provider", "Account nickname", "Account type", "Currency", "Account or card number", "Statement start date",
  "Statement end date", "Statement issue date", "Opening balance", "Closing balance", "Total money in", "Total money out",
  "Transaction date", "Posting date", "Description", "Money in", "Money out", "Running balance", "Type code", "Reference", "Page",
] as const;

export interface TemplateOptions {
  readonly nickname?: string;
  readonly accountNumber?: string | null;
  readonly accountType?: string;
  /** Leave the statement totals and balances out (transactions only). */
  readonly omitFigures?: boolean;
}

/** Statement details on the first row only; transactions on every row. */
export function templateCsv(s: SyntheticStatement, options: TemplateOptions = {}): string {
  const lines = [csvLine(TEMPLATE_HEADER)];
  s.transactions.forEach((t, i) => {
    const first = i === 0;
    const figures = first && !options.omitFigures;
    lines.push(
      csvLine([
        first ? s.institution : "",
        first ? (options.nickname ?? s.accountLabel) : "",
        first ? (options.accountType ?? "current") : "",
        first ? s.currency : "",
        first ? (options.accountNumber === undefined ? FAKE_ACCOUNT_A : (options.accountNumber ?? "")) : "",
        figures ? uk(s.periodStart) : "",
        figures ? uk(s.periodEnd) : "",
        "",
        figures ? dec(s.openingBalance) : "",
        figures ? dec(s.closingBalance) : "",
        figures ? dec(s.totalIn) : "",
        figures ? dec(s.totalOut) : "",
        uk(t.date),
        "",
        t.description,
        dec(t.moneyIn),
        dec(t.moneyOut),
        options.omitFigures ? "" : dec(t.balance),
        t.typeCode,
        "",
        "1",
      ]),
    );
  });
  return lines.join("\r\n") + "\r\n";
}

/** Lloyds-style export: header row, newest first, debit/credit columns, balance on every row. */
export function lloydsStyleCsv(s: SyntheticStatement, accountNumber = FAKE_ACCOUNT_A): string {
  const lines = ["Transaction Date,Transaction Type,Sort Code,Account Number,Transaction Description,Debit Amount,Credit Amount,Balance"];
  for (const t of [...s.transactions].reverse()) {
    lines.push(csvLine([uk(t.date), t.typeCode, `'${FAKE_SORT_CODE}`, accountNumber, t.description, dec(t.moneyOut), dec(t.moneyIn), dec(t.balance)]));
  }
  return lines.join("\n") + "\n";
}

/** HSBC-style export: no header, date / description / signed amount, newest first. */
export function hsbcStyleCsv(s: SyntheticStatement): string {
  return (
    [...s.transactions]
      .reverse()
      .map((t) => csvLine([uk(t.date), t.description, t.moneyIn ? dec(t.moneyIn) : `-${dec(t.moneyOut)}`]))
      .join("\n") + "\n"
  );
}

/** A CSV in a layout the app doesn't know (for column matching): amount sign reversed, ISO dates. */
export function unknownLayoutCsv(s: SyntheticStatement): string {
  const lines = ["Posted On,Payee Details,Value,Ref"];
  for (const t of s.transactions) {
    lines.push(csvLine([t.date, t.description, t.moneyOut ? dec(t.moneyOut) : `-${dec(t.moneyIn)}`, "SYNTHETIC"]));
  }
  return lines.join("\n") + "\n";
}

export function statement(options: Partial<StatementOptions> & { seed: number }): SyntheticStatement {
  return generateStatement({ periodStart: "2026-03-01", periodEnd: "2026-03-31", transactionCount: 12, ...options });
}

export const bytes = (text: string): Uint8Array => new TextEncoder().encode(text);
