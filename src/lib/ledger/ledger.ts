/**
 * The transaction ledger (PRD §2.2, §4.3, §4.6): listing and filtering by the
 * actual transaction date, totals that never mix currencies, manual entries,
 * and deletions that keep reconciliation intact.
 *
 * Imported rows are source evidence: they are never edited, and they can be
 * removed only by deleting the whole statement (PRD §4.6 "No arbitrary
 * source-row deletion that silently breaks reconciliation"). Manual entries
 * can be added and deleted individually.
 */
import { compareDates, isLocalDate, monthKey, type LocalDate } from "../dates";
import { newId, type Id } from "../ids";
import { type CurrencyCode } from "../money";
import { appendAudit } from "../workspace";
import { DESCRIPTION_MAX_LENGTH, type Statement, type Transaction, type WorkspaceDocument } from "../workspace/schema";
import { rememberIdentities } from "./accounts";
import { categoriseNew } from "../classify/auto";
import { refreshMatches } from "../reconcile/match";
import { recomputeDuplicates } from "./duplicates";
import { ChangeError } from "./errors";
import { cleanText, readPositiveAmount, ValueError } from "./values";

// ── Queries ─────────────────────────────────────────────────────────────────

export interface LedgerFilter {
  /** An account ID, "unassigned", or null for all. */
  readonly account: Id<"account"> | "unassigned" | null;
  readonly from: LocalDate | null;
  readonly to: LocalDate | null;
  readonly search: string;
  readonly includeHiddenDuplicates: boolean;
}

export const NO_FILTER: LedgerFilter = { account: null, from: null, to: null, search: "", includeHiddenDuplicates: false };

/** Newest first by actual date; rows from the same statement keep their source order. */
export function compareLedger(a: Transaction, b: Transaction): number {
  const byDate = compareDates(b.date, a.date);
  if (byDate !== 0) return byDate;
  if (a.statementId !== null && a.statementId === b.statementId) return (a.sourceRow ?? 0) - (b.sourceRow ?? 0);
  return a.createdAt === b.createdAt ? (a.id < b.id ? -1 : 1) : a.createdAt < b.createdAt ? 1 : -1;
}

export function filterTransactions(doc: WorkspaceDocument, filter: LedgerFilter): Transaction[] {
  const search = filter.search.trim().toLowerCase();
  return doc.transactions
    .filter((t) => {
      if (!filter.includeHiddenDuplicates && t.duplicateOf !== null) return false;
      if (filter.account === "unassigned" ? t.accountId !== null : filter.account !== null && t.accountId !== filter.account) return false;
      if (filter.from && t.date < filter.from) return false;
      if (filter.to && t.date > filter.to) return false;
      if (search && !t.description.toLowerCase().includes(search) && !(t.reference ?? "").toLowerCase().includes(search)) return false;
      return true;
    })
    .sort(compareLedger);
}

export interface CurrencyTotals {
  readonly currency: CurrencyCode;
  readonly moneyIn: number;
  readonly moneyOut: number;
  readonly count: number;
}

/** Totals per currency (amounts in different currencies are never added together). Hidden duplicates are excluded. */
export function totalsByCurrency(transactions: readonly Transaction[]): CurrencyTotals[] {
  const map = new Map<CurrencyCode, { moneyIn: number; moneyOut: number; count: number }>();
  for (const t of transactions) {
    if (t.duplicateOf !== null) continue;
    const entry = map.get(t.currency) ?? { moneyIn: 0, moneyOut: 0, count: 0 };
    if (t.amount > 0) entry.moneyIn += t.amount;
    else entry.moneyOut -= t.amount;
    entry.count += 1;
    map.set(t.currency, entry);
  }
  return [...map.entries()].map(([currency, v]) => ({ currency, ...v })).sort((a, b) => (a.currency < b.currency ? -1 : 1));
}

/** Calendar months ("2025-03") that have at least one counted transaction, newest first. */
export function monthsWithTransactions(doc: WorkspaceDocument): string[] {
  const months = new Set<string>();
  for (const t of doc.transactions) if (t.duplicateOf === null) months.add(monthKey(t.date));
  return [...months].sort().reverse();
}

// ── Manual transactions ─────────────────────────────────────────────────────

