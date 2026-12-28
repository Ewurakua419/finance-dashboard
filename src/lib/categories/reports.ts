/**
 * What the categories show (PRD §6.4, §6.7, §8.1, test I-4A):
 *
 *  - Spending by category: purchases, fees and interest, and refunds against
 *    them, by category and subcategory, per currency, on the actual
 *    transaction date. Only accounts inside the household; transfers between
 *    them never appear; a split row counts part by part.
 *  - Giving and support: the giving categories by category, by person or
 *    organisation and by month, with the share of income; plus outgoing rows
 *    with no purpose yet that MIGHT be giving (sent through a money-transfer
 *    service, or suggested as giving) so nothing is silently missed or
 *    silently counted.
 *  - Needs attention: every row that needs the owner, under exactly one
 *    reason, with the money in and out involved.
 *  - Monthly amounts: the owner's own figure beside what was actually spent,
 *    in neutral words ("£12.00 more than your monthly amount").
 */
import { classifyRow } from "../classify/classifier";
import type { DateRange, LocalDate } from "../dates";
import { endOfMonth, parseIsoDate } from "../dates";
import type { Id } from "../ids";
import { formatMoney, money, type CurrencyCode } from "../money";
import { accountFamily } from "../reconcile/evidence";
import { classify, classifyContext, type Classification, type ClassifyContext } from "../reconcile/treatment";
import { householdTotals } from "../reconcile/summary";
import { CATEGORY_GROUPS, type Category, type CategoryGroup, type Transaction, type Treatment, type WorkspaceDocument } from "../workspace/schema";
import { SPENDING_GROUPS } from "./taxonomy";

interface Item {
  readonly t: Transaction;
  readonly c: Classification;
  readonly amount: number;
  readonly treatment: Treatment;
  readonly categoryId: Id<"category"> | null;
  readonly beneficiaryId: Id<"beneficiary"> | null;
}

const inRange = (date: LocalDate, range: DateRange | null) => !range || (date >= range.from && date <= range.to);

/** Every counted row (or split part) on household accounts in the period. */
function items(doc: WorkspaceDocument, range: DateRange | null, context: ClassifyContext = classifyContext(doc)): Item[] {
  const out: Item[] = [];
  for (const t of doc.transactions) {
    if (t.duplicateOf !== null || t.accountId === null || !inRange(t.date, range)) continue;
    if (!context.accounts.get(t.accountId)?.inHousehold) continue;
    const c = classify(context, t);
    if (c.parts) for (const p of c.parts) out.push({ t, c, amount: p.amount, treatment: p.treatment, categoryId: p.categoryId, beneficiaryId: p.beneficiaryId });
    else out.push({ t, c, amount: t.amount, treatment: c.treatment, categoryId: c.categoryId, beneficiaryId: c.beneficiaryId });
  }
  return out;
}

const SPENDING_TREATMENTS: ReadonlySet<Treatment> = new Set<Treatment>(["spending", "fees-interest", "refund"]);

export interface CategoryLine {
  /** null = spending with no category yet. */
  readonly categoryId: Id<"category"> | null;
  readonly name: string;
  readonly group: CategoryGroup | null;
  /** 0 for a top-level category, 1 for a subcategory (its figures are inside its parent's). */
  readonly depth: 0 | 1;
  /** Money out (positive). */
  readonly spent: number;
  /** Money back against it (positive). */
  readonly refunded: number;
  /** spent − refunded. */
  readonly net: number;
  readonly count: number;
}

export interface CategoryBreakdown {
  readonly currency: CurrencyCode;
  /** Top-level lines in group order, each followed by its subcategories. Parents include their subcategories. */
  readonly lines: readonly CategoryLine[];
  readonly spent: number;
  readonly refunded: number;
  readonly net: number;
}

export const NO_CATEGORY_NAME = "Not categorised yet";

