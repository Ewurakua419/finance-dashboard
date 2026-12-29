/**
 * What each counted row (or split part) does to the household's money
 * (PRD §8.1, §8.2). Every figure in the cash-flow views comes from these
 * roles, so the cash in/out view, use of income, the monthly cards, the
 * bridge to bank cash and every export share one classification
 * ("ensure the cash movement, category, giving, account, planning and report
 * views and every export share the same classification and calculations").
 *
 * The role follows the row's treatment (see reconcile/treatment.ts) with
 * three refinements the treatment alone can't give:
 *  - debt principal: required instalment, extra repayment (overpayment), or a
 *    mortgage payment whose interest/principal split isn't known yet (a known
 *    commitment, never split by the app);
 *  - money put aside: savings, investments, pensions (by category or the
 *    account it went to), or other allocations (asset purchases);
 *  - internal movements count on the paying side only; the receiving side
 *    is "between your accounts".
 */
import type { DateRange, LocalDate } from "../dates";
import type { CurrencyCode } from "../money";
import { accountFamily } from "../reconcile/evidence";
import { classify, classifyContext, type ClassifyContext, type TreatmentBasis } from "../reconcile/treatment";
import type { Account, Category, CategoryGroup, EssentialFlag, Transaction, Treatment, WorkspaceDocument } from "../workspace/schema";

export type FlowRole =
  | "income"
  | "spending"
  | "required-principal"
  | "unsplit-instalment"
  | "additional-principal"
  | "saved"
  | "invested"
  | "pension"
  | "other-allocation"
  | "receipt"
  | "withdrawal"
  | "cash"
  | "own-accounts"
  | "card-repayment"
  | "unclassified-in"
  | "unclassified-out"
  | "unresolved-in"
  | "unresolved-out";

/** Roles that enter "cash available to allocate" and "cash left after allocations" (§8.2 core equations). */
export const ALLOCATION_ROLES: ReadonlySet<FlowRole> = new Set<FlowRole>([
  "income",
  "spending",
  "required-principal",
  "unsplit-instalment",
  "additional-principal",
  "saved",
  "invested",
  "pension",
  "other-allocation",
]);

export const ROLE_LABELS: Record<FlowRole, string> = {
  income: "Income",
  spending: "Spending (net of refunds)",
  "required-principal": "Debt repayments — principal",
  "unsplit-instalment": "Loan or mortgage payments, split not known",
  "additional-principal": "Additional debt repayments",
  saved: "Cash saved",
  invested: "Cash invested",
  pension: "Pension contributions from cash",
  "other-allocation": "Other allocations (asset purchases)",
  receipt: "Money received that isn't income",
  withdrawal: "Taken out of savings or investments",
  cash: "Cash taken out",
  "own-accounts": "Between your accounts",
  "card-repayment": "Credit card repayments",
  "unclassified-in": "Money in, purpose not chosen",
  "unclassified-out": "Money out, purpose not chosen",
  "unresolved-in": "Transfer in, other side not found",
  "unresolved-out": "Transfer out, other side not found",
};

export interface FlowPart {
  readonly transaction: Transaction;
  readonly account: Account;
  /** Index of the split part, or null for a whole row. */
  readonly partIndex: number | null;
  readonly amount: number;
  readonly currency: CurrencyCode;
  readonly treatment: Treatment;
  readonly basis: TreatmentBasis;
  readonly role: FlowRole;
  readonly category: Category | null;
  /** The top-level category (the category itself, or its parent). */
  readonly topCategory: Category | null;
  readonly group: CategoryGroup | null;
  /** The owner's essential flag, inherited from the parent when the subcategory is undecided. */
  readonly essential: EssentialFlag;
  /** Date for household figures (actual transaction date). */
  readonly date: LocalDate;
  /** Date for bank cash (posting date, or the transaction date when none was given). */
  readonly postedDate: LocalDate;
}

export const inRange = (date: LocalDate, range: DateRange | null): boolean => !range || (date >= range.from && date <= range.to);

/** The accounts on the other side of a matched row. */
function otherSide(context: ClassifyContext, t: Transaction): Account[] {
  const link = context.links.get(t.id);
  if (!link) return [];
  const ids = link.outIds.includes(t.id) ? link.inIds : link.outIds;
  return ids.map((id) => context.accounts.get(context.byId.get(id)?.accountId ?? "")).filter((a): a is Account => a !== undefined);
}

