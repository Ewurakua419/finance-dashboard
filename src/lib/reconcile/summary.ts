/**
 * Household totals and account cash flow (PRD §5 "Provide both views so the
 * same payment is never counted twice", §4.3, test I-4).
 *
 *  - Household view: only accounts inside the household; spending, refunds,
 *    fees and interest, card cash and income on the actual transaction date.
 *    Movements between household accounts (transfers, card repayments, loan
 *    payments, savings in and out) are shown on their own and never counted
 *    as spending or income. A repayment's card-side credit is not income.
 *    Rows whose treatment is uncertain (one side of a probable transfer or
 *    repayment, other side not imported) are shown separately, as are bank
 *    rows not classified yet. Each currency is totalled on its own.
 *  - Account cash flow: every counted row on each account, money in and out,
 *    including transfers and repayments (the Lloyds £500 still leaves the
 *    Lloyds account), on the transaction date or the posting date.
 */
import type { DateRange, LocalDate } from "../dates";
import type { CurrencyCode } from "../money";
import type { Account, Treatment, WorkspaceDocument } from "../workspace/schema";
import { classifyContext, classify, isInternal } from "./treatment";

export interface InternalTotals {
  readonly transfer: number;
  readonly "card-repayment": number;
  readonly "loan-repayment": number;
  readonly "savings-contribution": number;
  readonly "savings-withdrawal": number;
}

export interface HouseholdTotals {
  readonly currency: CurrencyCode;
  /** Purchases and other spending (positive = money spent). */
  readonly spending: number;
  readonly feesInterest: number;
  readonly cashAdvance: number;
  /** Refunds received (positive = money back). */
  readonly refunds: number;
  /** spending + fees and interest − refunds. Card cash is shown apart (it becomes cash, not consumption). */
  readonly netSpending: number;
  readonly income: number;
  /** Bank money in / out not classified yet (a later phase adds categories). */
  readonly unclassifiedIn: number;
  readonly unclassifiedOut: number;
  /** Money moved between household accounts, by kind (the paying side only, so nothing is counted twice). */
  readonly internal: InternalTotals;
  /** One side of a probable transfer or repayment whose other side isn't imported: not spending, not income. */
  readonly unresolvedIn: number;
  readonly unresolvedOut: number;
  readonly unresolvedCount: number;
  readonly transactions: number;
}

type Mutable<T> = { -readonly [K in keyof T]: T[K] };
type Entry = Mutable<Omit<HouseholdTotals, "internal">> & { internal: Mutable<InternalTotals> };

function blank(currency: CurrencyCode): Entry {
  return {
    currency,
    spending: 0,
    feesInterest: 0,
    cashAdvance: 0,
    refunds: 0,
    netSpending: 0,
    income: 0,
    unclassifiedIn: 0,
    unclassifiedOut: 0,
    internal: { transfer: 0, "card-repayment": 0, "loan-repayment": 0, "savings-contribution": 0, "savings-withdrawal": 0 },
    unresolvedIn: 0,
    unresolvedOut: 0,
    unresolvedCount: 0,
    transactions: 0,
  };
}

const inRange = (date: LocalDate, range: DateRange | null) => !range || (date >= range.from && date <= range.to);

/** Household totals per currency for a period (null = all dates), by actual transaction date. */
export function householdTotals(doc: WorkspaceDocument, range: DateRange | null): HouseholdTotals[] {
  const context = classifyContext(doc);
  const map = new Map<CurrencyCode, Entry>();
  for (const t of doc.transactions) {
    if (t.duplicateOf !== null || t.accountId === null || !inRange(t.date, range)) continue;
    const account = context.accounts.get(t.accountId);
    if (!account?.inHousehold) continue;
    const c = classify(context, t);
    let entry = map.get(t.currency);
    if (!entry) map.set(t.currency, (entry = blank(t.currency)));
    entry.transactions += 1;
    if (c.basis === "unresolved") {
      if (t.amount > 0) entry.unresolvedIn += t.amount;
      else entry.unresolvedOut -= t.amount;
      entry.unresolvedCount += 1;
      continue;
    }
    if (isInternal(c.treatment)) {
      // Count the paying side only. A matched or owner-marked credit is the same money arriving.
      if (t.amount < 0) entry.internal[c.treatment as keyof InternalTotals] -= t.amount;
      continue;
    }
    addTreatment(entry, c.treatment, t.amount);
  }
  return [...map.values()]
    .map((e) => ({ ...e, netSpending: e.spending + e.feesInterest - e.refunds }))
    .sort((a, b) => (a.currency < b.currency ? -1 : 1));
}

function addTreatment(entry: Entry, treatment: Treatment, amount: number): void {
  switch (treatment) {
    case "spending":
      entry.spending -= amount;
      return;
    case "fees-interest":
      entry.feesInterest -= amount;
      return;
    case "cash-advance":
      entry.cashAdvance -= amount;
      return;
    case "refund":
      entry.refunds += amount;
      return;
    case "income":
      entry.income += amount;
      return;
    case "money-in":
    case "money-out":
      if (amount > 0) entry.unclassifiedIn += amount;
      else entry.unclassifiedOut -= amount;
      return;
    default:
      return;
  }
}

export type DateBasisChoice = "transaction" | "posting";

export interface AccountCashFlow {
  readonly account: Account;
  readonly currency: CurrencyCode;
  readonly moneyIn: number;
  readonly moneyOut: number;
  /** Of which moved between household accounts (matched or set by you). */
  readonly internalIn: number;
  readonly internalOut: number;
  readonly count: number;
  /** Rows dated by their transaction date because no posting date was given (posting basis only). */
  readonly postingFallback: number;
}

/** Every account's money in and out for a period, on the chosen date basis (PRD §4.3 "date-basis option for account cash-flow"). */
export function accountCashFlow(doc: WorkspaceDocument, range: DateRange | null, basis: DateBasisChoice = "transaction"): AccountCashFlow[] {
  const context = classifyContext(doc);
  const rows = new Map<string, Mutable<AccountCashFlow>>();
  for (const account of doc.accounts) {
    rows.set(account.id, { account, currency: account.currency, moneyIn: 0, moneyOut: 0, internalIn: 0, internalOut: 0, count: 0, postingFallback: 0 });
  }
  for (const t of doc.transactions) {
    if (t.duplicateOf !== null || t.accountId === null) continue;
    const row = rows.get(t.accountId);
    if (!row) continue;
    const date = basis === "posting" ? (t.postedDate ?? t.date) : t.date;
    if (!inRange(date, range)) continue;
    if (basis === "posting" && t.postedDate === null) row.postingFallback += 1;
    row.count += 1;
    const c = classify(context, t);
    const internal = isInternal(c.treatment) && c.basis !== "unresolved";
    if (t.amount > 0) {
      row.moneyIn += t.amount;
      if (internal) row.internalIn += t.amount;
    } else {
      row.moneyOut -= t.amount;
      if (internal) row.internalOut -= t.amount;
    }
  }
  const used = new Set(doc.transactions.map((t) => t.accountId));
  return [...rows.values()].filter((r) => used.has(r.account.id));
}
