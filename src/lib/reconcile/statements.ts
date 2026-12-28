/**
 * Statement reconciliation (PRD §7.1–§7.3).
 *
 * Every statement gets independent checks that are never netted:
 *  - Credit discrepancy = extracted credits − statement credits;
 *  - Debit discrepancy  = extracted debits − statement debits;
 *  - Closing balance check = reported closing − calculated closing
 *    (opening and the extracted movements, in the account's convention);
 *  - the printed summary equation (do the statement's own figures agree?);
 *  - running balances, with every independent divergence point;
 *  - the previous statement's closing against this opening, and any gap or
 *    overlap between them.
 * Neither direction offsets, conceals or clears the other: £50 short on both
 * sides is two failed checks on one statement even though the closing
 * balance agrees. A total the statement doesn't print is "Not available",
 * never zero. Amounts are compared exactly in minor units, with no tolerance.
 *
 * When a check fails, the evidence is examined to localise it: "Difference
 * located" (a running balance pins the row), "Possible cause" (rows whose
 * amounts would explain it, or unreadable rows), "Cause not identified", "No
 * difference" or "Check unavailable", always with the reason. Parsing and
 * coverage issues are kept apart from amount reconciliation.
 */
import { addDays, daysBetween, type LocalDate } from "../dates";
import { usesAmountOwed } from "../ledger/accounts";
import { checkStatement, type BalanceDivergence, type RunningBalanceCheck } from "../ledger/checks";
import type { Id } from "../ids";
import type { CurrencyCode } from "../money";
import type { Account, Statement, Transaction, WorkspaceDocument } from "../workspace/schema";
import { amountText, discrepancyText, rangeText } from "./text";

export type DirectionStatus = "matches" | "differs" | "not-available";

export interface DirectionCheck {
  readonly direction: "credit" | "debit";
  /** "Money in" / "Money out" for bank accounts; "Credits (payments and refunds)" / "Debits (purchases and charges)" for cards and loans. */
  readonly label: string;
  readonly status: DirectionStatus;
  readonly reported: number | null;
  readonly extracted: number;
  /** extracted − reported, in minor units; null when the statement doesn't print the total. */
  readonly discrepancy: number | null;
  readonly text: string;
}

export interface ClosingBalanceCheck {
  readonly status: DirectionStatus;
  readonly reportedOpening: number | null;
  readonly reportedClosing: number | null;
  readonly calculatedClosing: number | null;
  /** reported closing − calculated closing. */
  readonly difference: number | null;
  readonly formula: string;
  readonly text: string;
}

/** The statement's own printed figures against each other: a bank-summary inconsistency, not an extraction problem. */
export interface SummaryEquationCheck {
  readonly status: DirectionStatus;
  /** printed closing − (printed opening ± printed totals). */
  readonly difference: number | null;
  readonly text: string;
}

export interface AdjacentCheck {
  readonly status: DirectionStatus;
  readonly previousStatementId: Id<"statement"> | null;
  readonly previousFileName: string | null;
  readonly previousClosing: number | null;
  /** this opening − previous closing. */
  readonly difference: number | null;
  /** Days with no statement between the previous one and this one (0 = continuous; negative = overlap). */
  readonly gapDays: number | null;
  readonly text: string;
}

export type Localisation = "located" | "possible-cause" | "not-identified" | "no-difference" | "unavailable";

export const LOCALISATION_LABELS: Record<Localisation, string> = {
  located: "Difference located",
  "possible-cause": "Possible cause",
  "not-identified": "Cause not identified",
  "no-difference": "No difference",
  unavailable: "Check unavailable",
};

export interface CandidateRow {
  readonly transactionId: Id<"transaction"> | null;
  readonly row: number | null;
  readonly page: number | null;
  readonly date: LocalDate | null;
  readonly description: string;
  readonly amount: number | null;
  readonly reason: string;
}

export type ReconciliationStatus = "reconciled" | "needs-reconciliation" | "transactions-only" | "unassigned";