/** The flow role of one row or part (exported for tests). */
export function roleFor(treatment: Treatment, basis: TreatmentBasis, amount: number, category: Category | null, destinations: readonly Account[]): FlowRole {
  if (basis === "unresolved") return amount > 0 ? "unresolved-in" : "unresolved-out";
  const key = category?.key ?? null;
  switch (treatment) {
    case "income":
      return "income";
    case "spending":
    case "fees-interest":
    case "refund":
      return "spending";
    case "receipt":
      return "receipt";
    case "savings-withdrawal":
    case "investment-withdrawal":
      return amount > 0 ? "withdrawal" : "own-accounts";
    case "cash-withdrawal":
    case "cash-advance":
      return "cash";
    case "money-in":
      return "unclassified-in";
    case "money-out":
      return "unclassified-out";
    case "transfer":
      return "own-accounts";
    case "card-repayment":
      return "card-repayment";
    case "loan-repayment":
      if (amount > 0) return "own-accounts";
      if (key === "debt-overpayment") return "additional-principal";
      if (key === "mortgage-payment") return "unsplit-instalment";
      return "required-principal";
    case "savings-contribution": {
      if (amount > 0) return "own-accounts";
      if (key === "pension-contribution" || destinations.some((a) => a.type === "pension")) return "pension";
      if (key === "asset-purchase") return "other-allocation";
      if (category?.group === "investments" || destinations.some((a) => a.type === "investment")) return "invested";
      return "saved";
    }
    case "investment-contribution":
      if (key === "pension-contribution") return "pension";
      if (key === "asset-purchase") return "other-allocation";
      return "invested";
  }
}

/**
 * Every counted row of a household account, part by part (a split row gives
 * one entry per part). Hidden duplicates, unassigned rows, accounts outside
 * the household and zero amounts are left out.
 */
export function flowParts(doc: WorkspaceDocument, context: ClassifyContext = classifyContext(doc)): FlowPart[] {
  const out: FlowPart[] = [];
  for (const t of doc.transactions) {
    if (t.duplicateOf !== null || t.accountId === null || t.amount === 0) continue;
    const account = context.accounts.get(t.accountId);
    if (!account?.inHousehold) continue;
    const c = classify(context, t);
    const destinations = otherSide(context, t);
    const items = c.parts ? c.parts.map((p, i) => ({ ...p, index: i as number | null })) : [{ amount: t.amount, categoryId: c.categoryId, treatment: c.treatment, index: null }];
    for (const item of items) {
      const category = item.categoryId ? (context.categories.get(item.categoryId) ?? null) : null;
      const top = category?.parentId ? (context.categories.get(category.parentId) ?? category) : category;
      const essential: EssentialFlag = category ? (category.essential !== "undecided" ? category.essential : (top?.essential ?? "undecided")) : "undecided";
      out.push({
        transaction: t,
        account,
        partIndex: item.index,
        amount: item.amount,
        currency: t.currency,
        treatment: item.treatment,
        basis: c.basis,
        role: roleFor(item.treatment, c.basis, item.amount, category, destinations),
        category,
        topCategory: top,
        group: category?.group ?? null,
        essential,
        date: t.date,
        postedDate: t.postedDate ?? t.date,
      });
    }
  }
  return out;
}

/** What a part adds to "cash left after allocations" (0 for anything outside the core equations). */
export const allocationEffect = (p: Pick<FlowPart, "role" | "amount">): number => (ALLOCATION_ROLES.has(p.role) ? p.amount : 0);

/** The dates covered by the household's counted rows, or null with none. */
export function dataRange(parts: readonly FlowPart[]): DateRange | null {
  let from: LocalDate | null = null;
  let to: LocalDate | null = null;
  for (const p of parts) {
    if (from === null || p.date < from) from = p.date;
    if (to === null || p.date > to) to = p.date;
  }
  return from && to ? { from, to } : null;
}

export const isCashAccount = (a: Account): boolean => a.inHousehold && accountFamily(a.type) !== "card" && accountFamily(a.type) !== "loan" && a.type !== "investment" && a.type !== "pension";
