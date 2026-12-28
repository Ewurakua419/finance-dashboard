/**
 * The owner's category choices (PRD §6.3, §6.4, §8.1): one row or many at
 * once, with an optional beneficiary and purpose note; accepting
 * suggestions; splitting a row into parts; and going back to automatic.
 *
 * The owner's choice always wins and is never replaced automatically. A
 * category that isn't a transfer, savings, investment or debt payment says
 * the row is not one side of a match, so any match it was in is undone (and
 * remembered, so it isn't made again). Each function is one undoable change.
 */
import { autoContext, automaticFor } from "../classify/auto";
import type { Id } from "../ids";
import { newId } from "../ids";
import { ChangeError } from "../ledger/errors";
import { refreshMatches, undoLinksFor } from "../reconcile/match";
import { appendAudit } from "../workspace/document";
import {
  MAX_SPLIT_PARTS,
  NOTE_MAX_LENGTH,
  type Category,
  type CategoryAssignment,
  type SplitPart,
  type Transaction,
  type WorkspaceDocument,
} from "../workspace/schema";
import { directionProblem, GROUP_LABELS, LINKABLE_GROUPS } from "./taxonomy";

export interface CategoryChoice {
  readonly categoryId: Id<"category">;
  readonly beneficiaryId?: Id<"beneficiary"> | null | undefined;
  readonly note?: string | undefined;
}

function rows(doc: WorkspaceDocument, ids: readonly Id<"transaction">[]): Transaction[] {
  if (ids.length === 0) throw new ChangeError("Select the transactions to change.");
  const wanted = new Set<string>(ids);
  const found = doc.transactions.filter((t) => wanted.has(t.id));
  if (found.length !== wanted.size) throw new ChangeError("Some selected transactions are no longer in this workspace.");
  if (found.some((t) => t.duplicateOf !== null)) throw new ChangeError("Some selected rows are already counted from another statement. Choose the rows that count.");
  return found;
}

/** A category the owner may choose now (exists, not hidden). */
export function choosable(doc: WorkspaceDocument, categoryId: Id<"category">): Category {
  const c = doc.categories.find((x) => x.id === categoryId);
  if (!c) throw new ChangeError("That category is no longer in this workspace.");
  if (c.hidden) throw new ChangeError(`"${c.name}" is hidden. Show it again in Categories first.`);
  return c;
}

export function checkBeneficiary(doc: WorkspaceDocument, id: Id<"beneficiary"> | null | undefined): Id<"beneficiary"> | null {
  if (id === null || id === undefined) return null;
  if (!doc.beneficiaries.some((b) => b.id === id)) throw new ChangeError("That person or organisation is no longer in this workspace.");
  return id;
}

export function checkNote(note: string | undefined): string {
  const text = (note ?? "").trim();
  if (text.length > NOTE_MAX_LENGTH) throw new ChangeError(`Keep the note to ${NOTE_MAX_LENGTH} characters.`);
  return text;
}

/** Explain why a category can't be used for some of the rows (§6.4 "explain restrictions"). */
function directionCheck(category: Category, found: readonly Pick<Transaction, "amount">[]): void {
  for (const t of found) {
    const problem = directionProblem(category.group, t.amount);
    if (problem) {
      const wrong = found.filter((x) => directionProblem(category.group, x.amount) !== null).length;
      const which = found.length > 1 ? ` (${wrong} of the ${found.length} selected rows)` : "";
      throw new ChangeError(`"${category.name}" can't be used here${which}. ${problem}`);
    }
  }
}

export function ownerAssignment(categoryId: Id<"category">, beneficiaryId: Id<"beneficiary"> | null, note: string, evidence: string, at: string): CategoryAssignment {
  return { categoryId, source: "owner", ruleId: null, beneficiaryId, note, evidence, classifierVersion: null, at: at as CategoryAssignment["at"] };
}

