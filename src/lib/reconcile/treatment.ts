/**
 * How each transaction counts in household totals and which category it is
 * in (PRD §5, §5.1, §6, §8). The order of precedence is:
 *  1. the owner's split into parts, each with its own category;
 *  2. a matched link: both sides are internal (transfer, card repayment,
 *     loan payment, savings in or out), never spending or income;
 *  3. the category the owner chose (never replaced automatically);
 *  4. a category one of the owner's rules gave;
 *  5. an "unresolved" internal movement: the row looks like one side of a
 *     card repayment or transfer between household accounts, but its other
 *     side isn't in the imported statements. It is shown separately, never
 *     as spending or income, and never silently as a transfer;
 *  6. a category the built-in classifier was sure of;
 *  7. otherwise no category yet: the row counts by its account type and
 *     words (card debits are purchases, card credits refunds, bank rows money
 *     in / out) and needs its purpose, with any suggestion shown beside it.
 */
import { treatmentFor } from "../categories/taxonomy";
import type { Id } from "../ids";
import {
  INTERNAL_TREATMENTS,
  type Account,
  type Category,
  type Link,
  type Transaction,
  type Treatment,
  type WorkspaceDocument,
} from "../workspace/schema";
import { accountFamily, hasCardPaymentWordsIn, hasCardWordsOut, hasCashWords, hasInterestOrFeeWords, hasTransferWords, namesAccount } from "./evidence";

export const TREATMENT_LABELS: Record<Treatment, string> = {
  spending: "Spending (purchases and payments)",
  "fees-interest": "Fees and interest",
  "cash-advance": "Cash taken on a card",
  refund: "Refund",
  income: "Income",
  "money-in": "Money in, not classified yet",
  "money-out": "Money out, not classified yet",
  transfer: "Transfer between your accounts",
  "card-repayment": "Credit card repayment",
  "loan-repayment": "Loan or mortgage payment",
  "savings-contribution": "Paid into savings or investments",
  "savings-withdrawal": "Taken out of savings or investments",
  "cash-withdrawal": "Cash withdrawn",
  receipt: "Money received that isn't income",
  "investment-contribution": "Paid into investments or pensions",
  "investment-withdrawal": "Taken out of investments or pensions",
};

/** Short labels for tables. */
export const TREATMENT_SHORT: Record<Treatment, string> = {
  spending: "Spending",
  "fees-interest": "Fees and interest",
  "cash-advance": "Card cash",
  refund: "Refund",
  income: "Income",
  "money-in": "Money in (unclassified)",
  "money-out": "Money out (unclassified)",
  transfer: "Transfer",
  "card-repayment": "Card repayment",
  "loan-repayment": "Loan payment",
  "savings-contribution": "Into savings",
  "savings-withdrawal": "Out of savings",
  "cash-withdrawal": "Cash",
  receipt: "Received (not income)",
  "investment-contribution": "Into investments",
  "investment-withdrawal": "Out of investments",
};

export const isInternal = (t: Treatment): boolean => INTERNAL_TREATMENTS.includes(t);

export type TreatmentBasis = "owner" | "rule" | "split" | "matched" | "unresolved" | "automatic";

export const BASIS_LABELS: Record<TreatmentBasis, string> = {
  owner: "set by you",
  rule: "by your rule",
  split: "split by you",
  matched: "matched with the other side",
  unresolved: "other side not found yet",
  automatic: "automatic",
};

/** Where a row stands (PRD §6.4 "visible category status"). */
export type CategoryStatus =
  | "accepted"
  | "rule"
  | "automatic"
  | "suggested"
  | "needs-purpose"
  | "matched"
  | "pending-transfer"
  | "pending-card"
  | "cash"
  | "split";
export const CATEGORY_STATUSES: readonly CategoryStatus[] = ["accepted", "rule", "automatic", "suggested", "needs-purpose", "matched", "pending-transfer", "pending-card", "cash", "split"];

export const STATUS_LABELS: Record<CategoryStatus, string> = {
  accepted: "Chosen by you",
  rule: "By your rule",
  automatic: "Automatic",
  suggested: "Suggestion to check",
  "needs-purpose": "Needs a purpose",
  matched: "Matched transfer",
  "pending-transfer": "Transfer: other side not found",
  "pending-card": "Card repayment: other side not found",
  cash: "Cash: what was it for?",
  split: "Split",
};

export interface ClassifiedPart {
  readonly amount: number;
  readonly categoryId: Id<"category"> | null;
  readonly beneficiaryId: Id<"beneficiary"> | null;
  readonly treatment: Treatment;
}

