/**
 * "Remember for similar" (PRD §6.3, §6.5): the owner's rules.
 *
 *  - A rule is whole words of the payee as the app normalises them, with
 *    optional narrowing by direction, account, type code and a reference
 *    word. Too-broad payees are refused (see rulePayeeProblem).
 *  - Before saving, the owner sees exactly which rows it would change, their
 *    total money in and out, and which rows it would NOT change and why:
 *    rows the owner categorised or split themselves, matched transfers, and
 *    rows a more specific rule already covers. Nothing the owner chose is
 *    ever overwritten by a rule.
 *  - "Apply to past transactions" and "Use for future statements" are
 *    separate choices.
 *  - Editing a rule re-checks the rows it categorised; disabling stops it
 *    for future statements; deleting keeps or reverts its rows.
 */
import { autoContext, automaticFor, ruleAssignment } from "../classify/auto";
import { normaliseRulePayee, payeeWords, rulePayeeProblem } from "../classify/normalise";
import { newId, type Id } from "../ids";
import { ChangeError } from "../ledger/errors";
import type { CurrencyCode } from "../money";
import { refreshMatches, undoLinksFor } from "../reconcile/match";
import { linkIndex } from "../reconcile/treatment";
import { appendAudit } from "../workspace/document";
import {
  MAX_RULES,
  RULE_PAYEE_MAX_TOKENS,
  SHORT_TEXT_MAX_LENGTH,
  type Rule,
  type RuleDirection,
  type RuleMatch,
  type Transaction,
  type WorkspaceDocument,
} from "../workspace/schema";
import { checkBeneficiary, choosable } from "./assign";
import { bestRule, compareRules, ruleMatches } from "./rule-match";
import { directionProblem, LINKABLE_GROUPS } from "./taxonomy";

export interface RuleDraft {
  readonly payee: string;
  readonly direction: RuleDirection;
  readonly accountId: Id<"account"> | null;
  readonly typeCode: string | null;
  readonly reference: string | null;
  readonly categoryId: Id<"category">;
  readonly beneficiaryId: Id<"beneficiary"> | null;
  /** Apply to past transactions now. */
  readonly applyToHistory: boolean;
  /** Use for statements uploaded from now on. */
  readonly future: boolean;
  readonly createdFrom: Id<"transaction"> | null;
}

/** A starting draft from a row the owner is categorising: its payee words and direction. */
export function draftFromTransaction(t: Transaction, categoryId: Id<"category">): RuleDraft {
  return {
    payee: payeeWords(t.description).slice(0, RULE_PAYEE_MAX_TOKENS).join(" "),
    direction: t.amount < 0 ? "out" : "in",
    accountId: null,
    typeCode: null,
    reference: null,
    categoryId,
    beneficiaryId: null,
    applyToHistory: true,
    future: true,
    createdFrom: t.id,
  };
}

export type RuleConflictReason = "owner" | "split" | "matched" | "other-rule";

export const RULE_CONFLICT_TEXT: Record<RuleConflictReason, string> = {
  owner: "You chose a category for it yourself; a rule never changes that.",
  split: "You split it into parts.",
  matched: "It is matched with the other side of a transfer.",
  "other-rule": "A more specific rule already covers it.",
};

export interface RuleConflict {
  readonly id: Id<"transaction">;
  readonly reason: RuleConflictReason;
}

export interface RulePreview {
  /** Every counted row the rule matches. */
  readonly matched: number;
  /** Rows it would change if applied to past transactions. */
  readonly willChange: readonly Id<"transaction">[];
  /** Matching rows already in that category (nothing to change). */
  readonly alreadyThere: number;
  readonly conflicts: readonly RuleConflict[];
  /** Total of the rows it would change, by currency: money in and money out (positive numbers). */
  readonly totals: readonly { readonly currency: CurrencyCode; readonly moneyIn: number; readonly moneyOut: number }[];
}

function toMatch(draft: RuleDraft): RuleMatch {
  const clean = (text: string | null) => {
    const value = text === null ? "" : normaliseRulePayee(text);
    return value === "" ? null : value;
  };
  return { payee: normaliseRulePayee(draft.payee), direction: draft.direction, accountId: draft.accountId, typeCode: clean(draft.typeCode), reference: clean(draft.reference) };
}

