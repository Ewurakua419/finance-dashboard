/**
 * Expected card repayments (PRD §5 "Capture the explicit nominated account
 * debit amount and date as an expected card repayment", test I-3).
 *
 * A notice on a card statement ("£X will be collected from your account
 * ending 1234 on 10 February") is a liquidity commitment, not a transaction:
 *  - it is "pending" until settlement evidence exists, and then "paid", or
 *    "paid a different amount" when the payment differs, with the difference;
 *  - the minimum payment is shown beside it but never added to it (no double
 *    counting of minimum and scheduled payments);
 *  - the paying account is used only when the statement identifies it;
 *  - a re-imported statement never repeats it (same file, same statement);
 *    the same notice printed on two statements is counted once;
 *  - after the date passes with no payment found, it says whether the
 *    statements that would show the payment have been imported.
 */
import { addDays, rangeContains, type LocalDate } from "../dates";
import type { Id } from "../ids";
import type { CurrencyCode } from "../money";
import type { Account, ExpectedRepayment, Statement, Transaction, WorkspaceDocument } from "../workspace/schema";
import { accountFamily, hasCardPaymentWordsIn, hasCardWordsOut, REPAYMENT_CARD_DAYS_AFTER, REPAYMENT_DAYS_AFTER, REPAYMENT_DAYS_BEFORE } from "./evidence";
import { reconcileStatements, type StatementReconciliation } from "./statements";
import { amountText, longDate } from "./text";
import { linkIndex } from "./treatment";

export type RepaymentStatus = "paid" | "paid-different" | "pending" | "not-found" | "repeated";

export const REPAYMENT_STATUS_LABELS: Record<RepaymentStatus, string> = {
  paid: "Paid",
  "paid-different": "Paid a different amount",
  pending: "Expected (not paid yet)",
  "not-found": "No payment found",
  repeated: "Same notice as on another statement",
};

export interface RepaymentEvidence {
  readonly transactionId: Id<"transaction">;
  readonly side: "bank" | "card";
  readonly date: LocalDate;
  readonly amount: number;
  readonly description: string;
}

export interface RepaymentView {
  readonly statement: Statement;
  readonly card: Account | null;
  readonly repayment: ExpectedRepayment;
  readonly currency: CurrencyCode;
  /** The household account ending in the printed digits, if the statement names one. */
  readonly payingAccount: Account | null;
  readonly minimumPayment: number | null;
  readonly dueDate: LocalDate | null;
  readonly status: RepaymentStatus;
  /** paid − scheduled, when a different amount was paid. */
  readonly difference: number | null;
  readonly evidence: readonly RepaymentEvidence[];
  /** A later statement for the same card has its own notice, so this one is no longer a commitment. */
  readonly superseded: boolean;
  readonly text: string;
}

function fieldMoney(s: Statement, key: "minimum-payment"): number | null {
  const f = s.fields.find((x) => x.key === key);
  return f?.value.type === "money" ? f.value.minor : null;
}

function fieldDate(s: Statement, key: "payment-due-date"): LocalDate | null {
  const f = s.fields.find((x) => x.key === key);
  return f?.value.type === "date" ? f.value.date : null;
}

function covers(reconciliations: readonly StatementReconciliation[], accountId: string, date: LocalDate): boolean {
  return reconciliations.some((r) => r.statement.accountId === accountId && r.period.from && r.period.to && rangeContains({ from: r.period.from, to: r.period.to }, date));
}

