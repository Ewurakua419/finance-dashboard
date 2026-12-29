/**
 * Household spending and use of income (PRD §8.1 view 2, §8.2 core
 * equations), and the bridge to the actual change in bank cash.
 *
 *   Actual net income              genuine external income only
 *   Total spending and required    net spending (giving, interest and fees
 *     debt payments                included once) + required principal +
 *                                  loan/mortgage payments whose split isn't
 *                                  known (a known commitment, never split
 *                                  by the app and never deducted twice)
 *   Cash available to allocate     income − the line above
 *   Cash left after allocations    capacity − saved − invested (incl. cash
 *                                  pension contributions) − additional debt
 *                                  repayments − other allocations
 *   Cash invested as % of income   100 × invested ÷ income, same period and
 *                                  currency; "Not available" when income is
 *                                  zero or statements don't cover the period
 *
 * Every figure is per currency; nothing is added across currencies. When
 * purposes, transfer pairs or statement coverage are missing, the figures
 * are labelled as a recorded subtotal and the missing parts are listed with
 * their amounts. Unknown amounts are never treated as zero or as income.
 */
import type { DateRange } from "../dates";
import { addDays } from "../dates";
import type { CurrencyCode } from "../money";
import { accountFamily } from "../reconcile/evidence";
import { periodCoverage } from "../reconcile/coverage";
import type { StatementReconciliation } from "../reconcile/statements";
import type { Account, WorkspaceDocument } from "../workspace/schema";
import { allocationEffect, inRange, isCashAccount, type FlowPart, type FlowRole } from "./roles";

export interface SpendingBreakdown {
  /** Net of refunds, positive = money spent. */
  readonly net: number;
  readonly living: number;
  readonly giving: number;
  readonly tax: number;
  readonly interestFees: number;
  /** Spending with no category yet (card purchases, fees, refunds the app counted by their account). */
  readonly noCategory: number;
  /** Refunds received (positive), already netted above. */
  readonly refunds: number;
  readonly essential: number;
  readonly flexible: number;
  readonly undecided: number;
}

export interface Share {
  /** e.g. "12.5%", or null when not available. */
  readonly value: string | null;
  readonly reason: string | null;
}

export type GapKind = "coverage" | "unclassified" | "unresolved" | "unsplit";

export interface Gap {
  readonly kind: GapKind;
  readonly text: string;
}

export interface UseOfIncome {
  readonly currency: CurrencyCode;
  readonly range: DateRange;
  readonly income: number;
  readonly spending: SpendingBreakdown;
  readonly requiredPrincipal: number;
  readonly unsplitInstalments: number;
  readonly totalSpendingAndRequired: number;
  readonly capacity: number;
  readonly saved: number;
  /** Cash invested, including cash pension contributions. */
  readonly invested: number;
  /** Of which cash pension contributions. */
  readonly pension: number;
  readonly additionalPrincipal: number;
  readonly otherAllocations: number;
  readonly cashLeft: number;
  readonly investedShare: Share;
  readonly savedAndInvestedShare: Share;
  /** Movements outside the core equations, shown so nothing disappears. */
  readonly receipts: number;
  readonly withdrawals: number;
  readonly cash: number;
  readonly unclassifiedIn: number;
  readonly unclassifiedOut: number;
  readonly unresolvedIn: number;
  readonly unresolvedOut: number;
  readonly counts: Readonly<Record<FlowRole, number>>;
  /** True when coverage is complete and nothing is unclassified, unresolved or unsplit. */
  readonly complete: boolean;
  readonly gaps: readonly Gap[];
}

const ZERO_COUNTS = (): Record<FlowRole, number> => ({
  income: 0,
  spending: 0,
  "required-principal": 0,
  "unsplit-instalment": 0,
  "additional-principal": 0,
  saved: 0,
  invested: 0,
  pension: 0,
  "other-allocation": 0,
  receipt: 0,
  withdrawal: 0,
  cash: 0,
  "own-accounts": 0,
  "card-repayment": 0,
  "unclassified-in": 0,
  "unclassified-out": 0,
  "unresolved-in": 0,
  "unresolved-out": 0,
});

/** 100 × part ÷ whole to one decimal, from totals (never an average of percentages). */
export function share(part: number, whole: number, coverageComplete: boolean): Share {
  if (whole <= 0) return { value: null, reason: "Not available — no income received in this period" };
  if (!coverageComplete) return { value: null, reason: "Not available — statements don't cover the whole period" };
  const tenths = Math.round((part * 1000) / whole);
  return { value: `${(tenths / 10).toFixed(1)}%`, reason: null };
}

