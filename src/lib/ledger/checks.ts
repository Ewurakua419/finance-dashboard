/**
 * Basic statement checks (PRD §4.4 "automatically run available checks",
 * §7.1 independent checks, never netted). The full reconciliation view and
 * report come later; these checks run on every statement now.
 *
 * Money in and money out are always compared separately. If both are £50
 * short, both checks fail, even though the closing balance would still agree.
 * A check whose inputs the file didn't supply is "not available", never a pass
 * and never zero.
 *
 * Extracted totals use EVERY row read from the statement, including rows that
 * are hidden as duplicates of another statement, because the statement itself
 * printed them.
 */
import type { Account, Statement, Transaction, WorkspaceDocument } from "../workspace/schema";
import { usesAmountOwed } from "./accounts";

export type CheckStatus = "pass" | "fail" | "not-available";

export interface AmountCheck {
  readonly status: CheckStatus;
  readonly reported: number | null;
  readonly calculated: number;
  /** calculated − reported, when both exist. */
  readonly difference: number | null;
  readonly note: string;
}

/** A printed running balance that doesn't follow from the one before (PRD §7.1 "first divergence and subsequent independent divergence points"). */
export interface BalanceDivergence {
  readonly transactionId: Transaction["id"];
  readonly row: number | null;
  readonly page: number | null;
  /** Balance expected from the previous printed balance (or the opening balance) and every amount since. */
  readonly expected: number;
  readonly reported: number;
  /** reported − expected. */
  readonly difference: number;
}

/** Divergence points kept per statement (the count is always exact). */
export const MAX_DIVERGENCES_KEPT = 200;

export interface RunningBalanceCheck {
  readonly status: CheckStatus;
  readonly rowsChecked: number;
  readonly mismatches: number;
  readonly firstMismatchRow: number | null;
  /** Each divergence is independent: checking restarts from the printed balance after it. */
  readonly divergences: readonly BalanceDivergence[];
  readonly note: string;
}

export interface StatementChecks {
  readonly moneyIn: AmountCheck;
  readonly moneyOut: AmountCheck;
  readonly closingBalance: AmountCheck;
  readonly runningBalance: RunningBalanceCheck;
  readonly extractedMoneyIn: number;
  readonly extractedMoneyOut: number;
  readonly rows: number;
  readonly hiddenDuplicates: number;
}

export type StatementStatus = "checked" | "transactions-only" | "problems" | "unassigned";

export const STATEMENT_STATUS_LABELS: Record<StatementStatus, string> = {
  checked: "Imported and checked",
  "transactions-only": "Imported: transactions only (no totals or balances in the file)",
  problems: "Imported with problems",
  unassigned: "Imported: account not chosen yet",
};

function totalCheck(reported: number | null, calculated: number, label: string): AmountCheck {
  if (reported === null) return { status: "not-available", reported, calculated, difference: null, note: `The file doesn't give a total for ${label}.` };
  const difference = calculated - reported;
  return {
    status: difference === 0 ? "pass" : "fail",
    reported,
    calculated,
    difference,
    note: difference === 0 ? `Transactions add up to the ${label} total on the statement.` : `Transactions don't add up to the ${label} total on the statement.`,
  };
}

/** Rows of a statement in source order. */
export function statementRows(doc: WorkspaceDocument, statementId: string): Transaction[] {
  return doc.transactions.filter((t) => t.statementId === statementId).sort((a, b) => (a.sourceRow ?? 0) - (b.sourceRow ?? 0));
}

/**
 * Walk the rows in order. Where a row prints a balance, it must equal the last
 * printed balance (or the opening balance) plus every amount since. Rows
 * without a printed balance (e.g. HSBC prints one per day) are carried along.
 */
function chainMismatches(
  rows: readonly Transaction[],
  owed: boolean,
  opening: number | null,
): { mismatches: number; first: number | null; checked: number; divergences: BalanceDivergence[] } {
  let mismatches = 0;
  let first: number | null = null;
  let checked = 0;
  let expected = opening;
  const divergences: BalanceDivergence[] = [];
  for (const row of rows) {
    if (expected !== null) expected = owed ? expected - row.amount : expected + row.amount;
    if (row.balance === null) continue;
    if (expected !== null) {
      checked += 1;
      if (expected !== row.balance) {
        mismatches += 1;
        first ??= row.sourceRow;
        if (divergences.length < MAX_DIVERGENCES_KEPT) {
          divergences.push({ transactionId: row.id, row: row.sourceRow, page: row.sourcePage, expected, reported: row.balance, difference: row.balance - expected });
        }
      }
    }
    expected = row.balance;
  }
  return { mismatches, first, checked, divergences };
}

