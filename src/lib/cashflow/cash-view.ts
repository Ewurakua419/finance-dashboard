/**
 * Cash in and cash out (PRD §8.1 view 1): the complete observed movement of
 * each household account, on the posting date, with opening and closing
 * balances from the statements. Every observed credit and debit counts
 * exactly once in its account's gross money in or out, whatever its purpose
 * and whether or not its purpose is known yet. A card is a debt ledger, not a
 * cash account: it is shown on its own, as purchases, fees, cash, refunds,
 * repayments and the change in the amount owed.
 *
 * Balances are "recorded" when a statement prints them for that exact date,
 * "reconstructed" from a statement's opening balance plus its own rows up to
 * the date, or not available. They are never guessed or filled with zero.
 */
import { addDays, type DateRange, type LocalDate } from "../dates";
import type { CurrencyCode } from "../money";
import { accountFamily } from "../reconcile/evidence";
import { periodCoverage } from "../reconcile/coverage";
import type { StatementReconciliation } from "../reconcile/statements";
import type { Account, WorkspaceDocument } from "../workspace/schema";
import { inRange, isCashAccount, ROLE_LABELS, type FlowPart, type FlowRole } from "./roles";

export type BalanceBasis = "recorded" | "reconstructed";

export interface BalanceAt {
  readonly date: LocalDate;
  /** In the account's own convention: money held, or (cards and loans) the amount owed. */
  readonly amount: number;
  readonly basis: BalanceBasis;
  /** "Closing balance printed on the statement for 1–31 March 2026" and similar. */
  readonly source: string;
}

/** Does the account's balance count what is owed (cards, loans, mortgages)? */
export const owesBalance = (a: Account): boolean => accountFamily(a.type) === "card" || accountFamily(a.type) === "loan";

/** The account's balance at the end of `date`, from its statements, or null when no statement supports one. */
export function balanceAt(doc: WorkspaceDocument, reconciliations: readonly StatementReconciliation[], account: Account, date: LocalDate): BalanceAt | null {
  const owed = owesBalance(account);
  const own = reconciliations.filter((r) => r.statement.accountId === account.id);
  for (const r of own) {
    if (r.period.to === date && r.statement.reported.closingBalance !== null) {
      return { date, amount: r.statement.reported.closingBalance, basis: "recorded", source: `Closing balance printed on ${r.statement.fileName}` };
    }
  }
  for (const r of own) {
    if (r.period.from && addDays(r.period.from, -1) === date && r.statement.reported.openingBalance !== null) {
      return { date, amount: r.statement.reported.openingBalance, basis: "recorded", source: `Opening balance printed on ${r.statement.fileName}` };
    }
  }
  // Reconstruct within a statement whose dates include the day, preferring one whose numbers agree.
  const candidates = own
    .filter((r) => r.period.from && r.period.to && r.period.from <= date && date <= r.period.to && r.statement.reported.openingBalance !== null)
    .sort((a, b) => Number(b.status === "reconciled") - Number(a.status === "reconciled"));
  const r = candidates[0];
  if (!r) return null;
  let amount = r.statement.reported.openingBalance as number;
  for (const t of doc.transactions) {
    if (t.statementId !== r.statement.id) continue;
    if ((t.postedDate ?? t.date) > date) continue;
    amount += owed ? -t.amount : t.amount;
  }
  return { date, amount, basis: "reconstructed", source: `Opening balance on ${r.statement.fileName} plus its rows up to this date` };
}

export interface FlowLine {
  readonly role: FlowRole;
  readonly label: string;
  /** Positive. */
  readonly amount: number;
  readonly count: number;
}

export interface AccountMovement {
  readonly account: Account;
  readonly currency: CurrencyCode;
  /** Cash account or debt ledger (cards, loans, mortgages). */
  readonly kind: "cash" | "debt" | "investment";
  readonly opening: BalanceAt | null;
  readonly closing: BalanceAt | null;
  /** Gross observed money in and out (positive), posting date. */
  readonly moneyIn: number;
  readonly moneyOut: number;
  readonly net: number;
  /** closing − (opening ± net) when both balances are available; else null. */
  readonly discrepancy: number | null;
  readonly inLines: readonly FlowLine[];
  readonly outLines: readonly FlowLine[];
  readonly count: number;
  readonly coverage: string | null;
}

export interface ViewTotals {
  readonly currency: CurrencyCode;
  readonly moneyIn: number;
  readonly moneyOut: number;
  /** Of which moved between two accounts that are both in the view (eliminated from the consolidated figures). */
  readonly withinIn: number;
  readonly withinOut: number;
  /** Money in and out of the view as a whole. */
  readonly netOfWithinIn: number;
  readonly netOfWithinOut: number;
  readonly opening: number | null;
  readonly closing: number | null;
  /** Accounts whose opening or closing balance isn't available. */
  readonly balancesMissing: readonly string[];
}

export interface CashInOut {
  readonly range: DateRange;
  readonly accounts: readonly AccountMovement[];
  /** Consolidated view of the cash accounts chosen (cards and loans never added to cash). */
  readonly totals: readonly ViewTotals[];
}