export interface ManualTransactionInput {
  readonly accountId: Id<"account"> | null;
  readonly date: string;
  readonly description: string;
  readonly direction: "in" | "out";
  readonly amount: string;
}

interface CheckedManual {
  readonly accountId: Id<"account">;
  readonly date: LocalDate;
  readonly description: string;
  readonly amount: number;
  readonly currency: CurrencyCode;
}

function checkManual(doc: WorkspaceDocument, input: ManualTransactionInput): CheckedManual {
  const account = doc.accounts.find((a) => a.id === input.accountId);
  if (!account) throw new ChangeError("Choose the account this transaction belongs to.");
  if (!isLocalDate(input.date)) throw new ChangeError("Enter the date the transaction happened.");
  const description = cleanText(input.description, DESCRIPTION_MAX_LENGTH);
  if (description === "") throw new ChangeError("Enter a short description, for example who was paid.");
  if (input.direction !== "in" && input.direction !== "out") throw new ChangeError("Choose Money in or Money out.");
  let magnitude: number;
  try {
    magnitude = readPositiveAmount(input.amount, account.currency);
  } catch (error) {
    if (error instanceof ValueError) throw new ChangeError(`Amount: ${error.message}. Enter a positive amount such as 12.50.`);
    throw error;
  }
  if (magnitude === 0) throw new ChangeError("Enter an amount greater than zero.");
  return { accountId: account.id, date: input.date, description, amount: input.direction === "in" ? magnitude : -magnitude, currency: account.currency };
}

/** Existing counted transactions on the same account, date and amount (PRD §4.4 "Manual entries use … duplicate review"). */
export function possibleDuplicates(doc: WorkspaceDocument, input: ManualTransactionInput): Transaction[] {
  let checked: CheckedManual;
  try {
    checked = checkManual(doc, input);
  } catch {
    return [];
  }
  return doc.transactions.filter((t) => t.duplicateOf === null && t.accountId === checked.accountId && t.date === checked.date && t.amount === checked.amount);
}

export function addManualTransaction(
  doc: WorkspaceDocument,
  input: ManualTransactionInput,
  now: Date = new Date(),
): { doc: WorkspaceDocument; transaction: Transaction } {
  const checked = checkManual(doc, input);
  const transaction: Transaction = {
    id: newId("transaction"),
    accountId: checked.accountId,
    statementId: null,
    origin: "manual",
    sourceRow: null,
    sourcePage: null,
    date: checked.date,
    postedDate: null,
    dateBasis: "transaction",
    description: checked.description,
    amount: checked.amount,
    currency: checked.currency,
    balance: null,
    typeCode: null,
    reference: null,
    duplicateOf: null,
    category: null,
    suggestion: null,
    splits: null,
    spendingType: null,
    createdAt: now.toISOString(),
  };
  const added = appendAudit({ ...doc, transactions: [...doc.transactions, transaction] }, "transaction.added", "Manual transaction added.", now);
  const categorised = categoriseNew(added, new Set([transaction.id]), now).doc;
  return { doc: refreshMatches(categorised, now).doc, transaction: categorised.transactions.find((t) => t.id === transaction.id) as Transaction };
}

export function deleteManualTransactions(doc: WorkspaceDocument, ids: readonly Id<"transaction">[], now: Date = new Date()): WorkspaceDocument {
  if (ids.length === 0) throw new ChangeError("Select the transactions to delete.");
  const wanted = new Set<string>(ids);
  const found = doc.transactions.filter((t) => wanted.has(t.id));
  if (found.length !== wanted.size) throw new ChangeError("Some selected transactions are no longer in this workspace.");
  if (found.some((t) => t.origin !== "manual")) {
    throw new ChangeError("Imported transactions can't be deleted one by one, because the statement checks depend on them. Delete the whole statement instead.");
  }
  const deleted = appendAudit(
    { ...doc, transactions: doc.transactions.filter((t) => !wanted.has(t.id)) },
    "transaction.deleted",
    `${found.length} manual transaction(s) deleted.`,
    now,
  );
  return refreshMatches(deleted, now).doc;
}

// ── Statements: delete and reassign ─────────────────────────────────────────