export const RECONCILIATION_STATUS_LABELS: Record<ReconciliationStatus, string> = {
  reconciled: "Reconciled",
  "needs-reconciliation": "Needs reconciliation",
  "transactions-only": "Transactions only (no totals or balances to check)",
  unassigned: "Account not chosen yet",
};

export type IssueType = "credit" | "debit" | "closing" | "summary" | "running" | "adjacent" | "gap" | "skipped-rows";

export const ISSUE_LABELS: Record<IssueType, string> = {
  credit: "Credit discrepancy",
  debit: "Debit discrepancy",
  closing: "Closing balance check",
  summary: "Statement's own figures disagree",
  running: "Running balance",
  adjacent: "Previous statement's closing balance",
  gap: "Gap before this statement",
  "skipped-rows": "Rows that couldn't be read",
};

export type PeriodSource = "reported" | "statement-date" | "previous-statement" | "transactions" | "unknown";

export interface StatementPeriod {
  readonly from: LocalDate | null;
  readonly to: LocalDate | null;
  readonly fromSource: PeriodSource;
  readonly toSource: PeriodSource;
}

export interface StatementReconciliation {
  readonly statement: Statement;
  readonly account: Account | null;
  readonly currency: CurrencyCode;
  readonly owed: boolean;
  readonly period: StatementPeriod;
  readonly credit: DirectionCheck;
  readonly debit: DirectionCheck;
  readonly closing: ClosingBalanceCheck;
  readonly summary: SummaryEquationCheck;
  readonly running: RunningBalanceCheck;
  readonly adjacent: AdjacentCheck;
  readonly localisation: { readonly outcome: Localisation; readonly reason: string; readonly candidates: readonly CandidateRow[] };
  readonly status: ReconciliationStatus;
  /** Amount checks that failed (credit, debit, closing, summary, running) plus parsing and coverage notes (adjacent, gap, skipped-rows). */
  readonly issues: readonly IssueType[];
  /** Plain-English date completeness and validation notes (the "Comments" column). */
  readonly comments: readonly string[];
  readonly rows: number;
  readonly hiddenDuplicates: number;
  /** Rows whose date is the posting date because the statement gave no transaction date. */
  readonly postingDateRows: number;
}

const AMOUNT_ISSUES: readonly IssueType[] = ["credit", "debit", "closing", "summary", "running"];
export const isAmountIssue = (issue: IssueType): boolean => AMOUNT_ISSUES.includes(issue);

function direction(kind: "credit" | "debit", owed: boolean, reported: number | null, extracted: number, currency: CurrencyCode): DirectionCheck {
  const label = kind === "credit" ? (owed ? "Credits (payments and refunds)" : "Money in") : owed ? "Debits (purchases and charges)" : "Money out";
  if (reported === null) return { direction: kind, label, status: "not-available", reported, extracted, discrepancy: null, text: "Not available — statement does not show total" };
  const discrepancy = extracted - reported;
  return { direction: kind, label, status: discrepancy === 0 ? "matches" : "differs", reported, extracted, discrepancy, text: discrepancyText(discrepancy, currency) };
}

/** The period a statement covers, and where each end came from (PRD §5: a start inferred from the previous statement is labelled). */
function periodOf(statement: Statement, rows: readonly Transaction[], previousEnd: LocalDate | null): StatementPeriod {
  const r = statement.reported;
  const dates = rows.map((t) => t.date).sort();
  let to: LocalDate | null = r.periodEnd;
  let toSource: PeriodSource = to ? "reported" : "unknown";
  if (!to && r.issueDate) {
    to = r.issueDate;
    toSource = "statement-date";
  }
  if (!to && dates.length) {
    to = dates.at(-1) ?? null;
    toSource = "transactions";
  }
  let from: LocalDate | null = r.periodStart;
  let fromSource: PeriodSource = from ? "reported" : "unknown";
  // Only a printed end (period end or statement date) can stand on the previous statement's end:
  // an end guessed from the rows would claim dates the file may not cover and hide a gap.
  if (!from && previousEnd && to && previousEnd < to && toSource !== "transactions") {
    from = addDays(previousEnd, 1);
    fromSource = "previous-statement";
  }
  if (!from && dates.length) {
    from = dates[0] ?? null;
    fromSource = "transactions";
  }
  return { from, to, fromSource, toSource };
}

