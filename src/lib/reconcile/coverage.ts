/**
 * Statement coverage per account and period (PRD §4.3, §4.5, §7.1 Comments).
 *
 * Coverage is evidence: the dates the imported statements cover. A gap
 * between statements is "no statement for those dates", never zero
 * activity. A statement covering part of a month is not evidence of the
 * whole month. Dates before the owner's recorded opening date, or after a
 * closing date, are not counted as missing. For an account whose status is
 * dormant or unknown, a long silence after the latest statement is
 * reported, never assumed complete or closed.
 *
 * Comments say whether the statement dates are continuous and which checks
 * need attention; the reconciliation status says whether the numbers agree.
 * The two are never merged into one word like "Partial".
 */
import { addDays, daysBetween, mergeRanges, rangeIntersection, uncoveredRanges, type DateRange, type LocalDate } from "../dates";
import type { Account, WorkspaceDocument } from "../workspace/schema";
import { rangeText, longDate } from "./text";
import { reconcileStatements, type StatementReconciliation } from "./statements";

/** After this many days without a later statement, an open account is reported as "no statement since". */
export const STALE_AFTER_DAYS = 35;

export interface AccountCoverage {
  readonly account: Account;
  readonly statements: number;
  /** Continuous dates with statements, merged. */
  readonly covered: readonly DateRange[];
  /** Missing dates between the first and last statement (and from opening / to closing when recorded). */
  readonly gaps: readonly DateRange[];
  /** Dates after the latest statement up to the as-of date, for an account that may still be in use. */
  readonly since: LocalDate | null;
  readonly needsReconciliation: number;
  readonly transactionsOnly: number;
  readonly comments: readonly string[];
}

function statementRange(r: StatementReconciliation): DateRange | null {
  const { from, to } = r.period;
  if (!from || !to || from > to) return null;
  return { from, to };
}

export function accountCoverage(doc: WorkspaceDocument, asOf: LocalDate, reconciliations: readonly StatementReconciliation[] = reconcileStatements(doc)): AccountCoverage[] {
  return doc.accounts.map((account) => {
    const own = reconciliations.filter((r) => r.statement.accountId === account.id);
    const ranges = own.map(statementRange).filter((x): x is DateRange => x !== null);
    const covered = mergeRanges(ranges);
    const needsReconciliation = own.filter((r) => r.status === "needs-reconciliation").length;
    const transactionsOnly = own.filter((r) => r.status === "transactions-only").length;
    const comments: string[] = [];
    if (own.length === 0) {
      comments.push("No statements uploaded yet");
      return { account, statements: 0, covered, gaps: [], since: null, needsReconciliation, transactionsOnly, comments };
    }
    const first = covered[0];
    const last = covered.at(-1);
    let gaps: DateRange[] = [];
    let since: LocalDate | null = null;
    if (first && last) {
      const start = account.openedOn && account.openedOn < first.from ? account.openedOn : first.from;
      let end = last.to;
      if (account.status === "closed" && account.closedOn && account.closedOn > last.to) end = account.closedOn;
      gaps = uncoveredRanges({ from: start, to: end }, covered);
      if (account.closedOn) gaps = gaps.map((g) => rangeIntersection(g, { from: start, to: account.closedOn as LocalDate })).filter((g): g is DateRange => g !== null);
      const stillOpen = account.status !== "closed";
      if (stillOpen && daysBetween(last.to, asOf) > STALE_AFTER_DAYS) since = addDays(last.to, 1);
      if (gaps.length === 0) comments.push(`All statements available from ${longDate(first.from)} to ${longDate(last.to)}`);
      for (const g of gaps.slice(0, 6)) comments.push(`No statement for ${rangeText(g)}`);
      if (gaps.length > 6) comments.push(`${gaps.length - 6} more gap${gaps.length - 6 === 1 ? "" : "s"} between statements`);
      if (since) comments.push(`No statement since ${longDate(since)}${account.status === "dormant" || account.status === "unknown" ? " (the account may not be in use; that isn't assumed)" : ""}`);
    } else {
      comments.push("The statements don't show which dates they cover");
    }
    const unknownPeriods = own.filter((r) => statementRange(r) === null).length;
    if (unknownPeriods > 0 && first) comments.push(`${unknownPeriods} statement${unknownPeriods === 1 ? " doesn't" : "s don't"} show which dates ${unknownPeriods === 1 ? "it covers" : "they cover"}`);
    if (needsReconciliation > 0) comments.push(`${needsReconciliation} statement${needsReconciliation === 1 ? " needs" : "s need"} reconciliation — View details`);
    if (transactionsOnly === own.length) comments.push("Transactions read; balance not supplied");
    return { account, statements: own.length, covered, gaps, since, needsReconciliation, transactionsOnly, comments };
  });
}

export type PeriodCoverageStatus = "complete" | "partial" | "none";

export interface PeriodCoverage {
  readonly account: Account;
  readonly status: PeriodCoverageStatus;
  readonly missing: readonly DateRange[];
  /** "No statement for 1–14 January 2026" style notes, or "Statements cover the whole period". */
  readonly note: string;
}

/**
 * Coverage of one period for each household account that has any statement
 * (PRD §4.3 "coverage per account, metric and selected period"). Dates
 * outside an account's recorded open/closed interval aren't required.
 */
export function periodCoverage(doc: WorkspaceDocument, range: DateRange, reconciliations: readonly StatementReconciliation[] = reconcileStatements(doc)): PeriodCoverage[] {
  const result: PeriodCoverage[] = [];
  for (const account of doc.accounts.filter((a) => a.inHousehold)) {
    const own = reconciliations.filter((r) => r.statement.accountId === account.id);
    const hasManual = doc.transactions.some((t) => t.accountId === account.id && t.origin === "manual" && t.date >= range.from && t.date <= range.to);
    if (own.length === 0 && !hasManual) continue;
    let wanted: DateRange | null = range;
    if (account.openedOn) wanted = wanted ? rangeIntersection(wanted, { from: account.openedOn, to: "2200-12-31" as LocalDate }) : null;
    if (account.closedOn && wanted) wanted = rangeIntersection(wanted, { from: "1900-01-01" as LocalDate, to: account.closedOn });
    if (!wanted) {
      result.push({ account, status: "complete", missing: [], note: "Not open during this period" });
      continue;
    }
    const covered = own.map(statementRange).filter((x): x is DateRange => x !== null);
    const missing = uncoveredRanges(wanted, covered);
    const status: PeriodCoverageStatus = missing.length === 0 ? "complete" : missing.length === 1 && missing[0]?.from === wanted.from && missing[0]?.to === wanted.to ? "none" : "partial";
    const note =
      status === "complete"
        ? "Statements cover the whole period"
        : status === "none"
          ? `No statement for ${rangeText(wanted)}${hasManual ? " (only transactions added by hand)" : ""}`
          : missing.slice(0, 3).map((m) => `No statement for ${rangeText(m)}`).join("; ") + (missing.length > 3 ? `; and ${missing.length - 3} more gap${missing.length - 3 === 1 ? "" : "s"}` : "");
    result.push({ account, status, missing, note });
  }
  return result;
}
