/**
 * Managing categories, beneficiaries and monthly amounts (PRD §6.1, §6.4,
 * §6.7).
 *
 *  - Built-in categories can be renamed, hidden and marked essential or
 *    flexible, never deleted: the classifier and rules refer to them by key.
 *  - The owner's own categories sit in one group (which decides how they
 *    count), optionally under a parent in the same group, one level deep.
 *    Deleting one moves everything in it (rows, split parts, rules,
 *    suggestions) to another category in the same group, or to "Unclassified".
 *  - Beneficiaries are nicknames only, never account numbers (§6.7).
 *  - Monthly amounts are the owner's own figures, compared neutrally.
 */
import { newId, type Id } from "../ids";
import { ChangeError } from "../ledger/errors";
import { isCurrencyCode } from "../money";
import { refreshMatches } from "../reconcile/match";
import { appendAudit } from "../workspace/document";
import {
  MAX_BENEFICIARIES,
  MAX_BUDGETS,
  MAX_CATEGORIES,
  NICKNAME_MAX_LENGTH,
  type Beneficiary,
  type BeneficiaryKind,
  type Budget,
  type Category,
  type CategoryGroup,
  type Commitment,
  type EssentialFlag,
  type Recurrence,
  type WorkspaceDocument,
} from "../workspace/schema";
import { checkNote } from "./assign";
import { categoryByKey, directionProblem, GROUP_LABELS, SPENDING_GROUPS } from "./taxonomy";

function cleanName(name: string, what: string): string {
  const text = name.replace(/\s+/g, " ").trim();
  if (text.length === 0) throw new ChangeError(`Give the ${what} a name.`);
  if (text.length > NICKNAME_MAX_LENGTH) throw new ChangeError(`Keep the name to ${NICKNAME_MAX_LENGTH} characters.`);
  return text;
}

function find(doc: WorkspaceDocument, id: Id<"category">): Category {
  const c = doc.categories.find((x) => x.id === id);
  if (!c) throw new ChangeError("That category is no longer in this workspace.");
  return c;
}

function nameTaken(doc: WorkspaceDocument, name: string, parentId: Id<"category"> | null, except: Id<"category"> | null): boolean {
  return doc.categories.some((c) => c.id !== except && c.parentId === parentId && c.name.toLowerCase() === name.toLowerCase());
}

export interface NewCategory {
  readonly name: string;
  readonly group: CategoryGroup;
  readonly parentId: Id<"category"> | null;
}

export function addCategory(doc: WorkspaceDocument, input: NewCategory, now: Date = new Date()): { doc: WorkspaceDocument; category: Category } {
  if (doc.categories.length >= MAX_CATEGORIES) throw new ChangeError(`A workspace can hold up to ${MAX_CATEGORIES} categories.`);
  const name = cleanName(input.name, "category");
  if (input.group === "internal" || input.group === "unclassified") throw new ChangeError(`Your own categories can't be in "${GROUP_LABELS[input.group]}".`);
  if (input.parentId !== null) {
    const parent = find(doc, input.parentId);
    if (parent.parentId !== null) throw new ChangeError("Subcategories go one level deep: choose a top-level category as the parent.");
    if (parent.group !== input.group) throw new ChangeError(`A subcategory is in the same group as its parent (${GROUP_LABELS[parent.group]}).`);
  }
  if (nameTaken(doc, name, input.parentId, null)) throw new ChangeError(`There is already a category called "${name}" there.`);
  const category: Category = { id: newId("category"), key: null, name, group: input.group, parentId: input.parentId, essential: "undecided", hidden: false, createdAt: now.toISOString() as Category["createdAt"] };
  return { doc: appendAudit({ ...doc, categories: [...doc.categories, category] }, "category.saved", `Category added (${GROUP_LABELS[category.group]}).`, now), category };
}

export interface CategoryEdit {
  readonly name?: string | undefined;
  readonly hidden?: boolean | undefined;
  readonly essential?: EssentialFlag | undefined;
}

export function editCategory(doc: WorkspaceDocument, id: Id<"category">, edit: CategoryEdit, now: Date = new Date()): WorkspaceDocument {
  const c = find(doc, id);
  const name = edit.name === undefined ? c.name : cleanName(edit.name, "category");
  if (name !== c.name && nameTaken(doc, name, c.parentId, c.id)) throw new ChangeError(`There is already a category called "${name}" there.`);
  const hidden = edit.hidden ?? c.hidden;
  if (hidden && c.key === "unclassified") throw new ChangeError(`"${c.name}" can't be hidden: rows with no purpose yet live there.`);
  const essential = edit.essential ?? c.essential;
  if (name === c.name && hidden === c.hidden && essential === c.essential) return doc;
  const next: WorkspaceDocument = { ...doc, categories: doc.categories.map((x) => (x.id === id ? { ...x, name, hidden, essential } : x)) };
  return appendAudit(next, "category.saved", "Category changed.", now);
}