function localise(
  credit: DirectionCheck,
  debit: DirectionCheck,
  closing: ClosingBalanceCheck,
  summary: SummaryEquationCheck,
  running: RunningBalanceCheck,
  rows: readonly Transaction[],
  statement: Statement,
  currency: CurrencyCode,
): StatementReconciliation["localisation"] {
  const checks = [credit.status, debit.status, closing.status, summary.status, running.status === "pass" ? "matches" : running.status === "fail" ? "differs" : "not-available"];
  if (checks.every((c) => c === "not-available")) {
    return { outcome: "unavailable", reason: "The statement doesn't print totals, balances or running balances to check against.", candidates: [] };
  }
  if (checks.every((c) => c !== "differs")) return { outcome: "no-difference", reason: "Every check that the statement allows agrees exactly.", candidates: [] };

  const byId = new Map(rows.map((t) => [t.id as string, t]));
  const candidate = (t: Transaction, reason: string): CandidateRow => ({ transactionId: t.id, row: t.sourceRow, page: t.sourcePage, date: t.date, description: t.description, amount: t.amount, reason });

  // 1. Running balances pin the row exactly.
  if (running.divergences.length > 0) {
    const candidates = running.divergences.map((d: BalanceDivergence) => {
      const t = byId.get(d.transactionId) as Transaction;
      const diff = Math.abs(d.difference);
      let why = `The printed balance after this row is ${amountText(d.reported, currency)}; the balance before it and the amounts since give ${amountText(d.expected, currency)} (${amountText(diff, currency)} apart).`;
      if (diff === 2 * Math.abs(t.amount)) why += " This row's amount may have been read with the wrong sign (money in instead of out, or the reverse).";
      else if (decimalSlip(Math.abs(t.amount), diff)) why += " This row's amount may have been read with the decimal point in the wrong place.";
      else why += " A row may be missing just before this one, or this row's amount may be misread.";
      return candidate(t, why);
    });
    return {
      outcome: "located",
      reason: `${running.mismatches === 1 ? "One printed running balance doesn't" : `${running.mismatches} printed running balances don't`} follow from the row before; each point is shown.`,
      candidates,
    };
  }

  // 2. No running balances: look for rows whose amounts explain the differences.
  const candidates: CandidateRow[] = [];
  const credits = rows.filter((t) => t.amount > 0);
  const debits = rows.filter((t) => t.amount < 0);
  const c = credit.discrepancy;
  const d = debit.discrepancy;
  if (c !== null && d !== null && c !== 0 && d !== 0 && c === -d) {
    const side = c > 0 ? credits : debits;
    for (const t of side) if (Math.abs(t.amount) === Math.abs(c)) candidates.push(candidate(t, `Read as ${c > 0 ? "money in" : "money out"}; if it was really ${c > 0 ? "money out" : "money in"}, both totals would agree.`));
  }
  const explain = (disc: number | null, side: readonly Transaction[], name: string) => {
    if (disc === null || disc === 0) return;
    const size = Math.abs(disc);
    if (disc > 0) {
      for (const t of side) {
        if (Math.abs(t.amount) === size && !candidates.some((x) => x.transactionId === t.id)) {
          candidates.push(candidate(t, `${amountText(size, currency)} more ${name} was read than the statement reports; this row is exactly that amount and may be a repeated or wrongly included line.`));
        }
      }
    }
    for (const t of side) {
      if (decimalSlip(Math.abs(t.amount), size) && !candidates.some((x) => x.transactionId === t.id)) {
        candidates.push(candidate(t, "This row's amount would explain the difference if its decimal point was misread."));
      }
    }
  };
  explain(c, credits, "money in");
  explain(d, debits, "money out");
  if (statement.skippedRowCount > 0 && ((c ?? 0) < 0 || (d ?? 0) < 0)) {
    for (const s of statement.skippedRows.slice(0, 20)) {
      candidates.push({ transactionId: null, row: s.row, page: null, date: null, description: "Row not read", amount: null, reason: `This row couldn't be read (${s.reason}); it may be the missing amount.` });
    }
  }
  if (candidates.length > 0) {
    return { outcome: "possible-cause", reason: "These rows would explain the difference, but without running balances the exact row can't be proven.", candidates };
  }
  if (summary.status === "differs" && credit.status !== "differs" && debit.status !== "differs") {
    return { outcome: "not-identified", reason: "The transactions agree with the printed totals, but the statement's own opening, totals and closing figures don't agree with each other.", candidates: [] };
  }
  return {
    outcome: "not-identified",
    reason: "No row or group of rows explains the difference from the evidence available. A row may be missing from the file, or a figure may be misread.",
    candidates: [],
  };
}

