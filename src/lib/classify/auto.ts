/**
 * Automatic categories and suggestions (PRD §6.2–§6.4), and the explicit
 * re-run.
 *
 * For a new row, in order:
 *  1. one of the owner's rules for future statements, if any matches;
 *  2. the built-in classifier, if it is sure ("high") and the owner hasn't
 *     put payments like this somewhere else before: an automatic category;
 *  3. otherwise a suggestion, from the owner's own earlier choices for the
 *     same payee and direction, or from the classifier.
 * A suggestion never counts until the owner accepts it. Rows the owner
 * categorised or split, and rows a rule categorised, are never touched here.
 *
 * Re-running the classifier (after an app update with a newer dictionary)
 * only changes rows that have no category or an automatic one, is previewed
 * first, and is one undoable change.
 */
import { bestRule, compareRules, describeMatch } from "../categories/rule-match";
import type { Id } from "../ids";
import { accountFamily } from "../reconcile/evidence";
import { appendAudit } from "../workspace/document";
import {
  EVIDENCE_MAX_LENGTH,
  type Account,
  type Category,
  type CategoryAssignment,
  type CategorySuggestion,
  type Rule,
  type Transaction,
  type WorkspaceDocument,
} from "../workspace/schema";
import { CLASSIFIER_VERSION, classifyRow } from "./classifier";
import { payeeKey } from "./normalise";

const clip = (text: string): string => (text.length > EVIDENCE_MAX_LENGTH ? `${text.slice(0, EVIDENCE_MAX_LENGTH - 1)}…` : text);

const historyKey = (t: Pick<Transaction, "description" | "amount">): string => `${payeeKey(t.description)}|${t.amount < 0 ? "out" : "in"}`;

export interface AutoContext {
  readonly accounts: ReadonlyMap<string, Account>;
  readonly categories: ReadonlyMap<string, Category>;
  readonly keys: ReadonlyMap<string, Category>;
  /** The owner's own choices by payee and direction: category ID → number of rows. */
  readonly history: ReadonlyMap<string, ReadonlyMap<string, number>>;
  /** Enabled rules for future statements, most specific first. */
  readonly rules: readonly Rule[];
}

export function autoContext(doc: WorkspaceDocument): AutoContext {
  const history = new Map<string, Map<string, number>>();
  for (const t of doc.transactions) {
    if (t.duplicateOf !== null || t.category?.source !== "owner") continue;
    const key = historyKey(t);
    let counts = history.get(key);
    if (!counts) history.set(key, (counts = new Map()));
    counts.set(t.category.categoryId, (counts.get(t.category.categoryId) ?? 0) + 1);
  }
  return {
    accounts: new Map(doc.accounts.map((a) => [a.id as string, a])),
    categories: new Map(doc.categories.map((c) => [c.id as string, c])),
    keys: new Map(doc.categories.filter((c) => c.key !== null).map((c) => [c.key as string, c])),
    history,
    rules: doc.rules.filter((r) => r.enabled && r.future).sort(compareRules),
  };
}

/** The owner's consistent earlier choice for payments like `t`, or null. A service (WorldRemit, MoMo) needs two agreeing choices. */
function fromHistory(context: AutoContext, t: Transaction, service: boolean): { category: Category; count: number } | null {
  const counts = context.history.get(historyKey(t));
  if (!counts || counts.size !== 1) return null;
  const [[id, count]] = [...counts.entries()] as [[string, number]];
  const category = context.categories.get(id);
  if (!category || category.hidden || count < (service ? 2 : 1)) return null;
  return { category, count };
}

export interface AutomaticFields {
  readonly category: CategoryAssignment | null;
  readonly suggestion: CategorySuggestion | null;
}

/** The classifier's category or suggestion for one row (rules not included). */
export function automaticFor(context: AutoContext, t: Transaction, at: string): AutomaticFields {
  const account = t.accountId ? context.accounts.get(t.accountId) : undefined;
  const result = classifyRow({ description: t.description, typeCode: t.typeCode, amount: t.amount, family: account ? accountFamily(account.type) : "everyday" });
  const earlier = fromHistory(context, t, result.kind === "channel-only");
  const historySuggestion = (): CategorySuggestion | null =>
    earlier
      ? {
          categoryId: earlier.category.id,
          evidence: clip(`You chose "${earlier.category.name}" for ${earlier.count} earlier payment${earlier.count === 1 ? "" : "s"} like this`),
          classifierVersion: CLASSIFIER_VERSION,
        }
      : null;
  if (result.kind !== "category") return { category: null, suggestion: historySuggestion() };
  const category = context.keys.get(result.key);
  if (!category) return { category: null, suggestion: historySuggestion() };
  // The owner's own habit beats the dictionary; a category they hid isn't used.
  if ((earlier && earlier.category.id !== category.id) || category.hidden) return { category: null, suggestion: historySuggestion() };
  if (result.confidence === "high") {
    return {
      category: { categoryId: category.id, source: "automatic", ruleId: null, beneficiaryId: null, note: "", evidence: clip(result.evidence), classifierVersion: CLASSIFIER_VERSION, at: at as CategoryAssignment["at"] },
      suggestion: null,
    };
  }
  return { category: null, suggestion: { categoryId: category.id, evidence: clip(result.evidence), classifierVersion: CLASSIFIER_VERSION } };
}