function breakdown(doc: WorkspaceDocument, list: readonly Item[], keep: (group: CategoryGroup | null) => boolean): CategoryBreakdown[] {
  const categories = new Map(doc.categories.map((c) => [c.id as string, c]));
  type Acc = { spent: number; refunded: number; count: number };
  const byCurrency = new Map<CurrencyCode, Map<string, Acc>>();
  for (const i of list) {
    if (!SPENDING_TREATMENTS.has(i.treatment)) continue;
    const category = i.categoryId ? categories.get(i.categoryId) : undefined;
    const group = category?.group ?? null;
    if (!keep(group)) continue;
    // A refund not against any spending category (the built-in "Refunds") is shown as its own line.
    let lines = byCurrency.get(i.t.currency);
    if (!lines) byCurrency.set(i.t.currency, (lines = new Map()));
    const keys = category ? [category.id as string, ...(category.parentId ? [category.parentId as string] : [])] : [""];
    for (const key of keys) {
      const acc = lines.get(key) ?? { spent: 0, refunded: 0, count: 0 };
      if (i.amount < 0) acc.spent -= i.amount;
      else acc.refunded += i.amount;
      acc.count += 1;
      lines.set(key, acc);
    }
  }
  const order = (c: Category) => CATEGORY_GROUPS.indexOf(c.group);
  const result: CategoryBreakdown[] = [];
  for (const [currency, lines] of byCurrency) {
    const line = (id: string): CategoryLine => {
      const acc = lines.get(id) as Acc;
      const c = categories.get(id);
      return { categoryId: (c?.id ?? null) as Id<"category"> | null, name: c?.name ?? NO_CATEGORY_NAME, group: c?.group ?? null, depth: c?.parentId ? 1 : 0, spent: acc.spent, refunded: acc.refunded, net: acc.spent - acc.refunded, count: acc.count };
    };
    const tops = [...lines.keys()]
      .filter((id) => id !== "" && !categories.get(id)?.parentId)
      .map((id) => categories.get(id) as Category)
      .sort((a, b) => order(a) - order(b) || (lines.get(b.id) as Acc).spent - (lines.get(a.id) as Acc).spent || a.name.localeCompare(b.name));
    const out: CategoryLine[] = [];
    let spent = 0;
    let refunded = 0;
    for (const top of tops) {
      const l = line(top.id);
      out.push(l);
      spent += l.spent;
      refunded += l.refunded;
      const children = [...lines.keys()]
        .map((id) => categories.get(id))
        .filter((c): c is Category => c?.parentId === top.id)
        .sort((a, b) => (lines.get(b.id) as Acc).spent - (lines.get(a.id) as Acc).spent || a.name.localeCompare(b.name));
      for (const child of children) out.push(line(child.id));
    }
    if (lines.has("")) {
      const l = line("");
      out.push(l);
      spent += l.spent;
      refunded += l.refunded;
    }
    result.push({ currency, lines: out, spent, refunded, net: spent - refunded });
  }
  return result.sort((a, b) => (a.currency < b.currency ? -1 : 1));
}

/** Spending by category per currency (§6.4 "spending by category"). */
export function spendingByCategory(doc: WorkspaceDocument, range: DateRange | null): CategoryBreakdown[] {
  return breakdown(doc, items(doc, range), (group) => group === null || SPENDING_GROUPS.has(group) || group === "refunds");
}

// ── Giving ──────────────────────────────────────────────────────────────────

export interface GivingByBeneficiary {
  readonly beneficiaryId: Id<"beneficiary"> | null;
  readonly name: string;
  readonly net: number;
  readonly count: number;
}

export interface GivingReport {
  readonly currency: CurrencyCode;
  readonly byCategory: readonly CategoryLine[];
  readonly byBeneficiary: readonly GivingByBeneficiary[];
  /** "YYYY-MM" → net giving. */
  readonly byMonth: readonly { readonly month: string; readonly net: number }[];
  readonly net: number;
  readonly income: number;
  /** Giving as a share of income, e.g. "8.5%"; null when there is no income in the period. */
  readonly shareOfIncome: string | null;
  /** Of the giving rows: chosen by you or your rules, and automatic. */
  readonly chosen: number;
  readonly automatic: number;
}

export interface PossibleGiving {
  readonly currency: CurrencyCode;
  readonly ids: readonly Id<"transaction">[];
  readonly amount: number;
}

export function percentText(part: number, whole: number): string | null {
  if (whole <= 0) return null;
  const tenths = Math.round((part * 1000) / whole);
  return `${(tenths / 10).toFixed(1)}%`;
}

