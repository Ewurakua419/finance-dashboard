/**
 * Accounts (PRD §4.1, §4.5, Appendix A "Accounts", A.2 "Account lifecycle").
 *
 * Manual creation is optional: imports can create accounts. Owners are never
 * guessed; an account may have no owner yet. Lifecycle dates are recorded only
 * when the owner enters them; the first or last statement is not taken as the
 * opening or closing date.
 */
import type { LocalDate } from "../dates";
import { newId, type Id } from "../ids";
import { isCurrencyCode, type CurrencyCode } from "../money";
import { appendAudit, cleanNickname, InvalidWorkspaceContentError } from "../workspace";
import {
  ACCOUNT_STATUSES,
  ACCOUNT_TYPES,
  MAX_IDENTITY_ALIASES,
  PROVIDER_MAX_LENGTH,
  type Account,
  type AccountIdentity,
  type AccountOrigin,
  type AccountStatus,
  type AccountType,
  type Statement,
  type WorkspaceDocument,
} from "../workspace/schema";
import { ChangeError } from "./errors";
import { maskedNumber } from "./identity";
import { cleanText } from "./values";
import { refreshMatches } from "../reconcile/match";

export const ACCOUNT_TYPE_LABELS: Record<AccountType, string> = {
  current: "Current account",
  savings: "Savings account",
  "credit-card": "Credit card",
  loan: "Loan",
  mortgage: "Mortgage",
  investment: "Investment account",
  pension: "Pension",
  other: "Other",
  unknown: "Type not set yet",
};

export const ACCOUNT_STATUS_LABELS: Record<AccountStatus, string> = {
  active: "Active",
  dormant: "Dormant (open, not used)",
  closed: "Closed",
  unknown: "Not known",
};

/**
 * Balances for these types are the amount owed (positive = you owe money),
 * the lender's convention (PRD §5). Others are ordinary balances
 * (positive = money in the account, negative = overdrawn).
 */
export function usesAmountOwed(type: AccountType): boolean {
  return type === "credit-card" || type === "loan" || type === "mortgage";
}

export interface AccountInput {
  readonly nickname: string;
  readonly provider: string;
  readonly type: AccountType;
  readonly currency: string;
  readonly ownerIds: readonly Id<"person">[];
  readonly inHousehold: boolean;
  readonly status: AccountStatus;
  readonly openedOn: LocalDate | null;
  readonly closedOn: LocalDate | null;
  /** undefined = keep the current identity; null = remove it. */
  readonly identity?: AccountIdentity | null;
}

function cleanAccountName(raw: string): string {
  try {
    return cleanNickname(raw);
  } catch (error) {
    if (error instanceof InvalidWorkspaceContentError) throw new ChangeError("Enter an account nickname of up to 80 characters.");
    throw error;
  }
}

function cleanProvider(raw: string): string | null {
  const cleaned = cleanText(raw, PROVIDER_MAX_LENGTH + 1);
  if (cleaned.length > PROVIDER_MAX_LENGTH) throw new ChangeError(`Use ${PROVIDER_MAX_LENGTH} characters or fewer for the bank or provider.`);
  return cleaned === "" ? null : cleaned;
}

function checkFields(doc: WorkspaceDocument, input: AccountInput, selfId: Id<"account"> | null) {
  if (!ACCOUNT_TYPES.includes(input.type)) throw new ChangeError("Choose the type of account.");
  if (!ACCOUNT_STATUSES.includes(input.status)) throw new ChangeError("Choose the account's status.");
  if (!isCurrencyCode(input.currency)) throw new ChangeError("Choose the account's currency.");
  const persons = new Set(doc.persons.map((p) => p.id));
  for (const owner of input.ownerIds) {
    if (!persons.has(owner)) throw new ChangeError("One of the chosen owners is no longer in this workspace.");
  }
  if (new Set(input.ownerIds).size !== input.ownerIds.length) throw new ChangeError("An owner is listed twice.");
  if (input.openedOn && input.closedOn && input.closedOn < input.openedOn) {
    throw new ChangeError("The closing date is before the opening date.");
  }
  if (input.closedOn && input.status !== "closed") {
    throw new ChangeError("A closing date is only used for a closed account. Set the status to Closed, or clear the date.");
  }
  if (input.identity) {
    const clash = accountWithFingerprint(doc, input.identity.fingerprint);
    if (clash && clash.account.id !== selfId) throw new ChangeError(`The account "${clash.account.nickname}" already has that account number.`);
  }
}

/**
 * The account that owns a fingerprint, as its own number or as a remembered
 * identity confirmed by the owner (PRD §4.1). Fingerprints are unique across
 * the workspace, so there is at most one.
 */
export function accountWithFingerprint(doc: WorkspaceDocument, fingerprint: string): { account: Account; via: "identity" | "alias" } | null {
  for (const account of doc.accounts) {
    if (account.identity?.fingerprint === fingerprint) return { account, via: "identity" };
    if (account.identityAliases.some((a) => a.fingerprint === fingerprint)) return { account, via: "alias" };
  }
  return null;
}

export function addAccount(
  doc: WorkspaceDocument,
  input: AccountInput,
  now: Date = new Date(),
  origin: AccountOrigin = "manual",
): { doc: WorkspaceDocument; account: Account } {
  checkFields(doc, input, null);
  const account: Account = {
    id: newId("account"),
    nickname: cleanAccountName(input.nickname),
    provider: cleanProvider(input.provider),
    type: input.type,
    currency: input.currency as CurrencyCode,
    ownerIds: [...input.ownerIds],
    inHousehold: input.inHousehold,
    status: input.status,
    openedOn: input.openedOn,
    closedOn: input.closedOn,
    identity: input.identity ?? null,
    identityAliases: [],
    origin,
    createdAt: now.toISOString(),
  };
  const detail = origin === "manual" ? "Account added." : "Account created from an imported statement.";
  return { doc: appendAudit({ ...doc, accounts: [...doc.accounts, account] }, "account.added", detail, now), account };
}

