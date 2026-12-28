/**
 * The built-in category list (PRD §6.1, §6.4 "one canonical, comprehensive
 * category taxonomy and consistent groups, names, ordering"). Every built-in
 * category has a stable key that the classifier and rules refer to, so the
 * owner can rename or hide it without breaking anything. The owner can add
 * their own categories inside any group.
 *
 * A category's GROUP decides how a row in it counts (spending, income,
 * savings, between your accounts…); see `treatmentFor`. Names are only labels.
 */
import { newId } from "../ids";
import type { Category, CategoryGroup, Treatment, WorkspaceDocument } from "../workspace/schema";

export interface BuiltInCategory {
  readonly key: string;
  readonly name: string;
  readonly group: CategoryGroup;
  readonly parent: string | null;
}

const c = (key: string, name: string, group: CategoryGroup, parent: string | null = null): BuiltInCategory => ({ key, name, group, parent });

export const BUILT_IN_CATEGORIES: readonly BuiltInCategory[] = [
  // Income: genuine external income (§8.2).
  c("salary", "Salary and wages", "income"),
  c("self-employment", "Self-employment income", "income"),
  c("benefits", "Benefits and allowances", "income"),
  c("pension-income", "Pension income", "income"),
  c("interest-dividends", "Interest and dividends", "income"),
  c("rental-income", "Rental income", "income"),
  c("other-income", "Other income", "income"),
  // Money received that isn't income (§8.1).
  c("reimbursement", "Reimbursements", "receipts"),
  c("loan-received", "Loans received", "receipts"),
  c("asset-sale", "Sale of assets", "receipts"),
  c("gift-received", "Gifts and support received", "receipts"),
  c("cash-deposit", "Cash paid in", "receipts"),
  c("other-receipt", "Other money received (not income)", "receipts"),
  c("refund", "Refunds", "refunds"),
  // Living costs.
  c("housing", "Housing", "living"),
  c("rent", "Rent", "living", "housing"),
  c("council-tax", "Council tax", "living", "housing"),
  c("home-maintenance", "Home repairs and maintenance", "living", "housing"),
  c("bills", "Household bills", "living"),
  c("energy", "Energy (gas and electricity)", "living", "bills"),
  c("water", "Water", "living", "bills"),
  c("telecoms", "Phone, mobile and broadband", "living", "bills"),
  c("tv-licence", "TV licence", "living", "bills"),
  c("tv-streaming", "TV and streaming", "living", "bills"),
  c("groceries", "Groceries", "living"),
  c("eating-out", "Eating out and takeaways", "living"),
  c("transport", "Transport", "living"),
  c("public-transport", "Public transport", "living", "transport"),
  c("fuel", "Fuel", "living", "transport"),
  c("car-costs", "Car costs (tax, servicing, parking)", "living", "transport"),
  c("taxis", "Taxis", "living", "transport"),
  c("health", "Health", "living"),
  c("insurance", "Insurance and protection", "living"),
  c("childcare", "Childcare", "living"),
  c("education", "Education", "living"),
  c("shopping", "Shopping and leisure", "living"),
  c("clothing", "Clothing", "living", "shopping"),
  c("home-goods", "Home and garden", "living", "shopping"),
  c("electronics", "Electronics", "living", "shopping"),
  c("leisure", "Leisure and hobbies", "living", "shopping"),
  c("subscriptions", "Subscriptions and memberships", "living", "shopping"),
  c("personal-care", "Personal care", "living", "shopping"),
  c("travel", "Travel and holidays", "living"),
  c("general-spending", "Spending — purpose not given", "living"),
  // Giving and support (§6.7): spending, counted once, also reported apart.
  c("giving-charity", "Charity", "giving"),
  c("giving-church", "Church and faith giving", "giving"),
  c("gifts", "Gifts", "giving"),
  c("family-support", "Family support", "giving"),
  c("family-support-uk", "Family support — UK", "giving", "family-support"),
  c("family-support-ghana", "Family support — Ghana", "giving", "family-support"),
  c("family-support-other", "Family support — other countries", "giving", "family-support"),
  c("other-support", "Other support", "giving"),
  // Tax actually paid.
  c("income-tax", "Income tax and HMRC", "tax"),
  c("other-tax", "Other taxes", "tax"),
  // Debt.
  c("interest-charges", "Interest and charges", "debt-costs"),
  c("mortgage-interest", "Mortgage interest", "debt-costs"),
  c("mortgage-payment", "Mortgage payment (not split)", "debt-principal"),
  c("mortgage-principal", "Mortgage principal", "debt-principal"),
  c("loan-repayment", "Loan repayments (principal)", "debt-principal"),
  c("bnpl", "Buy now, pay later repayments", "debt-principal"),
  c("debt-overpayment", "Extra debt repayments (overpayments)", "debt-principal"),
  // Savings and investments (§8.2).
  c("savings", "Savings and reserves", "savings"),
  c("investment-contribution", "Investments (ISA, shares, funds)", "investments"),
  c("pension-contribution", "Pension contributions", "investments"),
  c("asset-purchase", "Asset purchases", "investments"),
  // Cash, kept unallocated until the owner says what it was for (§6.1).
  c("cash-withdrawal", "Cash withdrawals", "cash"),
  // Between your own accounts (§5.1 CF-04).
  c("internal-transfer", "Transfer between your accounts", "internal"),
  c("card-repayment", "Credit card repayment", "internal"),
  c("unclassified", "Unclassified", "unclassified"),
];

