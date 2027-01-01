/**
 * Monthly figures on one consistent basis, and selected-period totals
 * (PRD §8.3, CF-06).
 *
 *  - A month counts towards the monthly averages only when it is a whole
 *    calendar month inside the selected period AND the household's
 *    statements cover all of it. Partial months are shown with their exact
 *    dates and kept out of the averages; months without statements are
 *    "no statement", never zero.
 *  - Every monthly card uses the same denominator: the number of included
 *    months. Ratios (cash invested as a share of income) are the ratio of
 *    the included totals, never an average of monthly percentages.
 *  - Selected-period totals are kept separately and never labelled monthly.
 */
import { formatUkDate, splitIntoMonths, type DateRange } from "../dates";
import type { CurrencyCode } from "../money";
import type { StatementReconciliation } from "../reconcile/statements";
import type { WorkspaceDocument } from "../workspace/schema";
import type { FlowPart } from "./roles";
import { allocationSummary, coverageGaps, share, type Share, type UseOfIncome } from "./use-of-income";

export type MonthStatus = "included" | "partial-month" | "missing-statements" | "no-transactions";

export interface MonthRow {
  readonly key: string;
  readonly label: string;
  readonly range: DateRange;
  readonly status: MonthStatus;
  /** Why the month is left out of the averages, or null when included. */
  readonly reason: string | null;
  readonly figures: readonly UseOfIncome[];
}

export interface MonthlyFigures {
  readonly income: number;
  readonly spending: number;
  readonly requiredDebt: number;
  readonly capacity: number;
  readonly saved: number;
  readonly invested: number;
  readonly additionalPrincipal: number;
  readonly otherAllocations: number;
  readonly cashLeft: number;
}

export interface MonthlyBasis {
  readonly currency: CurrencyCode;
  /** Number of included months (the denominator for every monthly card). */
  readonly months: number;
  /** Per-month averages over the included months (rounded to the minor unit), or null with none. */
  readonly average: MonthlyFigures | null;
  /** Totals of the included months. */
  readonly includedTotals: MonthlyFigures | null;
  readonly investedShare: Share;
  readonly savedAndInvestedShare: Share;
  /** Figures for the whole selected period (every date, including partial months). */
  readonly period: UseOfIncome | null;
  /** True when any included month has purposes, transfers or splits still open. */
  readonly provisional: boolean;
}

export interface MonthlyReport {
  readonly range: DateRange;
  readonly rows: readonly MonthRow[];
  readonly currencies: readonly MonthlyBasis[];
}

function figures(u: UseOfIncome): MonthlyFigures {
  return {
    income: u.income,
    spending: u.spending.net,
    requiredDebt: u.requiredPrincipal + u.unsplitInstalments,
    capacity: u.capacity,
    saved: u.saved,
    invested: u.invested,
    additionalPrincipal: u.additionalPrincipal,
    otherAllocations: u.otherAllocations,
    cashLeft: u.cashLeft,
  };
}

const add = (a: MonthlyFigures, b: MonthlyFigures): MonthlyFigures => ({
  income: a.income + b.income,
  spending: a.spending + b.spending,
  requiredDebt: a.requiredDebt + b.requiredDebt,
  capacity: a.capacity + b.capacity,
  saved: a.saved + b.saved,
  invested: a.invested + b.invested,
  additionalPrincipal: a.additionalPrincipal + b.additionalPrincipal,
  otherAllocations: a.otherAllocations + b.otherAllocations,
  cashLeft: a.cashLeft + b.cashLeft,
});

const divide = (a: MonthlyFigures, n: number): MonthlyFigures => {
  const d = (x: number) => Math.round(x / n);
  return {
    income: d(a.income),
    spending: d(a.spending),
    requiredDebt: d(a.requiredDebt),
    capacity: d(a.capacity),
    saved: d(a.saved),
    invested: d(a.invested),
    additionalPrincipal: d(a.additionalPrincipal),
    otherAllocations: d(a.otherAllocations),
    cashLeft: d(a.cashLeft),
  };
};

export function monthlyReport(
  doc: WorkspaceDocument,
  parts: readonly FlowPart[],
  range: DateRange,
  reconciliations: readonly StatementReconciliation[],
  format: (minor: number, currency: CurrencyCode) => string,
): MonthlyReport {
  const rows: MonthRow[] = splitIntoMonths(range).map((m) => {
    const gaps = coverageGaps(doc, m.range, reconciliations);
    const figs = allocationSummary(parts, m.range, gaps, format);
    let status: MonthStatus = "included";
    let reason: string | null = null;
    if (m.partial) {
      status = "partial-month";
      reason = `Only part of the month is selected (${formatUkDate(m.range.from)} to ${formatUkDate(m.range.to)}); not used for monthly averages`;
    } else if (gaps.length > 0) {
      status = "missing-statements";
      reason = `Statements don't cover the whole month: ${gaps.join("; ")}`;
    } else if (figs.length === 0) {
      status = "no-transactions";
      reason = "No statements or transactions for this month";
    }
    return { key: m.key, label: m.label, range: m.range, status, reason, figures: figs };
  });
  const periodGaps = coverageGaps(doc, range, reconciliations);
  const periodFigures = allocationSummary(parts, range, periodGaps, format);
  const currencies = new Set<CurrencyCode>([...periodFigures.map((u) => u.currency), ...rows.flatMap((r) => r.figures.map((u) => u.currency))]);
  const included = rows.filter((r) => r.status === "included");
  return {
    range,
    rows,
    currencies: [...currencies].sort().map((currency) => {
      let total: MonthlyFigures | null = null;
      let provisional = false;
      for (const r of included) {
        const u = r.figures.find((x) => x.currency === currency);
        const f = u ? figures(u) : ZERO;
        if (u && !u.complete) provisional = true;
        total = total ? add(total, f) : f;
      }
      const n = included.length;
      return {
        currency,
        months: n,
        average: total && n > 0 ? divide(total, n) : null,
        includedTotals: total,
        investedShare: total ? share(total.invested, total.income, true) : { value: null, reason: "Not available — no complete months in this period" },
        savedAndInvestedShare: total ? share(total.saved + total.invested, total.income, true) : { value: null, reason: "Not available — no complete months in this period" },
        period: periodFigures.find((u) => u.currency === currency) ?? null,
        provisional,
      };
    }),
  };
}

/** A complete month with no rows in this currency: genuinely zero, not missing. */
const ZERO: MonthlyFigures = { income: 0, spending: 0, requiredDebt: 0, capacity: 0, saved: 0, invested: 0, additionalPrincipal: 0, otherAllocations: 0, cashLeft: 0 };