export function updateAccount(doc: WorkspaceDocument, id: Id<"account">, input: AccountInput, now: Date = new Date()): WorkspaceDocument {
  const existing = doc.accounts.find((a) => a.id === id);
  if (!existing) throw new ChangeError("That account is no longer in this workspace.");
  checkFields(doc, input, id);
  if (input.currency !== existing.currency) {
    const used = doc.statements.some((s) => s.accountId === id) || doc.transactions.some((t) => t.accountId === id);
    if (used) {
      throw new ChangeError(
        "The currency can't be changed because this account already has transactions in its currency. Add a separate account for the other currency.",
      );
    }
  }
  let updated: Account = {
    ...existing,
    nickname: cleanAccountName(input.nickname),
    provider: cleanProvider(input.provider),
    type: input.type,
    currency: input.currency as CurrencyCode,
    ownerIds: [...input.ownerIds],
    inHousehold: input.inHousehold,
    status: input.status,
    openedOn: input.openedOn,
    closedOn: input.closedOn,
    identity: input.identity === undefined ? existing.identity : input.identity,
  };
  // A number typed for the account that was already remembered for it stops being a separate alias.
  if (updated.identity) {
    const fingerprint = updated.identity.fingerprint;
    updated = { ...updated, identityAliases: existing.identityAliases.filter((a) => a.fingerprint !== fingerprint) };
  }
  if (JSON.stringify(updated) === JSON.stringify(existing)) return doc;
  const next = appendAudit({ ...doc, accounts: doc.accounts.map((a) => (a.id === id ? updated : a)) }, "account.updated", "Account details changed.", now);
  // The type or household boundary decides which matches can stand (PRD §5).
  return refreshMatches(next, now).doc;
}

export interface AccountRemovalPreview {
  readonly statements: number;
  readonly transactions: number;
  readonly manualTransactions: number;
}

export function previewAccountRemoval(doc: WorkspaceDocument, id: Id<"account">): AccountRemovalPreview {
  const statements = doc.statements.filter((s) => s.accountId === id).length;
  const own = doc.transactions.filter((t) => t.accountId === id);
  return { statements, transactions: own.length, manualTransactions: own.filter((t) => t.origin === "manual").length };
}

/** Removes the account with its statements and transactions (the session keeps an undo copy). */
export function removeAccount(doc: WorkspaceDocument, id: Id<"account">, now: Date = new Date()): WorkspaceDocument {
  if (!doc.accounts.some((a) => a.id === id)) throw new ChangeError("That account is no longer in this workspace.");
  const statementIds = new Set(doc.statements.filter((s) => s.accountId === id).map((s) => s.id));
  const next: WorkspaceDocument = {
    ...doc,
    accounts: doc.accounts.filter((a) => a.id !== id),
    statements: doc.statements.filter((s) => !statementIds.has(s.id)),
    transactions: doc.transactions.filter((t) => t.accountId !== id && (t.statementId === null || !statementIds.has(t.statementId))),
  };
  const preview = previewAccountRemoval(doc, id);
  const removed = appendAudit(
    next,
    "account.removed",
    `Account removed with ${preview.statements} statement(s) and ${preview.transactions} transaction(s).`,
    now,
  );
  return refreshMatches(removed, now).doc;
}

/** "Joint current (Lloyds ••1234)" style label for lists. */
export function accountLabel(account: Account): string {
  const parts = [account.provider, maskedNumber(account.identity)].filter(Boolean);
  return parts.length ? `${account.nickname} (${parts.join(" ")})` : account.nickname;
}

export function ownerLabel(doc: WorkspaceDocument, account: Account): string {
  if (account.ownerIds.length === 0) return "Owner not set yet";
  const names = account.ownerIds.map((id) => doc.persons.find((p) => p.id === id)?.nickname ?? "Unknown person");
  return account.ownerIds.length > 1 ? `Joint: ${names.join(" and ")}` : names[0] ?? "Owner not set yet";
}

/**
 * Remember the identities printed on statements the owner assigned to an account
 * (chosen at import or moved there later)
 * (PRD §4.1 "remember confirmed identity mappings"), so the next statement with
 * the same (often masked) number goes straight to that account. An identity
 * that is another account's own number is never taken over; one remembered
 * for another account moves to this one, because the owner's latest choice wins.
 */
export function rememberIdentities(doc: WorkspaceDocument, accountId: Id<"account">, statements: readonly Pick<Statement, "identity">[]): { doc: WorkspaceDocument; learned: number } {
  let next = doc;
  let learned = 0;
  for (const statement of statements) {
    const identity = statement.identity;
    if (!identity) continue;
    const owner = accountWithFingerprint(next, identity.fingerprint);
    if (owner?.account.id === accountId || owner?.via === "identity") continue;
    const target = next.accounts.find((a) => a.id === accountId);
    if (!target || target.identityAliases.length >= MAX_IDENTITY_ALIASES) continue;
    next = {
      ...next,
      accounts: next.accounts.map((a) => {
        if (a.id === accountId) return { ...a, identityAliases: [...a.identityAliases, identity] };
        if (owner && a.id === owner.account.id) return { ...a, identityAliases: a.identityAliases.filter((x) => x.fingerprint !== identity.fingerprint) };
        return a;
      }),
    };
    learned += 1;
  }
  return { doc: next, learned };
}