/** Coverage gaps for a period, as plain notes (household accounts with statements). */
export function coverageGaps(doc: WorkspaceDocument, range: DateRange, reconciliations?: readonly StatementReconciliation[]): string[] {
  return periodCoverage(doc, range, reconciliations)
    .filter((c) => c.status !== "complete")
    .map((c) => `${c.account.nickname}: ${c.note}`);
}

/** Use of income per currency for a period (transaction dates). */
export function allocationSummary(parts: readonly FlowPart[], range: DateRange, coverage: readonly string[], format: (minor: number, currency: CurrencyCode) => string): UseOfIncome[] {
  const byCurrency = new Map<CurrencyCode, FlowPart[]>();
  for (const p of parts) {
    if (!inRange(p.date, range)) continue;
    const list = byCurrency.get(p.currency) ?? [];
    list.push(p);
    byCurrency.set(p.currency, list);
  }
  return [...byCurrency.entries()]
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([currency, list]) => summarise(currency, range, list, coverage, format));
}

function summarise(currency: CurrencyCode, range: DateRange, list: readonly FlowPart[], coverage: readonly string[], format: (minor: number, currency: CurrencyCode) => string): UseOfIncome {
  const counts = ZERO_COUNTS();
  const sum: Record<FlowRole, number> = ZERO_COUNTS();
  const s = { net: 0, living: 0, giving: 0, tax: 0, interestFees: 0, noCategory: 0, refunds: 0, essential: 0, flexible: 0, undecided: 0 };
  for (const p of list) {
    counts[p.role] += 1;
    sum[p.role] += p.amount;
    if (p.role !== "spending") continue;
    const spent = -p.amount;
    s.net += spent;
    if (p.amount > 0) s.refunds += p.amount;
    if (p.group === null) s.noCategory += spent;
    else if (p.group === "giving") s.giving += spent;
    else if (p.group === "tax") s.tax += spent;
    else if (p.group === "debt-costs") s.interestFees += spent;
    else s.living += spent;
    if (p.essential === "essential") s.essential += spent;
    else if (p.essential === "flexible") s.flexible += spent;
    else s.undecided += spent;
  }
  const income = sum.income;
  const requiredPrincipal = 0 - sum["required-principal"];
  const unsplitInstalments = 0 - sum["unsplit-instalment"];
  const totalSpendingAndRequired = s.net + requiredPrincipal + unsplitInstalments;
  const capacity = income - totalSpendingAndRequired;
  const saved = 0 - sum.saved;
  const pension = 0 - sum.pension;
  const invested = 0 - sum.invested + pension;
  const additionalPrincipal = 0 - sum["additional-principal"];
  const otherAllocations = 0 - sum["other-allocation"];
  const cashLeft = capacity - saved - invested - additionalPrincipal - otherAllocations;
  const check = list.reduce((n, p) => n + allocationEffect(p), 0);
  if (check !== cashLeft) throw new Error("cash left doesn't add up from its parts"); // an internal invariant, never expected

  const gaps: Gap[] = coverage.map((text) => ({ kind: "coverage" as const, text }));
  const unclassifiedIn = sum["unclassified-in"];
  const unclassifiedOut = 0 - sum["unclassified-out"];
  const unresolvedIn = sum["unresolved-in"];
  const unresolvedOut = 0 - sum["unresolved-out"];
  if (unclassifiedIn > 0 || unclassifiedOut > 0) {
    gaps.push({ kind: "unclassified", text: `Purpose not chosen yet: ${format(unclassifiedIn, currency)} in (${counts["unclassified-in"]}) and ${format(unclassifiedOut, currency)} out (${counts["unclassified-out"]}). Some may be income or spending.` });
  }
  if (unresolvedIn > 0 || unresolvedOut > 0) {
    gaps.push({ kind: "unresolved", text: `Transfers whose other side isn't imported: ${format(unresolvedIn, currency)} in and ${format(unresolvedOut, currency)} out.` });
  }
  if (unsplitInstalments > 0) {
    gaps.push({ kind: "unsplit", text: `${format(unsplitInstalments, currency)} of loan or mortgage payments aren't split into interest and principal. They are counted once, as a required payment; interest inside them isn't shown as spending.` });
  }
  const coverageComplete = coverage.length === 0;
  return {
    currency,
    range,
    income,
    spending: s,
    requiredPrincipal,
    unsplitInstalments,
    totalSpendingAndRequired,
    capacity,
    saved,
    invested,
    pension,
    additionalPrincipal,
    otherAllocations,
    cashLeft,
    investedShare: share(invested, income, coverageComplete),
    savedAndInvestedShare: share(saved + invested, income, coverageComplete),
    receipts: sum.receipt,
    withdrawals: sum.withdrawal,
    cash: 0 - sum.cash,
    unclassifiedIn,
    unclassifiedOut,
    unresolvedIn,
    unresolvedOut,
    counts,
    complete: gaps.every((g) => g.kind === "unsplit"),
    gaps,
  };
}