export interface Classification {
  /** How the row counts. For a split, the treatment of its largest part; totals use `parts`. */
  readonly treatment: Treatment;
  readonly basis: TreatmentBasis;
  readonly status: CategoryStatus;
  readonly linkId: Id<"link"> | null;
  /** The category the row counts in; null when it has none yet (or is split). */
  readonly categoryId: Id<"category"> | null;
  readonly beneficiaryId: Id<"beneficiary"> | null;
  /** The parts of a split row, else null. */
  readonly parts: readonly ClassifiedPart[] | null;
}

/** Which link each transaction is in. */
export type LinkIndex = ReadonlyMap<string, Link>;

export function linkIndex(doc: Pick<WorkspaceDocument, "links">): Map<string, Link> {
  const map = new Map<string, Link>();
  for (const l of doc.links) for (const id of [...l.outIds, ...l.inIds]) map.set(id, l);
  return map;
}

/**
 * The internal treatment a link gives, from the account types on each side:
 * into a card = card repayment; into a loan or mortgage = loan payment; from
 * an everyday account into savings = paid into savings; out of savings into
 * an everyday account = taken out of savings; otherwise a transfer.
 */
export function linkTreatment(accounts: ReadonlyMap<string, Account>, doc: Pick<WorkspaceDocument, "transactions">, link: Link, byId?: ReadonlyMap<string, Transaction>): Treatment {
  const lookup = (id: string) => byId?.get(id) ?? doc.transactions.find((t) => t.id === id);
  const families = (ids: readonly string[]) => new Set(ids.map((id) => accounts.get(lookup(id)?.accountId ?? "")).map((a) => (a ? accountFamily(a.type) : "everyday")));
  const from = families(link.outIds);
  const to = families(link.inIds);
  if (to.has("card")) return "card-repayment";
  if (to.has("loan")) return "loan-repayment";
  if (to.has("saving") && !from.has("saving")) return "savings-contribution";
  if (from.has("saving") && !to.has("saving")) return "savings-withdrawal";
  return "transfer";
}

/** The automatic treatment for a row with no link and no owner choice, from its account type and words. */
export function automaticTreatment(t: Transaction, account: Account | null): Treatment {
  const family = account ? accountFamily(account.type) : "everyday";
  const text = t.description;
  if (family === "card") {
    if (t.amount < 0) {
      if (hasInterestOrFeeWords(text)) return "fees-interest";
      if (hasCashWords(text)) return "cash-advance";
      return "spending";
    }
    return "refund";
  }
  if (family === "loan") {
    if (t.amount < 0) return hasInterestOrFeeWords(text) ? "fees-interest" : "money-out";
    return "money-in";
  }
  if (t.amount > 0) return /\binterest\b/i.test(text) ? "income" : "money-in";
  return hasInterestOrFeeWords(text) && !hasTransferWords(text) ? "fees-interest" : "money-out";
}

/**
 * The internal treatment an unmatched row probably has, if its own evidence
 * says it is one side of a movement between household accounts; else null.
 *  - a card credit described as a payment: the card side of a repayment;
 *  - a bank debit described as a card payment, or naming a household card;
 *  - a bank row that names another household account by its number or
 *    nickname: a transfer (savings contribution / withdrawal by type).
 * A row is never "probably internal" from transfer words alone ("transfer to
 * J Smith" is an ordinary payment until shown otherwise).
 */
export function probableInternal(t: Transaction, account: Account | null, household: readonly Account[]): Treatment | null {
  if (!account) return null;
  const family = accountFamily(account.type);
  const others = household.filter((a) => a.id !== account.id);
  if (family === "card") return t.amount > 0 && hasCardPaymentWordsIn(t.description) ? "card-repayment" : null;
  if (family === "loan") return t.amount > 0 && hasCardPaymentWordsIn(t.description) ? "loan-repayment" : null;
  if (t.amount < 0 && hasCardWordsOut(t.description)) return "card-repayment";
  const named = others.find((a) => namesLast4(t.description, a) || namesNickname(t.description, a));
  if (!named) return null;
  const namedFamily = accountFamily(named.type);
  if (t.amount < 0) {
    if (namedFamily === "card") return "card-repayment";
    if (namedFamily === "loan") return "loan-repayment";
    if (namedFamily === "saving" && family !== "saving") return "savings-contribution";
  } else if (family !== "saving" && namedFamily === "saving") {
    return "savings-withdrawal";
  } else if (family === "saving" && namedFamily !== "saving") {
    return "savings-contribution";
  }
  return "transfer";
}

function namesLast4(description: string, target: Account): boolean {
  return namesAccount(description, { ...target, nickname: "", provider: null }, null);
}

function namesNickname(description: string, target: Account): boolean {
  return namesAccount(description, { ...target, identity: null, identityAliases: [], provider: null }, null);
}