/** True when `amount` misread by a factor of ten would make a difference of `difference`. */
function decimalSlip(amount: number, difference: number): boolean {
  if (amount === 0 || difference === 0) return false;
  return difference === amount * 9 || difference * 10 === amount * 9;
}

/** Reconcile every statement, each against the previous one for the same account. */
export function reconcileStatements(doc: WorkspaceDocument): StatementReconciliation[] {
  const accounts = new Map(doc.accounts.map((a) => [a.id as string, a]));
  const rowsByStatement = new Map<string, Transaction[]>();
  for (const s of doc.statements) rowsByStatement.set(s.id, []);
  for (const t of doc.transactions) if (t.statementId) rowsByStatement.get(t.statementId)?.push(t);

  // Order each account's statements by their end date for the adjacent checks.
  const endKey = (s: Statement) => {
    const rows = rowsByStatement.get(s.id) ?? [];
    return s.reported.periodEnd ?? s.reported.issueDate ?? rows.map((t) => t.date).sort().at(-1) ?? "";
  };
  const previous = new Map<string, Statement | null>();
  const byAccount = new Map<string, Statement[]>();
  for (const s of doc.statements) {
    if (!s.accountId) continue;
    const list = byAccount.get(s.accountId);
    if (list) list.push(s);
    else byAccount.set(s.accountId, [s]);
  }
  for (const list of byAccount.values()) {
    list.sort((a, b) => (endKey(a) < endKey(b) ? -1 : endKey(a) > endKey(b) ? 1 : a.importedAt < b.importedAt ? -1 : 1));
    list.forEach((s, i) => previous.set(s.id, i > 0 ? (list[i - 1] ?? null) : null));
  }

  const results = new Map<string, StatementReconciliation>();
  const order = [...byAccount.values()].flat().concat(doc.statements.filter((s) => !s.accountId));
  for (const statement of order) {
    const prev = previous.get(statement.id) ?? null;
    const prevResult = prev ? (results.get(prev.id) ?? null) : null;
    results.set(statement.id, reconcileOne(doc, statement, accounts, rowsByStatement.get(statement.id) ?? [], prev, prevResult));
  }
  return doc.statements.map((s) => results.get(s.id) as StatementReconciliation);
}