/** Everywhere a category is used. */
export function categoryUsage(doc: WorkspaceDocument, id: Id<"category">): { rows: number; parts: number; rules: number; budgets: number; children: number } {
  let rows = 0;
  let parts = 0;
  for (const t of doc.transactions) {
    if (t.category?.categoryId === id) rows += 1;
    for (const p of t.splits ?? []) if (p.categoryId === id) parts += 1;
  }
  return { rows, parts, rules: doc.rules.filter((r) => r.categoryId === id).length, budgets: doc.budgets.filter((b) => b.categoryId === id).length, children: doc.categories.filter((c) => c.parentId === id).length };
}

/**
 * Delete one of the owner's categories, moving everything in it to `moveTo`
 * (same group, or the built-in "Unclassified"). Rules move too; monthly
 * amounts for it are removed. Built-in categories can only be hidden.
 */
export function removeCategory(doc: WorkspaceDocument, id: Id<"category">, moveTo: Id<"category">, now: Date = new Date()): WorkspaceDocument {
  const c = find(doc, id);
  if (c.key !== null) throw new ChangeError(`"${c.name}" is built in, so it can be hidden but not deleted.`);
  if (doc.categories.some((x) => x.parentId === id)) throw new ChangeError(`Move or delete the subcategories of "${c.name}" first.`);
  if (moveTo === id) throw new ChangeError("Choose a different category to move its transactions to.");
  const target = find(doc, moveTo);
  const unclassified = categoryByKey(doc, "unclassified");
  if (target.group !== c.group && target.id !== unclassified.id) throw new ChangeError(`Move its transactions to another ${GROUP_LABELS[c.group]} category, or to "${unclassified.name}".`);
  // Unclassified allows both directions, and a category in the same group allows the same ones.
  const rulesTo = target.id === unclassified.id ? null : target.id;
  const usage = categoryUsage(doc, id);
  const moved: WorkspaceDocument = {
    ...doc,
    categories: doc.categories.filter((x) => x.id !== id),
    transactions: doc.transactions.map((t) => {
      let next = t;
      if (t.category?.categoryId === id) next = { ...next, category: { ...t.category, categoryId: target.id } };
      if (t.suggestion?.categoryId === id) next = { ...next, suggestion: null };
      if (t.splits?.some((p) => p.categoryId === id)) next = { ...next, splits: t.splits.map((p) => (p.categoryId === id ? { ...p, categoryId: target.id } : p)) };
      return next;
    }),
    rules: rulesTo === null ? doc.rules.filter((r) => r.categoryId !== id) : doc.rules.map((r) => (r.categoryId === id ? { ...r, categoryId: rulesTo } : r)),
    budgets: doc.budgets.filter((b) => b.categoryId !== id),
  };
  // Rows whose rule was dropped keep their category, marked as from a deleted rule.
  const dropped = new Set(doc.rules.filter((r) => r.categoryId === id && rulesTo === null).map((r) => r.id as string));
  const fixed: WorkspaceDocument = dropped.size
    ? { ...moved, transactions: moved.transactions.map((t) => (t.category?.ruleId && dropped.has(t.category.ruleId) ? { ...t, category: { ...t.category, ruleId: null } } : t)) }
    : moved;
  const detail = `Category deleted; ${usage.rows + usage.parts} transaction(s) or part(s) and ${usage.rules} rule(s) moved${usage.budgets ? `, ${usage.budgets} monthly amount(s) removed` : ""}.`;
  return refreshMatches(appendAudit(fixed, "category.removed", detail, now), now).doc;
}

// ── Beneficiaries ────────────────────────────────────────────────────────────

export interface BeneficiaryInput {
  readonly nickname: string;
  readonly kind: BeneficiaryKind;
  readonly country: string | null;
  readonly recurrence: Recurrence;
  readonly commitment: Commitment;
  readonly note: string;
}

function checkBeneficiaryInput(doc: WorkspaceDocument, input: BeneficiaryInput, except: Id<"beneficiary"> | null): BeneficiaryInput {
  const nickname = cleanName(input.nickname, "person or organisation");
  if (/\d{6,}/.test(nickname.replace(/[\s-]/g, ""))) throw new ChangeError("Use a nickname only; don't include account or phone numbers.");
  if (doc.beneficiaries.some((b) => b.id !== except && b.nickname.toLowerCase() === nickname.toLowerCase())) throw new ChangeError(`There is already someone called "${nickname}".`);
  const country = input.country === null || input.country.trim() === "" ? null : input.country.trim().toUpperCase();
  if (country !== null && !/^[A-Z]{2}$/.test(country)) throw new ChangeError("Choose a country from the list.");
  return { ...input, nickname, country, note: checkNote(input.note) };
}