/** Check a draft; returns its normalised match. Throws a plain-English ChangeError. */
function checkDraft(doc: WorkspaceDocument, draft: RuleDraft, editing: Id<"rule"> | null): RuleMatch {
  const m = toMatch(draft);
  const problem = rulePayeeProblem(m.payee, m.direction !== "any" && m.accountId !== null, RULE_PAYEE_MAX_TOKENS);
  if (problem) throw new ChangeError(problem);
  if (m.payee.length > SHORT_TEXT_MAX_LENGTH || (m.typeCode?.length ?? 0) > SHORT_TEXT_MAX_LENGTH || (m.reference?.length ?? 0) > SHORT_TEXT_MAX_LENGTH) {
    throw new ChangeError(`Keep each part of the rule to ${SHORT_TEXT_MAX_LENGTH} characters.`);
  }
  if (m.accountId !== null && !doc.accounts.some((a) => a.id === m.accountId)) throw new ChangeError("That account is no longer in this workspace.");
  const category = choosable(doc, draft.categoryId);
  for (const d of m.direction === "any" ? [-1, 1] : [m.direction === "in" ? 1 : -1]) {
    const reason = directionProblem(category.group, d);
    if (reason) throw new ChangeError(`${reason}${m.direction === "any" ? " Make the rule for money in or money out only." : ""}`);
  }
  checkBeneficiary(doc, draft.beneficiaryId);
  if (!draft.applyToHistory && !draft.future) throw new ChangeError("Choose whether the rule applies to past transactions, future statements, or both.");
  const same = doc.rules.find((r) => r.id !== editing && JSON.stringify(r.match) === JSON.stringify(m));
  if (same) throw new ChangeError("You already have a rule that matches exactly these payments. Edit that rule instead.");
  return m;
}

/** What the rule would do (nothing is changed). `editing` = the rule being edited, which is ignored as a competitor. */
export function previewRule(doc: WorkspaceDocument, draft: RuleDraft, editing: Id<"rule"> | null = null): RulePreview {
  const m = toMatch(draft);
  const links = linkIndex(doc);
  const now = new Date(0).toISOString();
  const candidate: Rule = { id: (editing ?? "rule_preview") as Id<"rule">, match: m, categoryId: draft.categoryId, beneficiaryId: draft.beneficiaryId, future: true, enabled: true, createdFrom: null, version: 1, createdAt: now, updatedAt: "9999-12-31T23:59:59.999Z" as Rule["updatedAt"] };
  const others = doc.rules.filter((r) => r.enabled && r.id !== editing);
  const willChange: Id<"transaction">[] = [];
  const conflicts: RuleConflict[] = [];
  const totals = new Map<string, { currency: CurrencyCode; moneyIn: number; moneyOut: number }>();
  let matched = 0;
  let alreadyThere = 0;
  for (const t of doc.transactions) {
    if (t.duplicateOf !== null || !ruleMatches(m, t)) continue;
    matched += 1;
    if (t.splits !== null) conflicts.push({ id: t.id, reason: "split" });
    else if (t.category?.source === "owner") {
      if (t.category.categoryId === draft.categoryId) alreadyThere += 1;
      else conflicts.push({ id: t.id, reason: "owner" });
    } else if (links.has(t.id)) conflicts.push({ id: t.id, reason: "matched" });
    else if (bestRule([...others, candidate], t) !== candidate) conflicts.push({ id: t.id, reason: "other-rule" });
    else if (t.category?.source === "rule" && t.category.categoryId === draft.categoryId && t.category.ruleId === editing && t.category.beneficiaryId === draft.beneficiaryId) alreadyThere += 1;
    else {
      willChange.push(t.id);
      const entry = totals.get(t.currency) ?? { currency: t.currency, moneyIn: 0, moneyOut: 0 };
      if (t.amount > 0) entry.moneyIn += t.amount;
      else entry.moneyOut -= t.amount;
      totals.set(t.currency, entry);
    }
  }
  return { matched, willChange, alreadyThere, conflicts, totals: [...totals.values()].sort((a, b) => (a.currency < b.currency ? -1 : 1)) };
}