export interface StatementDeletionPreview {
  readonly statements: number;
  readonly transactions: number;
  /** Rows in other statements that will count again because their twin is removed. */
  readonly restoredFromOtherStatements: number;
}

export function previewStatementDeletion(doc: WorkspaceDocument, ids: readonly Id<"statement">[]): StatementDeletionPreview {
  const wanted = new Set<string>(ids);
  const removed = doc.transactions.filter((t) => t.statementId !== null && wanted.has(t.statementId));
  const removedVisible = new Set(removed.filter((t) => t.duplicateOf === null).map((t) => t.id));
  const restored = doc.transactions.filter((t) => t.duplicateOf !== null && removedVisible.has(t.duplicateOf) && !(t.statementId && wanted.has(t.statementId))).length;
  return { statements: doc.statements.filter((s) => wanted.has(s.id)).length, transactions: removed.filter((t) => t.duplicateOf === null).length, restoredFromOtherStatements: restored };
}

export function deleteStatements(doc: WorkspaceDocument, ids: readonly Id<"statement">[], now: Date = new Date()): WorkspaceDocument {
  if (ids.length === 0) throw new ChangeError("Select the statements to delete.");
  const wanted = new Set<string>(ids);
  const targets = doc.statements.filter((s) => wanted.has(s.id));
  if (targets.length !== wanted.size) throw new ChangeError("Some selected statements are no longer in this workspace.");
  const accounts = new Set(targets.map((s) => s.accountId).filter((a): a is Id<"account"> => a !== null));
  const preview = previewStatementDeletion(doc, ids);
  let next: WorkspaceDocument = {
    ...doc,
    statements: doc.statements.filter((s) => !wanted.has(s.id)),
    transactions: doc.transactions.filter((t) => t.statementId === null || !wanted.has(t.statementId)),
  };
  next = recomputeDuplicates(next, accounts);
  next = appendAudit(next, "statement.deleted", `${targets.length} statement(s) deleted with ${preview.transactions} transaction(s).`, now);
  return refreshMatches(next, now).doc;
}

/** Move statements to another account, or back to unassigned (null). */
export function reassignStatements(
  doc: WorkspaceDocument,
  ids: readonly Id<"statement">[],
  accountId: Id<"account"> | null,
  now: Date = new Date(),
): WorkspaceDocument {
  if (ids.length === 0) throw new ChangeError("Select the statements to move.");
  const wanted = new Set<string>(ids);
  const targets = doc.statements.filter((s) => wanted.has(s.id));
  if (targets.length !== wanted.size) throw new ChangeError("Some selected statements are no longer in this workspace.");
  const account = accountId === null ? null : doc.accounts.find((a) => a.id === accountId);
  if (accountId !== null && !account) throw new ChangeError("That account is no longer in this workspace.");
  if (account) {
    const mismatch = targets.find((s) => s.currency !== account.currency);
    if (mismatch) throw new ChangeError(`${mismatch.fileName} is in ${mismatch.currency}, but "${account.nickname}" is a ${account.currency} account.`);
  }
  const changed = targets.filter((s) => s.accountId !== accountId);
  if (changed.length === 0) return doc;
  const affected = new Set<string>(changed.map((s) => s.accountId).filter((a): a is Id<"account"> => a !== null));
  if (accountId) affected.add(accountId);
  const changedIds = new Set<string>(changed.map((s) => s.id));
  let next: WorkspaceDocument = {
    ...doc,
    statements: doc.statements.map((s): Statement => (changedIds.has(s.id) ? { ...s, accountId, accountMatch: accountId === null ? "unassigned" : "chosen" } : s)),
    transactions: doc.transactions.map((t) => (t.statementId !== null && changedIds.has(t.statementId) ? { ...t, accountId, duplicateOf: null } : t)),
  };
  next = recomputeDuplicates(next, affected);
  let learned = 0;
  if (account) {
    const result = rememberIdentities(next, account.id, changed);
    next = result.doc;
    learned = result.learned;
  }
  const where = account ? `"${account.nickname}"` : "unassigned";
  const remembered = learned ? ` ${learned} account number(s) remembered for it.` : "";
  next = appendAudit(next, "statement.reassigned", `${changed.length} statement(s) moved to ${where}.${remembered}`, now);
  return refreshMatches(next, now).doc;
}