function reconcileOne(
  doc: WorkspaceDocument,
  statement: Statement,
  accounts: ReadonlyMap<string, Account>,
  unsorted: readonly Transaction[],
  prev: Statement | null,
  prevResult: StatementReconciliation | null,
): StatementReconciliation {
  const account = statement.accountId ? (accounts.get(statement.accountId) ?? null) : null;
  const owed = account ? usesAmountOwed(account.type) : statement.pdf?.kind === "card";
  const currency = statement.currency;
  const rows = [...unsorted].sort((a, b) => (a.sourceRow ?? 0) - (b.sourceRow ?? 0));
  const checks = checkStatement(doc, statement, rows);
  const r = statement.reported;

  const credit = direction("credit", owed, r.moneyIn, checks.extractedMoneyIn, currency);
  const debit = direction("debit", owed, r.moneyOut, checks.extractedMoneyOut, currency);

  const formula = owed ? "previous amount owed + debits − credits" : "opening balance + money in − money out";
  let closing: ClosingBalanceCheck;
  if (r.openingBalance === null || r.closingBalance === null) {
    closing = {
      status: "not-available",
      reportedOpening: r.openingBalance,
      reportedClosing: r.closingBalance,
      calculatedClosing: null,
      difference: null,
      formula,
      text: r.closingBalance === null && r.openingBalance === null ? "Not available — no opening or closing balance supplied" : r.closingBalance === null ? "Not available — no closing balance supplied" : "Not available — no opening balance supplied",
    };
  } else {
    const calculated = owed ? r.openingBalance + checks.extractedMoneyOut - checks.extractedMoneyIn : r.openingBalance + checks.extractedMoneyIn - checks.extractedMoneyOut;
    const difference = r.closingBalance - calculated;
    closing = {
      status: difference === 0 ? "matches" : "differs",
      reportedOpening: r.openingBalance,
      reportedClosing: r.closingBalance,
      calculatedClosing: calculated,
      difference,
      formula,
      text: difference === 0 ? "Matches: no difference" : `Reported closing is ${amountText(Math.abs(difference), currency)} ${difference > 0 ? "higher" : "lower"} than calculated`,
    };
  }

  let summary: SummaryEquationCheck;
  if (r.openingBalance === null || r.closingBalance === null || r.moneyIn === null || r.moneyOut === null) {
    summary = { status: "not-available", difference: null, text: "Not available — the statement doesn't print all of opening, totals and closing" };
  } else {
    const printed = owed ? r.openingBalance + r.moneyOut - r.moneyIn : r.openingBalance + r.moneyIn - r.moneyOut;
    const difference = r.closingBalance - printed;
    summary = {
      status: difference === 0 ? "matches" : "differs",
      difference,
      text: difference === 0 ? "The statement's own figures agree" : `The statement's printed figures disagree with each other by ${amountText(Math.abs(difference), currency)}`,
    };
  }

  const period = periodOf(statement, rows, prevResult?.period.to ?? null);
  let adjacent: AdjacentCheck;
  if (!prev || !prevResult) {
    adjacent = { status: "not-available", previousStatementId: null, previousFileName: null, previousClosing: null, difference: null, gapDays: null, text: "No earlier statement for this account" };
  } else {
    const prevEnd = prevResult.period.to;
    const gapDays = prevEnd && period.from ? daysBetween(prevEnd, period.from) - 1 : null;
    const prevClosing = prev.reported.closingBalance;
    if (prevClosing === null || r.openingBalance === null) {
      adjacent = { status: "not-available", previousStatementId: prev.id, previousFileName: prev.fileName, previousClosing: prevClosing, difference: null, gapDays, text: "Not available — one of the two balances isn't supplied" };
    } else {
      const difference = r.openingBalance - prevClosing;
      const continuous = gapDays === null || gapDays <= 0;
      adjacent = {
        status: difference === 0 ? "matches" : "differs",
        previousStatementId: prev.id,
        previousFileName: prev.fileName,
        previousClosing: prevClosing,
        difference,
        gapDays,
        text:
          difference === 0
            ? "Opening balance equals the previous statement's closing balance"
            : `Opening balance differs from the previous statement's closing balance by ${amountText(Math.abs(difference), currency)}${continuous ? "" : " (there is a gap between the statements, so transactions in between may explain it)"}`,
      };
    }
  }

  const localisation = localise(credit, debit, closing, summary, checks.runningBalance, rows, statement, currency);
  const issues: IssueType[] = [];
  if (credit.status === "differs") issues.push("credit");
  if (debit.status === "differs") issues.push("debit");
  if (closing.status === "differs") issues.push("closing");
  if (summary.status === "differs") issues.push("summary");
  if (checks.runningBalance.status === "fail") issues.push("running");
  if (adjacent.status === "differs") issues.push("adjacent");
  if (adjacent.gapDays !== null && adjacent.gapDays > 0) issues.push("gap");
  if (statement.skippedRowCount > 0) issues.push("skipped-rows");

  const amountStatuses = [credit.status, debit.status, closing.status, summary.status, checks.runningBalance.status === "pass" ? "matches" : checks.runningBalance.status === "fail" ? "differs" : "not-available"];
  let status: ReconciliationStatus;
  if (!account) status = "unassigned";
  else if (amountStatuses.includes("differs")) status = "needs-reconciliation";
  else if (amountStatuses.every((x) => x === "not-available")) status = "transactions-only";
  else status = "reconciled";

  const postingDateRows = rows.filter((t) => t.dateBasis === "posting").length;
  const comments = statementComments({ credit, debit, closing, summary, running: checks.runningBalance, adjacent, period, status, statement, currency, postingDateRows, prevEnd: prevResult?.period.to ?? null });

  return {
    statement,
    account,
    currency,
    owed,
    period,
    credit,
    debit,
    closing,
    summary,
    running: checks.runningBalance,
    adjacent,
    localisation,
    status,
    issues,
    comments,
    rows: rows.length,
    hiddenDuplicates: checks.hiddenDuplicates,
    postingDateRows,
  };
}