function lines(map: Map<FlowRole, { amount: number; count: number }>): FlowLine[] {
  return [...map.entries()].map(([role, v]) => ({ role, label: ROLE_LABELS[role], ...v })).sort((a, b) => b.amount - a.amount);
}

/**
 * Cash in and out for a period (posting date), per account, and consolidated
 * over the chosen cash accounts (default: all household cash accounts).
 */
export function cashInOut(
  doc: WorkspaceDocument,
  parts: readonly FlowPart[],
  range: DateRange,
  reconciliations: readonly StatementReconciliation[],
  viewIds: ReadonlySet<string> | null = null,
): CashInOut {
  const coverage = new Map(periodCoverage(doc, range, reconciliations).map((c) => [c.account.id as string, c]));
  const inView = (a: Account) => (viewIds ? viewIds.has(a.id) && isCashAccount(a) : isCashAccount(a));
  const byAccount = new Map<string, FlowPart[]>();
  const rowIds = new Map<string, Set<string>>();
  for (const p of parts) {
    if (!inRange(p.postedDate, range)) continue;
    const list = byAccount.get(p.account.id) ?? [];
    list.push(p);
    byAccount.set(p.account.id, list);
  }
  const accounts: AccountMovement[] = [];
  for (const account of doc.accounts.filter((a) => a.inHousehold)) {
    const list = byAccount.get(account.id) ?? [];
    const c = coverage.get(account.id);
    const opening = balanceAt(doc, reconciliations, account, addDays(range.from, -1));
    const closing = balanceAt(doc, reconciliations, account, range.to);
    if (list.length === 0 && !opening && !closing) continue;
    const ins = new Map<FlowRole, { amount: number; count: number }>();
    const outs = new Map<FlowRole, { amount: number; count: number }>();
    let moneyIn = 0;
    let moneyOut = 0;
    const seen = new Set<string>();
    for (const p of list) {
      seen.add(p.transaction.id);
      const target = p.amount > 0 ? ins : outs;
      const line = target.get(p.role) ?? { amount: 0, count: 0 };
      line.amount += Math.abs(p.amount);
      line.count += 1;
      target.set(p.role, line);
      if (p.amount > 0) moneyIn += p.amount;
      else moneyOut -= p.amount;
    }
    rowIds.set(account.id, seen);
    const owed = owesBalance(account);
    const net = moneyIn - moneyOut;
    const discrepancy = opening && closing ? closing.amount - (owed ? opening.amount - net : opening.amount + net) : null;
    accounts.push({
      account,
      currency: account.currency,
      kind: owed ? "debt" : account.type === "investment" || account.type === "pension" ? "investment" : "cash",
      opening,
      closing,
      moneyIn,
      moneyOut,
      net,
      discrepancy,
      inLines: lines(ins),
      outLines: lines(outs),
      count: seen.size,
      coverage: c && c.status !== "complete" ? c.note : null,
    });
  }
  // Consolidated over the view: a matched movement whose two sides are both in the view is shown and eliminated.
  const viewed = accounts.filter((m) => inView(m.account));
  const viewedIds = new Set(viewed.map((m) => m.account.id as string));
  const linkOf = new Map<string, readonly string[]>();
  for (const l of doc.links) for (const id of [...l.outIds, ...l.inIds]) linkOf.set(id, [...l.outIds, ...l.inIds]);
  const accountOf = new Map(doc.transactions.map((t) => [t.id as string, t.accountId]));
  const totals = new Map<CurrencyCode, { moneyIn: number; moneyOut: number; withinIn: number; withinOut: number; opening: number | null; closing: number | null; missing: string[] }>();
  for (const m of viewed) {
    const e = totals.get(m.currency) ?? { moneyIn: 0, moneyOut: 0, withinIn: 0, withinOut: 0, opening: 0, closing: 0, missing: [] };
    e.moneyIn += m.moneyIn;
    e.moneyOut += m.moneyOut;
    if (m.opening && e.opening !== null) e.opening += m.opening.amount;
    else e.opening = null;
    if (m.closing && e.closing !== null) e.closing += m.closing.amount;
    else e.closing = null;
    if (!m.opening || !m.closing) e.missing.push(m.account.nickname);
    for (const p of byAccount.get(m.account.id) ?? []) {
      const legs = linkOf.get(p.transaction.id);
      if (!legs || !legs.every((id) => viewedIds.has(accountOf.get(id) ?? ""))) continue;
      if (p.amount > 0) e.withinIn += p.amount;
      else e.withinOut -= p.amount;
    }
    totals.set(m.currency, e);
  }
  return {
    range,
    accounts: accounts.sort((a, b) => Number(a.kind !== "cash") - Number(b.kind !== "cash") || a.account.nickname.localeCompare(b.account.nickname)),
    totals: [...totals.entries()]
      .sort(([a], [b]) => (a < b ? -1 : 1))
      .map(([currency, e]) => ({
        currency,
        moneyIn: e.moneyIn,
        moneyOut: e.moneyOut,
        withinIn: e.withinIn,
        withinOut: e.withinOut,
        netOfWithinIn: e.moneyIn - e.withinIn,
        netOfWithinOut: e.moneyOut - e.withinOut,
        opening: e.opening,
        closing: e.closing,
        balancesMissing: e.missing,
      })),
  };
}