export type BuiltInKey = (typeof BUILT_IN_CATEGORIES)[number]["key"];

export const GROUP_LABELS: Record<CategoryGroup, string> = {
  income: "Income",
  receipts: "Money received (not income)",
  refunds: "Refunds",
  living: "Living costs",
  giving: "Giving and support",
  tax: "Tax",
  "debt-costs": "Interest and charges",
  "debt-principal": "Debt repayments",
  savings: "Savings",
  investments: "Investments and pensions",
  cash: "Cash",
  internal: "Between your accounts",
  unclassified: "Unclassified",
};

/** Which directions a group can be used for. A credit in a spending category is a refund against it (§6.4). */
export const GROUP_DIRECTIONS: Record<CategoryGroup, { readonly in: boolean; readonly out: boolean }> = {
  income: { in: true, out: false },
  receipts: { in: true, out: false },
  refunds: { in: true, out: false },
  living: { in: true, out: true },
  giving: { in: true, out: true },
  tax: { in: true, out: true },
  "debt-costs": { in: true, out: true },
  "debt-principal": { in: false, out: true },
  savings: { in: true, out: true },
  investments: { in: true, out: true },
  cash: { in: false, out: true },
  internal: { in: true, out: true },
  unclassified: { in: true, out: true },
};

/** Why a category can't be used for a row going that way (§6.4 "explain restrictions"), or null. */
export function directionProblem(group: CategoryGroup, amount: number): string | null {
  const ok = amount > 0 ? GROUP_DIRECTIONS[group].in : GROUP_DIRECTIONS[group].out;
  if (ok) return null;
  if (amount > 0) {
    if (group === "debt-principal") return "Debt repayments are money going out. Money borrowed is under Money received: Loans received.";
    return "Cash withdrawals are money going out. Cash paid in is under Money received: Cash paid in.";
  }
  if (group === "refunds") return "Refunds are money coming back. To record spending, choose a spending category.";
  return `${GROUP_LABELS[group]} categories are for money coming in.`;
}

/**
 * How a row in a category counts (PRD §8.1): the group and direction decide.
 * A credit in a spending, giving, tax or charges category is a refund against
 * it, so net spending per category stays right.
 */
export function treatmentFor(group: CategoryGroup, key: string | null, amount: number, isCard: boolean): Treatment {
  const into = amount > 0;
  switch (group) {
    case "income":
      return "income";
    case "receipts":
      return "receipt";
    case "refunds":
      return "refund";
    case "living":
    case "giving":
    case "tax":
      return into ? "refund" : "spending";
    case "debt-costs":
      return into ? "refund" : "fees-interest";
    case "debt-principal":
      return "loan-repayment";
    case "savings":
      return into ? "savings-withdrawal" : "savings-contribution";
    case "investments":
      return into ? "investment-withdrawal" : "investment-contribution";
    case "cash":
      return isCard ? "cash-advance" : "cash-withdrawal";
    case "internal":
      return key === "card-repayment" ? "card-repayment" : "transfer";
    case "unclassified":
      return into ? "money-in" : "money-out";
  }
}

/**
 * Groups a row can be in and still be one side of a match between household
 * accounts: paying into savings, investments or a loan you hold, or a plain
 * transfer. Choosing any other group says the row is not a transfer.
 */
export const LINKABLE_GROUPS: ReadonlySet<CategoryGroup> = new Set<CategoryGroup>(["internal", "savings", "investments", "debt-principal"]);

/** Groups that are spending for "Spending by category" and monthly amounts. */
export const SPENDING_GROUPS: ReadonlySet<CategoryGroup> = new Set<CategoryGroup>(["living", "giving", "tax", "debt-costs"]);

/** The built-in categories as records, for a new workspace or the v4 → v5 upgrade. */
export function builtInCategories(createdAt: string): Category[] {
  const ids = new Map<string, Category["id"]>(BUILT_IN_CATEGORIES.map((b) => [b.key, newId("category")]));
  return BUILT_IN_CATEGORIES.map((b) => ({
    id: ids.get(b.key) as Category["id"],
    key: b.key,
    name: b.name,
    group: b.group,
    parentId: b.parent ? (ids.get(b.parent) ?? null) : null,
    essential: "undecided",
    hidden: false,
    createdAt: createdAt as Category["createdAt"],
  }));
}

/** The category with a built-in key (it always exists: built-ins can be hidden, never removed). */
export function categoryByKey(doc: Pick<WorkspaceDocument, "categories">, key: string): Category {
  const found = doc.categories.find((x) => x.key === key);
  if (!found) throw new Error(`built-in category "${key}" is missing`);
  return found;
}