export function addBeneficiary(doc: WorkspaceDocument, input: BeneficiaryInput, now: Date = new Date()): { doc: WorkspaceDocument; beneficiary: Beneficiary } {
  if (doc.beneficiaries.length >= MAX_BENEFICIARIES) throw new ChangeError(`A workspace can hold up to ${MAX_BENEFICIARIES} people and organisations.`);
  const clean = checkBeneficiaryInput(doc, input, null);
  const beneficiary: Beneficiary = { id: newId("beneficiary"), ...clean, createdAt: now.toISOString() as Beneficiary["createdAt"] };
  return { doc: appendAudit({ ...doc, beneficiaries: [...doc.beneficiaries, beneficiary] }, "beneficiary.saved", "Person or organisation added.", now), beneficiary };
}

export function editBeneficiary(doc: WorkspaceDocument, id: Id<"beneficiary">, input: BeneficiaryInput, now: Date = new Date()): WorkspaceDocument {
  if (!doc.beneficiaries.some((b) => b.id === id)) throw new ChangeError("That person or organisation is no longer in this workspace.");
  const clean = checkBeneficiaryInput(doc, input, id);
  return appendAudit({ ...doc, beneficiaries: doc.beneficiaries.map((b) => (b.id === id ? { ...b, ...clean } : b)) }, "beneficiary.saved", "Person or organisation changed.", now);
}

/** Remove a beneficiary; rows, parts and rules that named them keep their category without a name. */
export function removeBeneficiary(doc: WorkspaceDocument, id: Id<"beneficiary">, now: Date = new Date()): WorkspaceDocument {
  if (!doc.beneficiaries.some((b) => b.id === id)) throw new ChangeError("That person or organisation is no longer in this workspace.");
  const next: WorkspaceDocument = {
    ...doc,
    beneficiaries: doc.beneficiaries.filter((b) => b.id !== id),
    transactions: doc.transactions.map((t) => {
      let row = t;
      if (t.category?.beneficiaryId === id) row = { ...row, category: { ...t.category, beneficiaryId: null } };
      if (t.splits?.some((p) => p.beneficiaryId === id)) row = { ...row, splits: t.splits.map((p) => (p.beneficiaryId === id ? { ...p, beneficiaryId: null } : p)) };
      return row;
    }),
    rules: doc.rules.map((r) => (r.beneficiaryId === id ? { ...r, beneficiaryId: null } : r)),
    children: doc.children.map((c) => (c.beneficiaryId === id ? { ...c, beneficiaryId: null } : c)),
  };
  return appendAudit(next, "beneficiary.removed", "Person or organisation removed; their payments keep their categories.", now);
}

// ── Monthly amounts ──────────────────────────────────────────────────────────

export interface BudgetInput {
  readonly categoryId: Id<"category">;
  readonly currency: string;
  /** Positive minor units. */
  readonly monthlyAmount: number;
  /** "YYYY-MM". */
  readonly fromMonth: string;
  readonly note: string;
}

/** Set a monthly amount for a spending category from a month on (replaces one set for the same month). */
export function setBudget(doc: WorkspaceDocument, input: BudgetInput, now: Date = new Date()): { doc: WorkspaceDocument; budget: Budget } {
  const c = find(doc, input.categoryId);
  if (!SPENDING_GROUPS.has(c.group)) throw new ChangeError("Monthly amounts are for spending, giving, tax and charges categories.");
  if (directionProblem(c.group, -1)) throw new ChangeError("Monthly amounts are for money going out.");
  if (!isCurrencyCode(input.currency)) throw new ChangeError("Choose a currency from the list.");
  if (!Number.isSafeInteger(input.monthlyAmount) || input.monthlyAmount <= 0) throw new ChangeError("Enter a monthly amount above zero.");
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(input.fromMonth)) throw new ChangeError("Choose the month it starts from.");
  const note = checkNote(input.note);
  const existing = doc.budgets.find((b) => b.categoryId === c.id && b.currency === input.currency && b.fromMonth === input.fromMonth);
  if (!existing && doc.budgets.length >= MAX_BUDGETS) throw new ChangeError(`A workspace can hold up to ${MAX_BUDGETS} monthly amounts.`);
  const budget: Budget = {
    id: existing?.id ?? newId("budget"),
    categoryId: c.id,
    currency: input.currency,
    monthlyAmount: input.monthlyAmount,
    fromMonth: input.fromMonth,
    note,
    createdAt: existing?.createdAt ?? (now.toISOString() as Budget["createdAt"]),
  };
  const budgets = existing ? doc.budgets.map((b) => (b.id === existing.id ? budget : b)) : [...doc.budgets, budget];
  return { doc: appendAudit({ ...doc, budgets }, "budget.saved", "Monthly amount set.", now), budget };
}

export function removeBudget(doc: WorkspaceDocument, id: Id<"budget">, now: Date = new Date()): WorkspaceDocument {
  if (!doc.budgets.some((b) => b.id === id)) throw new ChangeError("That monthly amount is no longer in this workspace.");
  return appendAudit({ ...doc, budgets: doc.budgets.filter((b) => b.id !== id) }, "budget.removed", "Monthly amount removed.", now);
}