/** Giving and support per currency (§6.7). */
export function givingReport(doc: WorkspaceDocument, range: DateRange | null): GivingReport[] {
  const context = classifyContext(doc);
  const list = items(doc, range, context).filter((i) => i.categoryId !== null && context.categories.get(i.categoryId)?.group === "giving" && SPENDING_TREATMENTS.has(i.treatment));
  const income = new Map(householdTotals(doc, range).map((t) => [t.currency, t.income]));
  const names = new Map(doc.beneficiaries.map((b) => [b.id as string, b.nickname]));
  const result: GivingReport[] = [];
  for (const b of breakdown(doc, list, () => true)) {
    const mine = list.filter((i) => i.t.currency === b.currency);
    const people = new Map<string, { net: number; count: number }>();
    const months = new Map<string, number>();
    let chosen = 0;
    let automatic = 0;
    for (const i of mine) {
      const key = i.beneficiaryId ?? "";
      const p = people.get(key) ?? { net: 0, count: 0 };
      p.net -= i.amount;
      p.count += 1;
      people.set(key, p);
      const month = i.t.date.slice(0, 7);
      months.set(month, (months.get(month) ?? 0) - i.amount);
      if (i.c.basis === "automatic") automatic += 1;
      else chosen += 1;
    }
    const inc = income.get(b.currency) ?? 0;
    result.push({
      currency: b.currency,
      byCategory: b.lines,
      byBeneficiary: [...people.entries()]
        .map(([id, p]) => ({ beneficiaryId: (id || null) as Id<"beneficiary"> | null, name: id ? (names.get(id) ?? "Removed") : "No one named", net: p.net, count: p.count }))
        .sort((x, y) => y.net - x.net || x.name.localeCompare(y.name)),
      byMonth: [...months.entries()].sort(([a], [b2]) => (a < b2 ? -1 : 1)).map(([month, net]) => ({ month, net })),
      net: b.net,
      income: inc,
      shareOfIncome: percentText(b.net, inc),
      chosen,
      automatic,
    });
  }
  return result;
}

/**
 * Outgoing rows with no purpose yet that might be giving or support: sent
 * through a money-transfer or mobile-money service, or suggested as giving.
 * They are NOT counted as giving until the owner says so.
 */
export function possibleGiving(doc: WorkspaceDocument, range: DateRange | null): PossibleGiving[] {
  const context = classifyContext(doc);
  const byCurrency = new Map<CurrencyCode, { ids: Id<"transaction">[]; amount: number }>();
  for (const i of items(doc, range, context)) {
    if (i.amount >= 0 || i.c.parts !== null || (i.c.status !== "needs-purpose" && i.c.status !== "suggested")) continue;
    const suggested = i.t.suggestion ? context.categories.get(i.t.suggestion.categoryId)?.group === "giving" : false;
    const account = context.accounts.get(i.t.accountId as string);
    const r = classifyRow({ description: i.t.description, typeCode: i.t.typeCode, amount: i.t.amount, family: account ? accountFamily(account.type) : "everyday" });
    const viaService = r.kind === "channel-only" && r.service.kind !== "bank-or-lender";
    if (!suggested && !viaService) continue;
    const entry = byCurrency.get(i.t.currency) ?? { ids: [], amount: 0 };
    entry.ids.push(i.t.id);
    entry.amount -= i.amount;
    byCurrency.set(i.t.currency, entry);
  }
  return [...byCurrency.entries()].map(([currency, e]) => ({ currency, ...e })).sort((a, b) => (a.currency < b.currency ? -1 : 1));
}

// ── Needs attention ─────────────────────────────────────────────────────────

export type AttentionReason = "income-uncertain" | "purpose" | "transfer-to-match" | "card-to-match" | "cash-use" | "split-unresolved";
export const ATTENTION_REASONS: readonly AttentionReason[] = ["income-uncertain", "purpose", "transfer-to-match", "card-to-match", "cash-use", "split-unresolved"];

export const ATTENTION_TEXT: Record<AttentionReason, { readonly title: string; readonly help: string }> = {
  "income-uncertain": { title: "Money in: what was it?", help: "Income, a refund, a gift, a loan or money from your own account? Only income counts as income." },
  purpose: { title: "Money out: what was it for?", help: "Choose a category, or accept the suggestion if it is right." },
  "transfer-to-match": { title: "Transfer: other side not found", help: "It looks like money moving between your accounts. Upload the other account's statement, or link the two sides." },
  "card-to-match": { title: "Card repayment: other side not found", help: "It looks like a credit card repayment. Upload the card statement, or link the two sides." },
  "cash-use": { title: "Cash: what was it for?", help: "Cash is kept apart until you say what it was spent on." },
  "split-unresolved": { title: "Split with parts left to categorise", help: "Some parts of a split still have no category." },
};

export interface AttentionGroup {
  readonly reason: AttentionReason;
  readonly ids: readonly Id<"transaction">[];
  /** Per currency, positive figures. */
  readonly totals: readonly { readonly currency: CurrencyCode; readonly moneyIn: number; readonly moneyOut: number }[];
}