function statementComments(x: {
  credit: DirectionCheck;
  debit: DirectionCheck;
  closing: ClosingBalanceCheck;
  summary: SummaryEquationCheck;
  running: RunningBalanceCheck;
  adjacent: AdjacentCheck;
  period: StatementPeriod;
  status: ReconciliationStatus;
  statement: Statement;
  currency: CurrencyCode;
  postingDateRows: number;
  prevEnd: LocalDate | null;
}): string[] {
  const out: string[] = [];
  const name = (d: DirectionCheck) => (d.direction === "credit" ? "credits" : "debits");
  if (x.adjacent.gapDays !== null && x.adjacent.gapDays > 0 && x.prevEnd && x.period.from) {
    out.push(`No statement for ${rangeText({ from: addDays(x.prevEnd, 1), to: addDays(x.period.from, -1) })}`);
  }
  if (x.adjacent.gapDays !== null && x.adjacent.gapDays < 0) {
    const days = -x.adjacent.gapDays;
    out.push(`Overlaps the previous statement by ${days} day${days === 1 ? "" : "s"}; rows already recorded aren't counted twice`);
  }
  if (x.status === "unassigned") out.push("Account not chosen yet");
  for (const d of [x.credit, x.debit]) {
    if (d.status === "differs" && d.discrepancy !== null) out.push(`Statement available; extracted ${name(d)} differ by ${amountText(Math.abs(d.discrepancy), x.currency)} (${d.discrepancy < 0 ? "less" : "more"} read than reported)`);
  }
  if (x.closing.status === "differs" && x.closing.difference !== null) out.push(`Closing balance check: reported is ${amountText(Math.abs(x.closing.difference), x.currency)} ${x.closing.difference > 0 ? "higher" : "lower"} than calculated`);
  if (x.summary.status === "differs") out.push(x.summary.text);
  if (x.running.status === "fail") {
    const first = x.running.divergences[0];
    out.push(`${x.running.mismatches} running balance${x.running.mismatches === 1 ? " doesn't" : "s don't"} follow${first ? ` (first at row ${first.row ?? "?"}${first.page ? `, page ${first.page}` : ""})` : ""}`);
  }
  if (x.adjacent.status === "differs") out.push(x.adjacent.text);
  if (x.statement.skippedRowCount > 0) out.push(`${x.statement.skippedRowCount} row${x.statement.skippedRowCount === 1 ? "" : "s"} couldn't be read`);
  if (x.status === "transactions-only") out.push("Transactions read; no opening/closing balance or totals supplied");
  else if (x.closing.status === "not-available" && x.status !== "unassigned") out.push("Transactions read; no opening/closing balance supplied");
  if (x.period.fromSource === "transactions" || x.period.toSource === "transactions") out.push("Dates covered are from the first and last transaction; the statement doesn't print its period");
  else if (x.period.fromSource === "previous-statement") out.push("Start date inferred from the previous statement's end; the statement doesn't print it");
  else if (x.period.toSource === "statement-date") out.push("End of the period taken from the statement date");
  if (x.postingDateRows > 0) out.push(`${x.postingDateRows} row${x.postingDateRows === 1 ? " uses its" : "s use their"} posting date (no transaction date given)`);
  if (x.status === "reconciled" && out.length === 0) out.push("Statement available; all checks agree");
  else if (x.status === "reconciled") out.unshift("Statement available; all available checks agree");
  return out;
}