/** Apply `rule` to the rows the preview says it changes. */
function applyRule(doc: WorkspaceDocument, rule: Rule, now: Date): { doc: WorkspaceDocument; applied: number } {
  const preview = previewRule(doc, { ...ruleDraft(rule), applyToHistory: true }, rule.id);
  if (preview.willChange.length === 0) return { doc, applied: 0 };
  const wanted = new Set<string>(preview.willChange);
  const account = rule.match.accountId ? doc.accounts.find((a) => a.id === rule.match.accountId) : undefined;
  const assignment = ruleAssignment(rule, account?.nickname ?? null, now.toISOString());
  let next: WorkspaceDocument = { ...doc, transactions: doc.transactions.map((t) => (wanted.has(t.id) ? { ...t, category: assignment, suggestion: null } : t)) };
  const category = doc.categories.find((c) => c.id === rule.categoryId);
  if (category && !LINKABLE_GROUPS.has(category.group)) next = undoLinksFor(next, wanted, now).doc;
  return { doc: next, applied: wanted.size };
}

export function ruleDraft(rule: Rule): RuleDraft {
  return { ...rule.match, categoryId: rule.categoryId, beneficiaryId: rule.beneficiaryId, applyToHistory: false, future: rule.future, createdFrom: rule.createdFrom };
}

/**
 * Save a new rule ("Remember for similar"). The owner's category for the row
 * they were on is saved separately (setCategory) before this, so it stands
 * even if the rule is refused.
 */
export function saveRule(doc: WorkspaceDocument, draft: RuleDraft, now: Date = new Date()): { doc: WorkspaceDocument; rule: Rule; applied: number } {
  if (doc.rules.length >= MAX_RULES) throw new ChangeError(`A workspace can hold up to ${MAX_RULES} rules. Delete some you no longer need first.`);
  const match = checkDraft(doc, draft, null);
  if (draft.createdFrom !== null && !doc.transactions.some((t) => t.id === draft.createdFrom)) throw new ChangeError("That transaction is no longer in this workspace.");
  const at = now.toISOString() as Rule["createdAt"];
  const rule: Rule = { id: newId("rule"), match, categoryId: draft.categoryId, beneficiaryId: draft.beneficiaryId, future: draft.future, enabled: true, createdFrom: draft.createdFrom, version: 1, createdAt: at, updatedAt: at };
  let next: WorkspaceDocument = { ...doc, rules: [...doc.rules, rule] };
  let applied = 0;
  if (draft.applyToHistory) ({ doc: next, applied } = applyRule(next, rule, now));
  next = appendAudit(next, "rule.saved", `Rule saved; applied to ${applied} past transaction(s)${rule.future ? "; used for future statements" : ""}.`, now);
  return { doc: refreshMatches(next, now).doc, rule, applied };
}

/** Rows a rule categorised go back to automatic (or to another rule that matches them). */
function revertRows(doc: WorkspaceDocument, ruleId: Id<"rule">, keepIfStillMatching: RuleMatch | null, now: Date): { doc: WorkspaceDocument; reverted: number } {
  const own = doc.transactions.filter((t) => t.category?.source === "rule" && t.category.ruleId === ruleId && (keepIfStillMatching === null || !ruleMatches(keepIfStillMatching, t)));
  if (own.length === 0) return { doc, reverted: 0 };
  const wanted = new Set<string>(own.map((t) => t.id));
  const base: WorkspaceDocument = { ...doc, transactions: doc.transactions.map((t) => (wanted.has(t.id) ? { ...t, category: null } : t)) };
  const context = autoContext(base);
  const others = base.rules.filter((r) => r.enabled && r.id !== ruleId).sort(compareRules);
  const at = now.toISOString();
  return {
    doc: {
      ...base,
      transactions: base.transactions.map((t) => {
        if (!wanted.has(t.id)) return t;
        const other = bestRule(others, t);
        if (other) return { ...t, category: ruleAssignment(other, base.accounts.find((a) => a.id === other.match.accountId)?.nickname ?? null, at), suggestion: null };
        return { ...t, ...automaticFor(context, t, at) };
      }),
    },
    reverted: own.length,
  };
}

/**
 * Edit a rule. Rows it categorised that it no longer matches go back to
 * automatic; rows it still matches take the new category. With
 * "apply to past transactions", other matching rows are categorised too.
 */