export interface ClassifyContext {
  readonly accounts: ReadonlyMap<string, Account>;
  readonly categories: ReadonlyMap<string, Category>;
  /** Built-in categories by key. */
  readonly keys: ReadonlyMap<string, Category>;
  readonly household: readonly Account[];
  readonly links: LinkIndex;
  readonly byId: ReadonlyMap<string, Transaction>;
  readonly doc: Pick<WorkspaceDocument, "transactions">;
}

export function classifyContext(doc: WorkspaceDocument): ClassifyContext {
  return {
    accounts: new Map(doc.accounts.map((a) => [a.id as string, a])),
    categories: new Map(doc.categories.map((c) => [c.id as string, c])),
    keys: new Map(doc.categories.filter((c) => c.key !== null).map((c) => [c.key as string, c])),
    household: doc.accounts.filter((a) => a.inHousehold),
    links: linkIndex(doc),
    byId: new Map(doc.transactions.map((t) => [t.id as string, t])),
    doc,
  };
}

/** The built-in category that names an internal treatment (for a matched row the owner hasn't categorised). */
const INTERNAL_KEY: Partial<Record<Treatment, string>> = {
  transfer: "internal-transfer",
  "card-repayment": "card-repayment",
  "loan-repayment": "loan-repayment",
  "savings-contribution": "savings",
  "savings-withdrawal": "savings",
};

export function classify(context: ClassifyContext, t: Transaction): Classification {
  const link = context.links.get(t.id) ?? null;
  const account = t.accountId ? (context.accounts.get(t.accountId) ?? null) : null;
  const isCard = account?.type === "credit-card";
  const base = { linkId: link?.id ?? null, beneficiaryId: null, parts: null };
  if (t.splits !== null) {
    const parts: ClassifiedPart[] = t.splits.map((p) => {
      const c = p.categoryId ? context.categories.get(p.categoryId) : undefined;
      return { amount: p.amount, categoryId: c?.id ?? null, beneficiaryId: p.beneficiaryId, treatment: c ? treatmentFor(c.group, c.key, p.amount, isCard) : p.amount > 0 ? "money-in" : "money-out" };
    });
    const largest = parts.reduce((a, b) => (Math.abs(b.amount) > Math.abs(a.amount) ? b : a));
    return { ...base, treatment: largest.treatment, basis: "split", status: "split", categoryId: null, parts };
  }
  if (link) {
    const treatment = linkTreatment(context.accounts, context.doc, link, context.byId);
    const own = t.category && t.category.source !== "automatic" ? context.categories.get(t.category.categoryId) : undefined;
    const categoryId = own?.id ?? context.keys.get(INTERNAL_KEY[treatment] ?? "internal-transfer")?.id ?? null;
    return { ...base, treatment, basis: "matched", status: "matched", categoryId, beneficiaryId: own ? (t.category?.beneficiaryId ?? null) : null };
  }
  const assigned = t.category ? context.categories.get(t.category.categoryId) : undefined;
  if (t.category && assigned && t.category.source !== "automatic") {
    const treatment = treatmentFor(assigned.group, assigned.key, t.amount, isCard);
    const owner = t.category.source === "owner";
    const status: CategoryStatus = assigned.group === "unclassified" ? "needs-purpose" : !owner && assigned.group === "cash" ? "cash" : owner ? "accepted" : "rule";
    return { ...base, treatment, basis: owner ? "owner" : "rule", status, categoryId: assigned.id, beneficiaryId: t.category.beneficiaryId };
  }
  const probable = account?.inHousehold ? probableInternal(t, account, context.household) : null;
  if (probable) {
    return { ...base, treatment: probable, basis: "unresolved", status: probable === "card-repayment" ? "pending-card" : "pending-transfer", categoryId: null };
  }
  if (t.category && assigned) {
    const treatment = treatmentFor(assigned.group, assigned.key, t.amount, isCard);
    const status: CategoryStatus = assigned.group === "cash" ? "cash" : assigned.group === "unclassified" ? "needs-purpose" : "automatic";
    return { ...base, treatment, basis: "automatic", status, categoryId: assigned.id, beneficiaryId: t.category.beneficiaryId };
  }
  const treatment = automaticTreatment(t, account);
  const status: CategoryStatus = treatment === "cash-advance" ? "cash" : t.suggestion ? "suggested" : "needs-purpose";
  return { ...base, treatment, basis: "automatic", status, categoryId: null };
}

/** Classification of every transaction, by ID. */
export function classifyAll(doc: WorkspaceDocument): Map<string, Classification> {
  const context = classifyContext(doc);
  return new Map(doc.transactions.map((t) => [t.id as string, classify(context, t)]));
}