/** Apply new assignments, undo matches that can no longer stand, rematch, and audit. */
function commit(doc: WorkspaceDocument, changed: ReadonlyMap<string, Partial<Transaction>>, unlink: ReadonlySet<string>, audit: string, action: "category.changed" | "transaction.split", now: Date): WorkspaceDocument {
  let next: WorkspaceDocument = { ...doc, transactions: doc.transactions.map((t) => (changed.has(t.id) ? { ...t, ...changed.get(t.id) } : t)) };
  const { doc: unlinked, undone } = undoLinksFor(next, unlink, now);
  next = appendAudit(unlinked, action, `${audit}${undone ? ` ${undone} match(es) undone.` : ""}`, now);
  return refreshMatches(next, now).doc;
}

/**
 * Put rows in a category ("This transaction only"), with an optional
 * beneficiary and note. Replaces any split on those rows.
 */
export function setCategory(doc: WorkspaceDocument, ids: readonly Id<"transaction">[], choice: CategoryChoice, now: Date = new Date()): WorkspaceDocument {
  const found = rows(doc, ids);
  const category = choosable(doc, choice.categoryId);
  directionCheck(category, found);
  const beneficiaryId = checkBeneficiary(doc, choice.beneficiaryId);
  const note = checkNote(choice.note);
  const at = now.toISOString();
  const changed = new Map<string, Partial<Transaction>>();
  let splitsRemoved = 0;
  for (const t of found) {
    const same = t.category?.source === "owner" && t.category.categoryId === category.id && t.category.beneficiaryId === beneficiaryId && t.category.note === note && t.splits === null;
    if (same) continue;
    if (t.splits !== null) splitsRemoved += 1;
    changed.set(t.id, { category: ownerAssignment(category.id, beneficiaryId, note, "Chosen by you", at), suggestion: null, splits: null });
  }
  if (changed.size === 0) return doc;
  const unlink = LINKABLE_GROUPS.has(category.group) ? new Set<string>() : new Set<string>(changed.keys());
  const extra = splitsRemoved ? ` ${splitsRemoved} split(s) replaced.` : "";
  return commit(doc, changed, unlink, `${changed.size} transaction(s) given a category by you (${GROUP_LABELS[category.group]}).${extra}`, "category.changed", now);
}

/**
 * Go back to automatic: forget the owner's (or a rule's) category and any
 * split, and let the built-in classifier and suggestions decide again.
 */
export function clearCategory(doc: WorkspaceDocument, ids: readonly Id<"transaction">[], now: Date = new Date()): WorkspaceDocument {
  const found = rows(doc, ids).filter((t) => t.splits !== null || (t.category !== null && t.category.source !== "automatic"));
  if (found.length === 0) return doc;
  const wanted = new Set<string>(found.map((t) => t.id));
  // The row's own earlier choice mustn't feed its own suggestion.
  const base: WorkspaceDocument = { ...doc, transactions: doc.transactions.map((t) => (wanted.has(t.id) ? { ...t, category: null, splits: null } : t)) };
  const context = autoContext(base);
  const at = now.toISOString();
  const changed = new Map<string, Partial<Transaction>>();
  for (const t of base.transactions) if (wanted.has(t.id)) changed.set(t.id, { ...automaticFor(context, t, at), splits: null });
  return commit(base, changed, new Set(), `${found.length} transaction(s) set back to automatic.`, "category.changed", now);
}

/** Accept the suggestion shown on each row (rows without one are skipped). */
export function acceptSuggestions(doc: WorkspaceDocument, ids: readonly Id<"transaction">[], now: Date = new Date()): { doc: WorkspaceDocument; accepted: number } {
  const found = rows(doc, ids).filter((t) => t.suggestion !== null && t.splits === null && (t.category === null || t.category.source === "automatic"));
  if (found.length === 0) throw new ChangeError("None of the selected rows has a suggestion to accept.");
  const at = now.toISOString();
  const changed = new Map<string, Partial<Transaction>>();
  const unlink = new Set<string>();
  for (const t of found) {
    const s = t.suggestion as NonNullable<Transaction["suggestion"]>;
    const category = doc.categories.find((c) => c.id === s.categoryId);
    if (!category || category.hidden || directionProblem(category.group, t.amount)) continue;
    changed.set(t.id, { category: ownerAssignment(category.id, null, "", `Suggested (${s.evidence}); accepted by you`.slice(0, 300), at), suggestion: null });
    if (!LINKABLE_GROUPS.has(category.group)) unlink.add(t.id);
  }
  if (changed.size === 0) throw new ChangeError("Those suggestions can no longer be used. Choose a category instead.");
  return { doc: commit(doc, changed, unlink, `${changed.size} suggestion(s) accepted by you.`, "category.changed", now), accepted: changed.size };
}