/** The single reason a row needs attention, or null (reasons never overlap). */
export function attentionReason(t: Pick<Transaction, "amount">, c: Classification): AttentionReason | null {
  switch (c.status) {
    case "split":
      return c.parts?.some((p) => p.categoryId === null) ? "split-unresolved" : null;
    case "pending-transfer":
      return "transfer-to-match";
    case "pending-card":
      return "card-to-match";
    case "cash":
      return "cash-use";
    case "needs-purpose":
    case "suggested":
      return t.amount > 0 ? "income-uncertain" : "purpose";
    default:
      return null;
  }
}

/** Every row needing attention, by reason (household accounts, counted rows; all dates when range is null). */
export function needsAttention(doc: WorkspaceDocument, range: DateRange | null = null): AttentionGroup[] {
  const context = classifyContext(doc);
  const groups = new Map<AttentionReason, { ids: Id<"transaction">[]; totals: Map<CurrencyCode, { currency: CurrencyCode; moneyIn: number; moneyOut: number }> }>();
  for (const t of doc.transactions) {
    if (t.duplicateOf !== null || t.accountId === null || t.amount === 0 || !inRange(t.date, range)) continue;
    if (!context.accounts.get(t.accountId)?.inHousehold) continue;
    const reason = attentionReason(t, classify(context, t));
    if (!reason) continue;
    let g = groups.get(reason);
    if (!g) groups.set(reason, (g = { ids: [], totals: new Map() }));
    g.ids.push(t.id);
    const tot = g.totals.get(t.currency) ?? { currency: t.currency, moneyIn: 0, moneyOut: 0 };
    if (t.amount > 0) tot.moneyIn += t.amount;
    else tot.moneyOut -= t.amount;
    g.totals.set(t.currency, tot);
  }
  return ATTENTION_REASONS.filter((r) => groups.has(r)).map((reason) => {
    const g = groups.get(reason) as NonNullable<ReturnType<typeof groups.get>>;
    return { reason, ids: g.ids, totals: [...g.totals.values()].sort((a, b) => (a.currency < b.currency ? -1 : 1)) };
  });
}

// ── Monthly amounts ─────────────────────────────────────────────────────────

export interface BudgetLine {
  readonly budgetId: Id<"budget">;
  readonly categoryId: Id<"category">;
  readonly name: string;
  readonly currency: CurrencyCode;
  readonly monthlyAmount: number;
  /** Net spent in the month in the category (with its subcategories). */
  readonly actual: number;
  /** actual − monthlyAmount. */
  readonly difference: number;
  /** Neutral words, e.g. "£12.00 more than your monthly amount". */
  readonly text: string;
}

export function differenceText(difference: number, currency: CurrencyCode): string {
  if (difference === 0) return "The same as your monthly amount";
  const amount = formatMoney(money(Math.abs(difference), currency));
  return difference > 0 ? `${amount} more than your monthly amount` : `${amount} less than your monthly amount`;
}

/** The owner's monthly amounts beside actual spending for one calendar month "YYYY-MM". */
export function budgetsVsActual(doc: WorkspaceDocument, month: string): BudgetLine[] {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) throw new Error(`invalid month "${month}"`);
  const from = parseIsoDate(`${month}-01`);
  const spending = spendingByCategory(doc, { from, to: endOfMonth(from) });
  const current = new Map<string, (typeof doc.budgets)[number]>();
  for (const b of doc.budgets) {
    if (b.fromMonth > month) continue;
    const key = `${b.categoryId}|${b.currency}`;
    const existing = current.get(key);
    if (!existing || existing.fromMonth < b.fromMonth) current.set(key, b);
  }
  const names = new Map(doc.categories.map((c) => [c.id as string, c.name]));
  return [...current.values()]
    .map((b) => {
      const line = spending.find((s) => s.currency === b.currency)?.lines.find((l) => l.categoryId === b.categoryId);
      const actual = line?.net ?? 0;
      const difference = actual - b.monthlyAmount;
      return { budgetId: b.id, categoryId: b.categoryId, name: names.get(b.categoryId) ?? "", currency: b.currency, monthlyAmount: b.monthlyAmount, actual, difference, text: differenceText(difference, b.currency) };
    })
    .sort((a, b) => a.name.localeCompare(b.name) || (a.currency < b.currency ? -1 : 1));
}