// ── Bridge to the actual change in bank cash (§8.1, §8.2 "Actual bank cash change") ──

export type BridgeKind = "timing" | "cards" | "loans" | "outside-view" | "receipts" | "withdrawals" | "cash" | "unclassified" | "unresolved" | "own-accounts";

export const BRIDGE_LABELS: Record<BridgeKind, string> = {
  timing: "Dated in this period by one date but not the other (transaction date vs posting date)",
  cards: "Credit cards: spending is counted when you buy; cash leaves your accounts when you repay the card",
  loans: "Loan and mortgage accounts (their own rows)",
  "outside-view": "Accounts not in this view (investments, pensions)",
  receipts: "Money received that isn't income (reimbursements, loans, gifts, sales)",
  withdrawals: "Taken out of savings or investments",
  cash: "Cash taken out, not yet allocated to spending",
  unclassified: "Purpose not chosen yet",
  unresolved: "Transfers whose other side isn't imported",
  "own-accounts": "Moved between your accounts, into or out of this view",
};

export interface BridgeLine {
  readonly kind: BridgeKind;
  readonly label: string;
  readonly amount: number;
  readonly count: number;
}

export interface CashBridge {
  readonly currency: CurrencyCode;
  readonly accounts: readonly Account[];
  /** Observed credits less debits on the accounts in view, by posting date. */
  readonly bankChange: number;
  readonly cashLeft: number;
  /** bankChange = cashLeft + Σ lines, exactly. Each line is a sum of real rows; nothing is invented. */
  readonly lines: readonly BridgeLine[];
}

function bridgeKind(p: FlowPart, inView: boolean, datesAgree: boolean): BridgeKind {
  if (inView && !datesAgree) return "timing";
  if (!inView) {
    const family = accountFamily(p.account.type);
    if (family === "card") return "cards";
    if (family === "loan") return "loans";
    return "outside-view";
  }
  switch (p.role) {
    case "receipt":
      return "receipts";
    case "withdrawal":
      return "withdrawals";
    case "cash":
      return "cash";
    case "unclassified-in":
    case "unclassified-out":
      return "unclassified";
    case "unresolved-in":
    case "unresolved-out":
      return "unresolved";
    case "card-repayment":
      return "cards";
    default:
      return "own-accounts";
  }
}

/**
 * Explain the difference between cash left after allocations and the actual
 * change in cash on the chosen accounts (default: every household current,
 * savings and other cash account). Each row's difference between the two
 * measures is put on one labelled line, so the lines add up exactly.
 */
export function cashBridge(parts: readonly FlowPart[], range: DateRange, accountIds: ReadonlySet<string> | null = null): CashBridge[] {
  const inView = (a: Account) => (accountIds ? accountIds.has(a.id) : isCashAccount(a));
  const map = new Map<CurrencyCode, { accounts: Map<string, Account>; bankChange: number; cashLeft: number; lines: Map<BridgeKind, { amount: number; count: number }> }>();
  for (const p of parts) {
    const txnIn = inRange(p.date, range);
    const postIn = inRange(p.postedDate, range);
    const viewed = inView(p.account);
    const left = txnIn ? allocationEffect(p) : 0;
    const bank = viewed && postIn ? p.amount : 0;
    if (!txnIn && !(viewed && postIn)) continue;
    let entry = map.get(p.currency);
    if (!entry) map.set(p.currency, (entry = { accounts: new Map(), bankChange: 0, cashLeft: 0, lines: new Map() }));
    if (viewed) entry.accounts.set(p.account.id, p.account);
    entry.bankChange += bank;
    entry.cashLeft += left;
    const diff = bank - left;
    if (diff === 0) continue;
    const kind = bridgeKind(p, viewed, txnIn === postIn);
    const line = entry.lines.get(kind) ?? { amount: 0, count: 0 };
    line.amount += diff;
    line.count += 1;
    entry.lines.set(kind, line);
  }
  return [...map.entries()]
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([currency, e]) => ({
      currency,
      accounts: [...e.accounts.values()],
      bankChange: e.bankChange,
      cashLeft: e.cashLeft,
      lines: (Object.keys(BRIDGE_LABELS) as BridgeKind[])
        .filter((k) => e.lines.has(k) && (e.lines.get(k) as { amount: number }).amount !== 0)
        .map((k) => ({ kind: k, label: BRIDGE_LABELS[k], ...(e.lines.get(k) as { amount: number; count: number }) })),
    }));
}

/** The day before a date (for "balance at the start of the period"). */
export const dayBefore = (range: DateRange) => addDays(range.from, -1);