/** Accept the automatic category on rows (so a later re-run never changes them). */
export function confirmAutomatic(doc: WorkspaceDocument, ids: readonly Id<"transaction">[], now: Date = new Date()): WorkspaceDocument {
  const found = rows(doc, ids).filter((t) => t.category?.source === "automatic" || t.category?.source === "rule");
  if (found.length === 0) throw new ChangeError("None of the selected rows has an automatic category to keep.");
  const at = now.toISOString();
  const changed = new Map<string, Partial<Transaction>>();
  for (const t of found) {
    const c = t.category as CategoryAssignment;
    changed.set(t.id, { category: { ...ownerAssignment(c.categoryId, c.beneficiaryId, c.note, `${c.evidence}; kept by you`.slice(0, 300), at) } });
  }
  return commit(doc, changed, new Set(), `${changed.size} automatic categor${changed.size === 1 ? "y" : "ies"} kept by you.`, "category.changed", now);
}

export interface SplitInput {
  readonly amount: number;
  readonly categoryId: Id<"category"> | null;
  readonly beneficiaryId?: Id<"beneficiary"> | null | undefined;
  readonly note?: string | undefined;
}

/**
 * Split one row into parts that add up exactly to it (§8.1 "allocate one
 * transaction across multiple categories"), e.g. a supermarket shop that was
 * partly groceries and partly a gift. Each part goes the same way as the row.
 * A part may be left without a category for now. A split row is not a
 * transfer, so any match it was in is undone.
 */
export function splitTransaction(doc: WorkspaceDocument, id: Id<"transaction">, parts: readonly SplitInput[], now: Date = new Date()): WorkspaceDocument {
  const [t] = rows(doc, [id]) as [Transaction];
  if (t.amount === 0) throw new ChangeError("A row of zero can't be split.");
  if (parts.length < 2) throw new ChangeError("A split needs at least two parts.");
  if (parts.length > MAX_SPLIT_PARTS) throw new ChangeError(`Split into at most ${MAX_SPLIT_PARTS} parts.`);
  let total = 0;
  const made: SplitPart[] = parts.map((p, i) => {
    if (!Number.isSafeInteger(p.amount) || p.amount === 0 || Math.sign(p.amount) !== Math.sign(t.amount)) {
      throw new ChangeError(`Part ${i + 1} must be more than zero and go the same way as the transaction.`);
    }
    total += p.amount;
    if (p.categoryId !== null) {
      const category = choosable(doc, p.categoryId);
      const problem = directionProblem(category.group, p.amount);
      if (problem) throw new ChangeError(`Part ${i + 1}: "${category.name}" can't be used here. ${problem}`);
    }
    return { id: newId("transactionPart"), amount: p.amount, categoryId: p.categoryId, beneficiaryId: checkBeneficiary(doc, p.beneficiaryId), note: checkNote(p.note) };
  });
  if (total !== t.amount) throw new ChangeError("The parts must add up exactly to the transaction.");
  const changed = new Map<string, Partial<Transaction>>([[t.id, { splits: made, category: null, suggestion: null }]]);
  return commit(doc, changed, new Set([t.id]), `A transaction was split into ${made.length} parts by you.`, "transaction.split", now);
}

/** Remove a split: the row goes back to automatic. */
export function removeSplit(doc: WorkspaceDocument, id: Id<"transaction">, now: Date = new Date()): WorkspaceDocument {
  const [t] = rows(doc, [id]) as [Transaction];
  if (t.splits === null) throw new ChangeError("That transaction isn't split.");
  return clearCategory(doc, [id], now);
}