export function repaymentViews(doc: WorkspaceDocument, asOf: LocalDate, reconciliations: readonly StatementReconciliation[] = reconcileStatements(doc)): RepaymentView[] {
  const accounts = new Map(doc.accounts.map((a) => [a.id as string, a]));
  const links = linkIndex(doc);
  const byId = new Map(doc.transactions.map((t) => [t.id as string, t]));
  const withNotice = doc.statements.filter((s) => s.expectedRepayment !== null);
  const anchor = (s: Statement) => s.reported.issueDate ?? s.reported.periodEnd ?? s.importedAt.slice(0, 10);
  const seen = new Set<string>();
  const ordered = [...withNotice].sort((a, b) => (anchor(a) < anchor(b) ? -1 : anchor(a) > anchor(b) ? 1 : a.importedAt < b.importedAt ? -1 : 1));
  return ordered.map((statement) => {
    const repayment = statement.expectedRepayment as ExpectedRepayment;
    const card = statement.accountId ? (accounts.get(statement.accountId) ?? null) : null;
    const currency = statement.currency;
    const minimumPayment = fieldMoney(statement, "minimum-payment");
    const dueDate = fieldDate(statement, "payment-due-date");
    const last4 = repayment.fromAccountLast4;
    const payingAccount = last4
      ? (doc.accounts.find((a) => a.inHousehold && accountFamily(a.type) !== "card" && (a.identity?.last4 === last4 || a.identityAliases.some((x) => x.last4 === last4))) ?? null)
      : null;
    const later = card ? ordered.some((o) => o !== statement && o.accountId === card.id && anchor(o) > anchor(statement)) : false;
    const key = `${statement.accountId ?? statement.id}|${repayment.date ?? ""}|${repayment.amount}`;
    const base = { statement, card, repayment, currency, payingAccount, minimumPayment, dueDate };
    if (seen.has(key)) {
      return { ...base, status: "repeated" as const, difference: null, evidence: [], superseded: true, text: "The same scheduled payment is printed on another statement; it is counted once." };
    }
    seen.add(key);

    const evidence: RepaymentEvidence[] = [];
    if (repayment.date) {
      const from = addDays(repayment.date, -REPAYMENT_DAYS_BEFORE);
      const bankTo = addDays(repayment.date, REPAYMENT_DAYS_AFTER);
      const cardTo = addDays(repayment.date, REPAYMENT_CARD_DAYS_AFTER);
      const inWindow = (t: Transaction, to: LocalDate) => t.duplicateOf === null && t.date >= from && t.date <= to;
      for (const t of doc.transactions) {
        if (card && t.accountId === card.id && t.amount > 0 && inWindow(t, cardTo)) {
          const link = links.get(t.id);
          if (link || hasCardPaymentWordsIn(t.description)) evidence.push({ transactionId: t.id, side: "card", date: t.date, amount: t.amount, description: t.description });
        } else if (payingAccount && t.accountId === payingAccount.id && t.amount < 0 && inWindow(t, bankTo)) {
          const link = links.get(t.id);
          const toCard = link?.inIds.some((id) => byId.get(id)?.accountId === card?.id) ?? false;
          if (-t.amount === repayment.amount || toCard || hasCardWordsOut(t.description)) evidence.push({ transactionId: t.id, side: "bank", date: t.date, amount: -t.amount, description: t.description });
        }
      }
    }
    const exact = evidence.find((e) => e.amount === repayment.amount);
    const cardPayments = evidence.filter((e) => e.side === "card");
    let status: RepaymentStatus;
    let difference: number | null = null;
    let text: string;
    const what = `${amountText(repayment.amount, currency)}${repayment.date ? ` on ${longDate(repayment.date)}` : ""}`;
    if (exact) {
      status = "paid";
      text = `Paid: ${amountText(exact.amount, currency)} on ${longDate(exact.date)} (${exact.side === "card" ? "shown on the card" : "taken from the bank account"}).`;
    } else if (cardPayments.length > 0 || evidence.some((e) => e.side === "bank")) {
      const paid = cardPayments.length > 0 ? cardPayments.reduce((s, e) => s + e.amount, 0) : evidence.filter((e) => e.side === "bank").reduce((s, e) => s + e.amount, 0);
      status = "paid-different";
      difference = paid - repayment.amount;
      text = `${amountText(paid, currency)} was paid instead of the scheduled ${amountText(repayment.amount, currency)} (${amountText(Math.abs(difference), currency)} ${difference < 0 ? "less" : "more"}).`;
    } else if (!repayment.date || asOf <= addDays(repayment.date, REPAYMENT_CARD_DAYS_AFTER)) {
      status = "pending";
      text = repayment.date ? `${what} is expected to be collected${payingAccount ? "" : last4 ? ` from the account ending ${last4} (not one of your accounts here)` : " (the statement doesn't say from which account)"}.` : `${amountText(repayment.amount, currency)} is expected; the statement doesn't give the date.`;
    } else {
      status = "not-found";
      const date = repayment.date;
      const bankCovered = payingAccount ? covers(reconciliations, payingAccount.id, date) : false;
      const cardCovered = card ? covers(reconciliations, card.id, addDays(date, REPAYMENT_CARD_DAYS_AFTER)) || covers(reconciliations, card.id, date) : false;
      const reasons: string[] = [];
      if (payingAccount && !bankCovered) reasons.push(`the statement of the paying account for ${longDate(date)} isn't imported yet`);
      if (!cardCovered) reasons.push("the next card statement isn't imported yet");
      text = reasons.length
        ? `No payment of ${what} found: ${reasons.join(", and ")}.`
        : `No payment of ${what} found in the imported statements that cover that date.`;
    }
    return { ...base, status, difference, evidence, superseded: later && status === "pending", text };
  });
}

export interface Commitment {
  readonly currency: CurrencyCode;
  /** Total of pending scheduled repayments (minimum payments are not added). */
  readonly total: number;
  readonly items: readonly RepaymentView[];
}

/** Upcoming card repayments still expected, per currency (PRD §5 "liquidity commitment, not new consumption"). */
export function upcomingCommitments(views: readonly RepaymentView[]): Commitment[] {
  const map = new Map<CurrencyCode, RepaymentView[]>();
  for (const v of views) {
    if (v.status !== "pending" || v.superseded) continue;
    const list = map.get(v.currency);
    if (list) list.push(v);
    else map.set(v.currency, [v]);
  }
  return [...map.entries()].map(([currency, items]) => ({ currency, items, total: items.reduce((s, v) => s + v.repayment.amount, 0) })).sort((a, b) => (a.currency < b.currency ? -1 : 1));
}