export function ruleAssignment(rule: Rule, accountName: string | null, at: string): CategoryAssignment {
  return {
    categoryId: rule.categoryId,
    source: "rule",
    ruleId: rule.id,
    beneficiaryId: rule.beneficiaryId,
    note: "",
    evidence: clip(`Your rule: ${describeMatch(rule.match, accountName)}`),
    classifierVersion: null,
    at: at as CategoryAssignment["at"],
  };
}

export interface CategoriseResult {
  readonly doc: WorkspaceDocument;
  readonly byRule: number;
  readonly automatic: number;
  readonly suggested: number;
}

/**
 * Categorise rows that have no category yet (new imports and manual rows).
 * No audit entry: the import's own entry covers it.
 */
export function categoriseNew(doc: WorkspaceDocument, ids: ReadonlySet<string>, now: Date = new Date()): CategoriseResult {
  if (ids.size === 0) return { doc, byRule: 0, automatic: 0, suggested: 0 };
  const context = autoContext(doc);
  const at = now.toISOString();
  let byRule = 0;
  let automatic = 0;
  let suggested = 0;
  const transactions = doc.transactions.map((t) => {
    if (!ids.has(t.id) || t.category !== null || t.splits !== null || t.amount === 0) return t;
    const rule = bestRule(context.rules, t);
    if (rule) {
      byRule += 1;
      const account = rule.match.accountId ? context.accounts.get(rule.match.accountId) : undefined;
      return { ...t, category: ruleAssignment(rule, account?.nickname ?? null, at), suggestion: null };
    }
    const fields = automaticFor(context, t, at);
    if (fields.category) automatic += 1;
    else if (fields.suggestion) suggested += 1;
    return { ...t, category: fields.category, suggestion: fields.suggestion };
  });
  return { doc: { ...doc, transactions }, byRule, automatic, suggested };
}

export interface RerunChange {
  readonly id: Id<"transaction">;
  readonly before: Id<"category"> | null;
  readonly after: Id<"category"> | null;
  readonly beforeSuggestion: Id<"category"> | null;
  readonly afterSuggestion: Id<"category"> | null;
}

export interface RerunPreview {
  /** Rows the re-run may change: no category, or an automatic one; not split. */
  readonly considered: number;
  readonly changes: readonly RerunChange[];
  /** Rows whose automatic category would go or change (the owner sees these first). */
  readonly categoryChanges: number;
  readonly newCategories: number;
  readonly suggestionChanges: number;
}

function rerun(doc: WorkspaceDocument, at: string): { transactions: Transaction[]; preview: RerunPreview } {
  const context = autoContext(doc);
  const changes: RerunChange[] = [];
  let considered = 0;
  let categoryChanges = 0;
  let newCategories = 0;
  let suggestionChanges = 0;
  const transactions = doc.transactions.map((t) => {
    if (t.duplicateOf !== null || t.splits !== null || (t.category !== null && t.category.source !== "automatic") || t.amount === 0) return t;
    considered += 1;
    const fields = automaticFor(context, t, at);
    const before = t.category?.categoryId ?? null;
    const after = fields.category?.categoryId ?? null;
    const beforeSuggestion = t.suggestion?.categoryId ?? null;
    const afterSuggestion = fields.suggestion?.categoryId ?? null;
    if (before === after && beforeSuggestion === afterSuggestion) return t;
    changes.push({ id: t.id, before, after, beforeSuggestion, afterSuggestion });
    if (before !== after) {
      if (before === null) newCategories += 1;
      else categoryChanges += 1;
    } else {
      suggestionChanges += 1;
    }
    return { ...t, category: fields.category, suggestion: fields.suggestion };
  });
  return { transactions, preview: { considered, changes, categoryChanges, newCategories, suggestionChanges } };
}

/** What re-running the built-in classifier would change. Nothing is changed. */
export function rerunPreview(doc: WorkspaceDocument, now: Date = new Date()): RerunPreview {
  return rerun(doc, now.toISOString()).preview;
}

/** Re-run the built-in classifier on rows with no category or an automatic one. One undoable change. */
export function rerunClassifier(doc: WorkspaceDocument, now: Date = new Date()): { doc: WorkspaceDocument; preview: RerunPreview } {
  const { transactions, preview } = rerun(doc, now.toISOString());
  if (preview.changes.length === 0) return { doc, preview };
  const next = appendAudit(
    { ...doc, transactions },
    "classification.rerun",
    `Built-in categories (version ${CLASSIFIER_VERSION}) re-run: ${preview.newCategories} newly categorised, ${preview.categoryChanges} changed, ${preview.suggestionChanges} suggestion(s) updated.`,
    now,
  );
  return { doc: next, preview };
}
