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

export interface RunningBalanceCheck {
  readonly status: CheckStatus;
  readonly rowsChecked: number;
  readonly mismatches: number;
  readonly firstMismatchRow: number | null;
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

function chainMismatches(rows: readonly Transaction[], owed: boolean, opening: number | null): { mismatches: number; first: number | null } {
  let mismatches = 0;
  let first: number | null = null;
  let previous = opening;
  for (const row of rows) {
    const balance = row.balance as number;
    if (previous !== null) {
      const expected = owed ? previous - row.amount : previous + row.amount;
      if (expected !== balance) {
        mismatches += 1;
        first ??= row.sourceRow;
      }
    }
    previous = balance;
  }
  return { mismatches, first };
}

function runningBalanceCheck(rows: readonly Transaction[], owed: boolean, opening: number | null): RunningBalanceCheck {
  if (rows.length === 0) return { status: "not-available", rowsChecked: 0, mismatches: 0, firstMismatchRow: null, note: "The statement has no transactions." };
  if (rows.some((r) => r.balance === null)) {
    return { status: "not-available", rowsChecked: 0, mismatches: 0, firstMismatchRow: null, note: "Not every row shows a running balance." };
  }
  // Bank exports list newest first or oldest first. Use the date order, or try both when dates don't decide it.
  const firstDate = rows[0]?.date ?? "";
  const lastDate = rows.at(-1)?.date ?? "";
  const forward = chainMismatches(rows, owed, opening);
  const reversed = chainMismatches([...rows].reverse(), owed, opening);
  const useReversed = firstDate > lastDate || (firstDate === lastDate && reversed.mismatches < forward.mismatches);
  const result = useReversed ? reversed : forward;
  return {
    status: result.mismatches === 0 ? "pass" : "fail",
    rowsChecked: rows.length,
    mismatches: result.mismatches,
    firstMismatchRow: result.first,
    note:
      result.mismatches === 0
        ? "Each running balance follows from the one before."
        : `${result.mismatches} running balance${result.mismatches === 1 ? " doesn't" : "s don't"} follow from the row before.`,
  };
}

export function checkStatement(doc: WorkspaceDocument, statement: Statement): StatementChecks {
  const rows = statementRows(doc, statement.id);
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
  const opening = rows.length && rows.every((r) => r.balance !== null) ? openingBalance : null;
  return {
    moneyIn: totalCheck(statement.reported.moneyIn, extractedIn, "money in"),
    moneyOut: totalCheck(statement.reported.moneyOut, extractedOut, "money out"),
    closingBalance: closing,
    runningBalance: runningBalanceCheck(rows, owed, opening),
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
