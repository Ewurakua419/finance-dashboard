/**
 * Essential spending cover in months (PRD §8.6, approved improvement F):
 *
 *   currently accessible, uncommitted cash ÷ representative monthly
 *   essential spending and required cash commitments
 *
 * As the owner chose, accessible cash comes from the latest statement
 * balances until holdings (§9) arrive: current and savings accounts in the
 * household, each balance dated, only from a statement whose numbers agree
 * (an unconfirmed balance is listed and left out). Cards, loans, unused
 * credit, investments and pensions are never cash. Accounts the owner marks
 * as not available now, and reserves the owner sets aside, are deducted
 * once. Other currencies are converted only at the owner's own rate.
 *
 * The monthly figure is either the owner's own monthly amount, or from
 * history by the method and months the owner chooses: essential spending
 * (categories marked essential, excluding predictable irregular and
 * exceptional items), plus a monthly allowance for essential predictable
 * irregular bills, plus required debt payments, plus essential regular
 * commitments whose category isn't already marked essential. Nothing is
 * counted twice. When a part is missing the result says "Not available"
 * and why: never infinity, never an invented zero. It is a historical
 * estimate, not a promise; a scenario changes only what it says it changes.
 */
import type { DateRange, LocalDate } from "../dates";
import { earmarksAt } from "../holdings/earmarks";
import type { CurrencyCode } from "../money";
import { convertAtRate, rateFor } from "../reconcile/match";
import type { StatementReconciliation } from "../reconcile/statements";
import type { Account, WorkspaceDocument } from "../workspace/schema";
import { completeMonths, typeSpending, type Method, type WindowMonths } from "./patterns";
import type { SeriesView } from "./recurring";
import type { FlowPart } from "./roles";

export interface CoverAccount {
  readonly account: Account;
  /** In the account's currency; null when no balance is available. */
  readonly balance: number | null;
  readonly asOf: LocalDate | null;
  /** In the reporting currency, when included. */
  readonly converted: number | null;
  readonly included: boolean;
  readonly reason: string | null;
}

export interface CoverDenominator {
  readonly amount: number;
  readonly source: "yours" | "history";
  readonly essentialSpending: number;
  readonly irregularAllowance: number;
  readonly requiredDebt: number;
  readonly commitments: number;
  /** Months used ("YYYY-MM"), for the history source. */
  readonly months: readonly string[];
  readonly categories: readonly string[];
}

export interface Stress {
  readonly incomeDropPercent: number;
  readonly essentialRisePercent: number;
}

export interface StressResult {
  readonly stress: Stress;
  readonly monthlyEssential: number;
  readonly monthlyIncome: number | null;
  /** Months of cover if there were no income at all, at the higher essential amount. */
  readonly monthsWithoutIncome: string | null;
  /** Months until cash runs out with the reduced income, or null when income still covers essentials. */
  readonly monthsWithReducedIncome: string | null;
  readonly text: string;
}

export interface EssentialCover {
  readonly currency: CurrencyCode;
  readonly accounts: readonly CoverAccount[];
  readonly gross: number;
  readonly reserves: number;
  readonly eligible: number;
  /** The oldest balance date used. */
  readonly asOf: LocalDate | null;
  readonly denominator: CoverDenominator | null;
  /** e.g. "4.0", or null when not available. */
  readonly months: string | null;
  readonly reason: string | null;
  readonly stress: StressResult | null;
  readonly notes: readonly string[];
}

export interface CoverOptions {
  readonly reconciliations: readonly StatementReconciliation[];
  readonly method: Method;
  readonly windowMonths: WindowMonths;
  /** The last month of history to use (normally today). */
  readonly asOf: LocalDate;
  readonly stress: Stress | null;
}

const months1dp = (cash: number, monthly: number): string => (Math.round((cash * 10) / monthly) / 10).toFixed(1);

function median(values: readonly number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? (sorted[mid] as number) : Math.round(((sorted[mid - 1] as number) + (sorted[mid] as number)) / 2);
}
const mean = (values: readonly number[]): number => Math.round(values.reduce((a, b) => a + b, 0) / values.length);

function convert(doc: WorkspaceDocument, minor: number, from: CurrencyCode, to: CurrencyCode, date: string): number | null {
  if (from === to) return minor;
  const rate = rateFor(doc, from, to, date);
  if (!rate) return null;
  const magnitude = convertAtRate(Math.abs(minor), from, to, rate);
  return minor < 0 ? -magnitude : magnitude;
}