function runningBalanceCheck(rows: readonly Transaction[], owed: boolean, opening: number | null): RunningBalanceCheck {
  if (rows.length === 0) return { status: "not-available", rowsChecked: 0, mismatches: 0, firstMismatchRow: null, divergences: [], note: "The statement has no transactions." };
  const printed = rows.filter((r) => r.balance !== null).length;
  if (printed === 0 || (printed === 1 && opening === null)) {
    return { status: "not-available", rowsChecked: 0, mismatches: 0, firstMismatchRow: null, divergences: [], note: "The statement doesn't print running balances next to its transactions." };
  }
  // Files list newest first or oldest first. Use the date order; when the dates don't decide it, the order whose balances chain better.
  const firstDate = rows[0]?.date ?? "";
  const lastDate = rows.at(-1)?.date ?? "";
  const reversedRows = [...rows].reverse();
  const newestFirst =
    firstDate > lastDate || (firstDate === lastDate && chainMismatches(reversedRows, owed, null).mismatches < chainMismatches(rows, owed, null).mismatches);
  // The opening balance comes before the oldest row.
  const result = chainMismatches(newestFirst ? reversedRows : rows, owed, opening);
  if (result.checked === 0) {
    return { status: "not-available", rowsChecked: 0, mismatches: 0, firstMismatchRow: null, divergences: [], note: "There aren't enough printed balances to check." };
  }
  const partial = printed < rows.length ? ` (${printed} of ${rows.length} rows print a balance)` : "";
  return {
    status: result.mismatches === 0 ? "pass" : "fail",
    rowsChecked: result.checked,
    mismatches: result.mismatches,
    firstMismatchRow: result.first,
    divergences: result.divergences,
    note:
      result.mismatches === 0
        ? `Each printed running balance follows from the one before${partial}.`
        : `${result.mismatches} running balance${result.mismatches === 1 ? " doesn't" : "s don't"} follow from the row before${partial}.`,
  };
}

/** `rows` may be passed when the caller already has the statement's rows (any order). */
export function checkStatement(doc: WorkspaceDocument, statement: Statement, rows: readonly Transaction[] = statementRows(doc, statement.id)): StatementChecks {
  if (rows.some((t, i) => i > 0 && ((rows[i - 1] as Transaction).sourceRow ?? 0) > (t.sourceRow ?? 0))) rows = [...rows].sort((a, b) => (a.sourceRow ?? 0) - (b.sourceRow ?? 0));
  const account: Account | undefined = statement.accountId ? doc.accounts.find((a) => a.id === statement.accountId) : undefined;
  const owed = account ? usesAmountOwed(account.type) : false;
  let extractedIn = 0;
  let extractedOut = 0;
  for (const row of rows) {
    if (row.amount > 0) extractedIn += row.amount;
    else extractedOut -= row.amount;
  }
  const { openingBalance, closingBalance } = statement.reported;
  let closing: AmountCheck;
  if (openingBalance === null || closingBalance === null) {
    const calculated = 0;
    closing = { status: "not-available", reported: closingBalance, calculated, difference: null, note: "The file doesn't give both an opening and a closing balance." };
  } else {
    const calculated = owed ? openingBalance + extractedOut - extractedIn : openingBalance + extractedIn - extractedOut;
    const difference = calculated - closingBalance;
    const equation = owed ? "opening amount owed + money out − money in" : "opening balance + money in − money out";
    closing = {
      status: difference === 0 ? "pass" : "fail",
      reported: closingBalance,
      calculated,
      difference,
      note: difference === 0 ? `The closing balance equals ${equation}.` : `The closing balance on the statement differs from ${equation}.`,
    };
  }
  return {
    moneyIn: totalCheck(statement.reported.moneyIn, extractedIn, "money in"),
    moneyOut: totalCheck(statement.reported.moneyOut, extractedOut, "money out"),
    closingBalance: closing,
    runningBalance: runningBalanceCheck(rows, owed, openingBalance),
    extractedMoneyIn: extractedIn,
    extractedMoneyOut: extractedOut,
    rows: rows.length,
    hiddenDuplicates: rows.filter((r) => r.duplicateOf !== null).length,
  };
}

export function statementStatus(statement: Statement, checks: StatementChecks): StatementStatus {
  if (statement.accountId === null) return "unassigned";
  const all = [checks.moneyIn, checks.moneyOut, checks.closingBalance, checks.runningBalance];
  if (statement.skippedRowCount > 0 || all.some((c) => c.status === "fail")) return "problems";
  if (all.every((c) => c.status === "not-available")) return "transactions-only";
  return "checked";
}

/** Dates the statement covers: the reported period, or the first and last transaction dates (labelled as such). */
export function statementPeriod(doc: WorkspaceDocument, statement: Statement): { from: string | null; to: string | null; reported: boolean } {
  if (statement.reported.periodStart && statement.reported.periodEnd) {
    return { from: statement.reported.periodStart, to: statement.reported.periodEnd, reported: true };
  }
  const dates = statementRows(doc, statement.id).map((t) => t.date).sort();
  return { from: statement.reported.periodStart ?? dates[0] ?? null, to: statement.reported.periodEnd ?? dates.at(-1) ?? null, reported: false };
}