/** Only the statements needing attention, or all, filtered (§7.2). */
export interface ReconciliationFilter {
  readonly scope: "exceptions" | "all";
  readonly accountId: string | null;
  readonly status: ReconciliationStatus | null;
  readonly issue: IssueType | null;
  readonly currency: CurrencyCode | null;
  readonly from: LocalDate | null;
  readonly to: LocalDate | null;
}

export const DEFAULT_RECONCILIATION_FILTER: ReconciliationFilter = { scope: "exceptions", accountId: null, status: null, issue: null, currency: null, from: null, to: null };

export const needsAttention = (r: StatementReconciliation): boolean => r.status === "needs-reconciliation" || r.status === "unassigned" || r.issues.length > 0;

export function filterReconciliations(list: readonly StatementReconciliation[], f: ReconciliationFilter): StatementReconciliation[] {
  return list.filter((r) => {
    if (f.scope === "exceptions" && !needsAttention(r)) return false;
    if (f.accountId && r.statement.accountId !== f.accountId) return false;
    if (f.status && r.status !== f.status) return false;
    if (f.issue && !r.issues.includes(f.issue)) return false;
    if (f.currency && r.currency !== f.currency) return false;
    if (f.from && r.period.to && r.period.to < f.from) return false;
    if (f.to && r.period.from && r.period.from > f.to) return false;
    return true;
  });
}

export interface ReconciliationCounts {
  /** Distinct statements with at least one failed amount check. One statement with both errors counts once. */
  readonly discrepantStatements: number;
  /** Failed checks by direction and currency, never summed across currencies. */
  readonly byCurrency: readonly { readonly currency: CurrencyCode; readonly creditIssues: number; readonly debitIssues: number; readonly closingIssues: number; readonly runningIssues: number }[];
  readonly reconciled: number;
  readonly transactionsOnly: number;
  readonly unassigned: number;
  readonly total: number;
}

export function reconciliationCounts(list: readonly StatementReconciliation[]): ReconciliationCounts {
  const byCurrency = new Map<CurrencyCode, { creditIssues: number; debitIssues: number; closingIssues: number; runningIssues: number }>();
  for (const r of list) {
    if (r.status !== "needs-reconciliation") continue;
    const entry = byCurrency.get(r.currency) ?? { creditIssues: 0, debitIssues: 0, closingIssues: 0, runningIssues: 0 };
    if (r.issues.includes("credit")) entry.creditIssues += 1;
    if (r.issues.includes("debit")) entry.debitIssues += 1;
    if (r.issues.includes("closing")) entry.closingIssues += 1;
    if (r.issues.includes("running")) entry.runningIssues += 1;
    byCurrency.set(r.currency, entry);
  }
  return {
    discrepantStatements: list.filter((r) => r.status === "needs-reconciliation").length,
    byCurrency: [...byCurrency.entries()].map(([currency, v]) => ({ currency, ...v })).sort((a, b) => (a.currency < b.currency ? -1 : 1)),
    reconciled: list.filter((r) => r.status === "reconciled").length,
    transactionsOnly: list.filter((r) => r.status === "transactions-only").length,
    unassigned: list.filter((r) => r.status === "unassigned").length,
    total: list.length,
  };
}