export function updateRule(doc: WorkspaceDocument, id: Id<"rule">, draft: RuleDraft, now: Date = new Date()): { doc: WorkspaceDocument; rule: Rule; applied: number; reverted: number } {
  const old = doc.rules.find((r) => r.id === id);
  if (!old) throw new ChangeError("That rule is no longer in this workspace.");
  const match = checkDraft(doc, draft, id);
  const rule: Rule = { ...old, match, categoryId: draft.categoryId, beneficiaryId: draft.beneficiaryId, future: draft.future, version: old.version + 1, updatedAt: now.toISOString() as Rule["updatedAt"] };
  let next: WorkspaceDocument = { ...doc, rules: doc.rules.map((r) => (r.id === id ? rule : r)) };
  const { doc: reverted, reverted: revertedCount } = revertRows(next, id, match, now);
  next = reverted;
  // Rows it still covers follow the edit.
  const own = new Set<string>(next.transactions.filter((t) => t.category?.source === "rule" && t.category.ruleId === id).map((t) => t.id));
  const account = match.accountId ? next.accounts.find((a) => a.id === match.accountId) : undefined;
  const assignment = ruleAssignment(rule, account?.nickname ?? null, now.toISOString());
  next = { ...next, transactions: next.transactions.map((t) => (own.has(t.id) ? { ...t, category: assignment } : t)) };
  const category = next.categories.find((c) => c.id === rule.categoryId);
  if (category && !LINKABLE_GROUPS.has(category.group)) next = undoLinksFor(next, own, now).doc;
  let applied = 0;
  if (draft.applyToHistory && rule.enabled) ({ doc: next, applied } = applyRule(next, rule, now));
  next = appendAudit(next, "rule.saved", `Rule edited (version ${rule.version}); ${own.size + applied} transaction(s) follow it, ${revertedCount} set back to automatic.`, now);
  return { doc: refreshMatches(next, now).doc, rule, applied, reverted: revertedCount };
}

/** Turn a rule off or on for future statements. Rows it already categorised keep their category. */
export function setRuleEnabled(doc: WorkspaceDocument, id: Id<"rule">, enabled: boolean, now: Date = new Date()): WorkspaceDocument {
  const rule = doc.rules.find((r) => r.id === id);
  if (!rule) throw new ChangeError("That rule is no longer in this workspace.");
  if (rule.enabled === enabled) return doc;
  const next: WorkspaceDocument = { ...doc, rules: doc.rules.map((r) => (r.id === id ? { ...r, enabled, updatedAt: now.toISOString() as Rule["updatedAt"] } : r)) };
  return appendAudit(next, "rule.saved", enabled ? "Rule turned back on." : "Rule turned off; rows it categorised keep their category.", now);
}

export type RuleRemoval = "keep" | "revert";

/**
 * Delete a rule. "keep": the rows it categorised keep their category (marked
 * as from a rule since deleted). "revert": they go back to automatic, or to
 * another rule that matches them.
 */
export function removeRule(doc: WorkspaceDocument, id: Id<"rule">, mode: RuleRemoval, now: Date = new Date()): { doc: WorkspaceDocument; affected: number } {
  if (!doc.rules.some((r) => r.id === id)) throw new ChangeError("That rule is no longer in this workspace.");
  let next: WorkspaceDocument;
  let affected: number;
  if (mode === "revert") {
    ({ doc: next, reverted: affected } = revertRows(doc, id, null, now));
  } else {
    affected = 0;
    next = {
      ...doc,
      transactions: doc.transactions.map((t) => {
        if (t.category?.source !== "rule" || t.category.ruleId !== id) return t;
        affected += 1;
        return { ...t, category: { ...t.category, ruleId: null } };
      }),
    };
  }
  next = { ...next, rules: next.rules.filter((r) => r.id !== id) };
  next = appendAudit(next, "rule.removed", `Rule deleted; ${affected} transaction(s) ${mode === "keep" ? "keep their category" : "set back to automatic"}.`, now);
  return { doc: refreshMatches(next, now).doc, affected };
}

/** Why a draft can't be saved, in plain English, or null when it can (for the form, before saving). */
export function ruleProblem(doc: WorkspaceDocument, draft: RuleDraft, editing: Id<"rule"> | null = null): string | null {
  try {
    checkDraft(doc, draft, editing);
    return null;
  } catch (error) {
    if (error instanceof ChangeError) return error.message;
    throw error;
  }
}