function latestBalance(account: Account, reconciliations: readonly StatementReconciliation[]): { amount: number; asOf: LocalDate; confirmed: boolean } | null {
  const own = reconciliations
    .filter((r) => r.statement.accountId === account.id && r.period.to && r.statement.reported.closingBalance !== null)
    .sort((a, b) => ((a.period.to as string) < (b.period.to as string) ? 1 : -1));
  const r = own[0];
  if (!r) return null;
  return { amount: r.statement.reported.closingBalance as number, asOf: r.period.to as LocalDate, confirmed: r.status === "reconciled" };
}

export function essentialCover(doc: WorkspaceDocument, parts: readonly FlowPart[], series: readonly SeriesView[], options: CoverOptions): EssentialCover {
  const currency = doc.household.reportingCurrency;
  const excluded = new Set<string>(doc.cashflow.coverExcludedAccountIds);
  const notes: string[] = [];
  const accounts: CoverAccount[] = [];
  for (const account of doc.accounts.filter((a) => a.inHousehold)) {
    const base = { account, balance: null, asOf: null, converted: null };
    if (account.type !== "current" && account.type !== "savings") {
      const why =
        account.type === "credit-card" || account.type === "loan" || account.type === "mortgage"
          ? "Borrowing, not cash"
          : account.type === "investment" || account.type === "pension"
            ? "Not cash you can use now"
            : "Account type not stated: not assumed to be cash";
      accounts.push({ ...base, included: false, reason: why });
      continue;
    }
    if (account.status === "closed") {
      accounts.push({ ...base, included: false, reason: "Closed" });
      continue;
    }
    const latest = latestBalance(account, options.reconciliations);
    if (!latest) {
      accounts.push({ ...base, included: false, reason: "No statement with a closing balance" });
      continue;
    }
    const withBalance = { account, balance: latest.amount, asOf: latest.asOf };
    if (excluded.has(account.id)) {
      accounts.push({ ...withBalance, converted: null, included: false, reason: "You marked it as not available now" });
      continue;
    }
    if (!latest.confirmed) {
      accounts.push({ ...withBalance, converted: null, included: false, reason: "Balance not confirmed: its statement needs reconciliation" });
      continue;
    }
    const converted = convert(doc, latest.amount, account.currency, currency, latest.asOf);
    if (converted === null) {
      accounts.push({ ...withBalance, converted: null, included: false, reason: `No exchange rate from ${account.currency} to ${currency}` });
      continue;
    }
    accounts.push({ ...withBalance, converted, included: true, reason: latest.amount < 0 ? "Overdrawn: reduces the cash available" : null });
  }
  const included = accounts.filter((a) => a.included);
  const gross = included.reduce((n, a) => n + (a.converted ?? 0), 0);
  const asOf = included.reduce<LocalDate | null>((m, a) => (a.asOf && (m === null || a.asOf < m) ? a.asOf : m), null);
  let reserves = 0;
  for (const r of earmarksAt(doc, options.asOf)) {
    if (r.accountId !== null && !included.some((a) => a.account.id === r.accountId)) continue; // that account isn't counted, so neither is money set aside in it
    const v = convert(doc, r.amount, r.currency, currency, asOf ?? options.asOf);
    if (v === null) notes.push(`Money set aside in ${r.currency} isn't deducted: no exchange rate to ${currency}`);
    else reserves += v;
  }
  const eligible = gross - reserves;

  // The monthly denominator.
  let denominator: CoverDenominator | null = null;
  let reason: string | null = null;
  const own = doc.cashflow.essentialMonthly;
  if (own && own.currency === currency) {
    denominator = { amount: own.amount, source: "yours", essentialSpending: own.amount, irregularAllowance: 0, requiredDebt: 0, commitments: 0, months: [], categories: [] };
  } else {
    const essentialNames = [...new Set(parts.filter((p) => p.role === "spending" && p.essential === "essential" && p.topCategory).map((p) => p.topCategory?.name as string))].sort();
    const earliest = parts.reduce<LocalDate | null>((m, p) => (m === null || p.date < m ? p.date : m), null);
    const window = completeMonths(doc, options.asOf, options.windowMonths, options.reconciliations, earliest).reverse();
    const year = completeMonths(doc, options.asOf, 12, options.reconciliations, earliest);
    if (!doc.categories.some((c) => c.essential === "essential")) {
      reason = "Not available — mark which categories are essential (Income & spending → Categories & rules), or enter your own monthly amount";
    } else if (window.length < 3) {
      reason = `Not available — needs at least 3 complete months of statements (${window.length} so far), or your own monthly amount`;
    } else {
      const typed = typeSpending(doc, parts, series, window);
      const inMonth = (date: LocalDate, m: DateRange) => date >= m.from && date <= m.to;
      const pick = options.method === "median" ? median : mean;
      const essentialPer = window.map((m) =>
        typed.filter((x) => x.part.currency === currency && x.part.essential === "essential" && x.type !== "irregular" && x.type !== "exceptional" && inMonth(x.part.date, m)).reduce((n, x) => n - x.part.amount, 0),
      );
      const debtPer = window.map((m) => parts.filter((p) => p.currency === currency && (p.role === "required-principal" || p.role === "unsplit-instalment") && inMonth(p.date, m)).reduce((n, p) => n - p.amount, 0));
      const irregularYear = typed.filter((x) => x.part.currency === currency && x.part.essential === "essential" && x.type === "irregular" && year.some((m) => inMonth(x.part.date, m))).reduce((n, x) => n - x.part.amount, 0);
      const irregularAllowance = year.length >= 12 ? Math.round(irregularYear / 12) : 0;
      if (year.length < 12 && irregularYear !== 0) notes.push("Essential yearly bills aren't spread over the year yet: fewer than 12 complete months of statements");
      const essentialIds = new Set(doc.categories.filter((c) => c.essential === "essential").map((c) => c.id as string));
      const commitments = series
        .filter((s) => s.essential && s.status === "confirmed" && s.currency === currency && s.direction === "out" && s.annualised !== null)
        .filter((s) => !s.occurrences.some((o) => parts.some((p) => p.transaction.id === o.id && p.category && (essentialIds.has(p.category.id) || (p.category.parentId !== null && essentialIds.has(p.category.parentId))))))
        .reduce((n, s) => n + Math.round((s.annualised as number) / 12), 0);
      const essentialSpending = pick(essentialPer);
      const requiredDebt = pick(debtPer);
      denominator = {
        amount: essentialSpending + irregularAllowance + requiredDebt + commitments,
        source: "history",
        essentialSpending,
        irregularAllowance,
        requiredDebt,
        commitments,
        months: window.map((m) => m.from.slice(0, 7)),
        categories: essentialNames,
      };
    }
  }
  if (included.length === 0) reason = "Not available — no current or savings account has a confirmed statement balance";
  else if (denominator && denominator.amount <= 0) reason = "Not available — no essential spending recorded for the months used";
  const months = reason === null && denominator ? months1dp(Math.max(0, eligible), denominator.amount) : null;
  if (eligible < 0) notes.push("Reserves and overdrafts are larger than the cash available");

  let stress: StressResult | null = null;
  if (options.stress && denominator && months !== null) {
    const s = options.stress;
    const monthlyEssential = Math.round((denominator.amount * (100 + s.essentialRisePercent)) / 100);
    const earliest = parts.reduce<LocalDate | null>((m, p) => (m === null || p.date < m ? p.date : m), null);
    const window = completeMonths(doc, options.asOf, options.windowMonths, options.reconciliations, earliest);
    const pick = options.method === "median" ? median : mean;
    const incomePer = window.map((m) => parts.filter((p) => p.currency === currency && p.role === "income" && p.date >= m.from && p.date <= m.to).reduce((n, p) => n + p.amount, 0));
    const monthlyIncome = window.length >= 3 ? Math.round((pick(incomePer) * (100 - s.incomeDropPercent)) / 100) : null;
    const shortfall = monthlyIncome === null ? null : monthlyEssential - monthlyIncome;
    const withoutIncome = months1dp(Math.max(0, eligible), monthlyEssential);
    const withReduced = shortfall !== null && shortfall > 0 ? months1dp(Math.max(0, eligible), shortfall) : null;
    const text =
      monthlyIncome === null
        ? `Scenario: essential spending ${s.essentialRisePercent}% higher. Income isn't used: fewer than 3 complete months.`
        : shortfall !== null && shortfall <= 0
          ? `Scenario: income ${s.incomeDropPercent}% lower and essential spending ${s.essentialRisePercent}% higher. Income would still cover essential spending.`
          : `Scenario: income ${s.incomeDropPercent}% lower and essential spending ${s.essentialRisePercent}% higher. Cash would cover the gap for ${withReduced} months.`;
    stress = { stress: s, monthlyEssential, monthlyIncome, monthsWithoutIncome: withoutIncome, monthsWithReducedIncome: withReduced, text };
  }
  return { currency, accounts, gross, reserves, eligible, asOf, denominator, months, reason, stress, notes };
}
