/**
 * Matching the two sides of transfers and card repayments between household
 * accounts (PRD §4.3, §5, §5.1, test I-4).
 *
 *  - A pair is a money-out row on one household account and a money-in row on
 *    another, in the same currency, for the same amount, with the credit
 *    dated from 3 days before to 7 days after the debit.
 *  - It is linked AUTOMATICALLY only when the evidence is strong on both
 *    sides (see evidence.ts isStrong) and it is the ONLY strong candidate for
 *    both rows. Equal-amount alternatives are never resolved automatically
 *    (§5.1). The owner is told about every automatic match, and can keep it,
 *    undo it or pick a different one.
 *  - Everything else plausible is a SUGGESTION: ambiguous pairs, weaker
 *    evidence, one payment split over two rows, and amounts in different
 *    currencies that agree within 3% at an exchange rate the owner entered.
 *  - A match the owner undid, or a suggestion they turned down, is remembered
 *    and never made or suggested again.
 *  - Matching runs again after every import, deletion, move or account
 *    change, so when a missing statement arrives later its rows are matched
 *    and every affected month refreshes. Links whose rows were deleted or
 *    moved are removed; the surviving side becomes unmatched again (§4.6).
 */
import { addDays, daysBetween } from "../dates";
import { newId, type Id } from "../ids";
import { ChangeError } from "../ledger/errors";
import { decimalToFraction, divideRounded, minorUnitExponent, type CurrencyCode } from "../money";
import { appendAudit } from "../workspace/document";
import {
  INTERNAL_TREATMENTS,
  MAX_LINK_LEGS,
  type Account,
  type DismissedMatch,
  type FxRate,
  type Link,
  type MatchEvidence,
  type Transaction,
  type Treatment,
  type WorkspaceDocument,
  TREATMENTS,
} from "../workspace/schema";
import {
  allEvidence,
  expectedIndex,
  isStrong,
  isWorthSuggesting,
  MATCH_DAYS_AFTER,
  MATCH_DAYS_BEFORE,
  pairEvidence,
  withinWindow,
  type ExpectedIndex,
  type PairEvidence,
} from "./evidence";

/** Amounts in two currencies "agree" for a suggestion when within this percentage at the owner's rate. */
export const FX_TOLERANCE_PERCENT = 3;

export type SuggestionReason = "ambiguous" | "weak" | "currency" | "split";

export const SUGGESTION_REASON_TEXT: Record<SuggestionReason, string> = {
  ambiguous: "More than one payment of the same amount could be the other side, so none was linked automatically.",
  weak: "The amount and dates agree, but the descriptions don't clearly say this is a transfer or repayment.",
  currency: "The amounts are in different currencies; they agree at an exchange rate you entered.",
  split: "The payment seems to have been made in more than one part.",
};

export interface FxComparison {
  readonly rate: FxRate;
  /** The money-out amount converted at the owner's rate, in the money-in currency (minor units). */
  readonly converted: number;
  /** Absolute difference from the money-in amount as a percentage, to 2 decimal places. */
  readonly differencePercent: string;
}

export interface Suggestion {
  readonly outIds: readonly Id<"transaction">[];
  readonly inIds: readonly Id<"transaction">[];
  readonly evidence: readonly MatchEvidence[];
  readonly reason: SuggestionReason;
  readonly fx: FxComparison | null;
}

const pairKey = (ids: readonly string[]): string => [...ids].sort().join("|");

interface Eligible {
  readonly t: Transaction;
  readonly account: Account;
}

interface Pool {
  readonly debits: readonly Eligible[];
  /** Credits by currency, sorted by date. */
  readonly credits: ReadonlyMap<CurrencyCode, readonly Eligible[]>;
  /** Credits by "currency|amount". */
  readonly creditsByAmount: ReadonlyMap<string, readonly Eligible[]>;
  readonly dismissed: ReadonlySet<string>;
  readonly expected: ExpectedIndex;
}

/**
 * Rows that may be matched: counted (not hidden duplicates), on a household
 * account, not already linked (unless in `include`), and not given a
 * spending/income-type treatment by the owner.
 */
function pool(doc: WorkspaceDocument, include: ReadonlySet<string> = new Set()): Pool {
  const accounts = new Map(doc.accounts.filter((a) => a.inHousehold).map((a) => [a.id as string, a]));
  const linked = new Set<string>();
  for (const l of doc.links) for (const id of [...l.outIds, ...l.inIds]) if (!include.has(id)) linked.add(id);
  const debits: Eligible[] = [];
  const credits = new Map<CurrencyCode, Eligible[]>();
  const creditsByAmount = new Map<string, Eligible[]>();
  for (const t of doc.transactions) {
    if (t.duplicateOf !== null || t.accountId === null || t.amount === 0 || linked.has(t.id)) continue;
    if (t.treatment !== null && !INTERNAL_TREATMENTS.includes(t.treatment)) continue;
    const account = accounts.get(t.accountId);
    if (!account) continue;
    const e = { t, account };
    if (t.amount < 0) {
      debits.push(e);
      continue;
    }
    const list = credits.get(t.currency);
    if (list) list.push(e);
    else credits.set(t.currency, [e]);
    const key = `${t.currency}|${t.amount}`;
    const same = creditsByAmount.get(key);
    if (same) same.push(e);
    else creditsByAmount.set(key, [e]);
  }
  for (const list of credits.values()) list.sort((a, b) => (a.t.date < b.t.date ? -1 : a.t.date > b.t.date ? 1 : 0));
  debits.sort((a, b) => (a.t.date < b.t.date ? -1 : a.t.date > b.t.date ? 1 : a.t.id < b.t.id ? -1 : 1));
  return { debits, credits, creditsByAmount, dismissed: new Set(doc.dismissedMatches.map((d) => d.ids.join("|"))), expected: expectedIndex(doc) };
}

interface Pair {
  readonly out: Eligible;
  readonly into: Eligible;
  readonly evidence: PairEvidence;
}

/** Same-currency, same-amount pairs inside the date window (dismissed pairs left out). */
function samePairs(p: Pool): Pair[] {
  const pairs: Pair[] = [];
  for (const out of p.debits) {
    for (const into of p.creditsByAmount.get(`${out.t.currency}|${-out.t.amount}`) ?? []) {
      if (into.account.id === out.account.id || !withinWindow(out.t.date, into.t.date)) continue;
      if (p.dismissed.has(pairKey([out.t.id, into.t.id]))) continue;
      pairs.push({ out, into, evidence: pairEvidence(p.expected, out.t, out.account, into.t, into.account) });
    }
  }
  return pairs;
}

function countBy(pairs: readonly Pair[], key: (p: Pair) => string): Map<string, number> {
  const counts = new Map<string, number>();
  for (const p of pairs) counts.set(key(p), (counts.get(key(p)) ?? 0) + 1);
  return counts;
}

/** The pairs that would be linked automatically now: strong, and the only strong candidate for both rows. */
export function automaticPairs(doc: WorkspaceDocument): { outId: Id<"transaction">; inId: Id<"transaction">; evidence: MatchEvidence[] }[] {
  const strong = samePairs(pool(doc)).filter((p) => isStrong(p.evidence));
  const outs = countBy(strong, (p) => p.out.t.id);
  const ins = countBy(strong, (p) => p.into.t.id);
  return strong
    .filter((p) => outs.get(p.out.t.id) === 1 && ins.get(p.into.t.id) === 1)
    .map((p) => ({ outId: p.out.t.id, inId: p.into.t.id, evidence: allEvidence(p.evidence) }));
}

// ── Exchange rates ──────────────────────────────────────────────────────────

/**
 * The owner's rate for converting `from` into `to` nearest to `date` (a dated
 * rate on the nearest day wins; an undated rate is used when no dated one
 * exists). A rate entered the other way round is inverted exactly.
 */
export function rateFor(doc: Pick<WorkspaceDocument, "fxRates">, from: CurrencyCode, to: CurrencyCode, date: string): { rate: FxRate; inverted: boolean } | null {
  let best: { rate: FxRate; inverted: boolean; distance: number } | null = null;
  for (const rate of doc.fxRates) {
    const inverted = rate.from === to && rate.to === from;
    if (!inverted && !(rate.from === from && rate.to === to)) continue;
    const distance = rate.date ? Math.abs(daysBetween(rate.date, date as never)) : Number.MAX_SAFE_INTEGER;
    if (!best || distance < best.distance) best = { rate, inverted, distance };
  }
  return best ? { rate: best.rate, inverted: best.inverted } : null;
}

/** Convert a magnitude in minor units at the owner's rate (exact fractions, half-even rounding); an inverted rate divides. */
export function convertAtRate(minor: number, from: CurrencyCode, to: CurrencyCode, rate: { rate: FxRate; inverted: boolean }): number {
  const { numerator, denominator } = decimalToFraction(rate.rate.rate);
  const [num, den] = rate.inverted ? [denominator, numerator] : [numerator, denominator];
  const fromScale = 10n ** BigInt(minorUnitExponent(from));
  const toScale = 10n ** BigInt(minorUnitExponent(to));
  return Number(divideRounded(BigInt(minor) * num * toScale, den * fromScale, "half-even"));
}

function percentDifference(a: number, b: number): { exceeds: boolean; text: string } {
  const diff = Math.abs(a - b);
  const hundredths = b === 0 ? Number.MAX_SAFE_INTEGER : Math.round((diff * 10_000) / b);
  return { exceeds: diff * 100 > FX_TOLERANCE_PERCENT * b, text: (hundredths / 100).toFixed(2) };
}

// ── Suggestions ─────────────────────────────────────────────────────────────

/** Plausible matches the app did not make automatically, newest first, for the owner to link or dismiss. */
export function matchSuggestions(doc: WorkspaceDocument): Suggestion[] {
  const p = pool(doc);
  const pairs = samePairs(p);
  const strong = pairs.filter((x) => isStrong(x.evidence));
  const outs = countBy(strong, (x) => x.out.t.id);
  const ins = countBy(strong, (x) => x.into.t.id);
  const suggestions: Suggestion[] = [];
  const used = new Set<string>();
  for (const x of pairs) {
    const isAuto = isStrong(x.evidence) && outs.get(x.out.t.id) === 1 && ins.get(x.into.t.id) === 1;
    if (isAuto || !isWorthSuggesting(x.evidence)) continue;
    const reason: SuggestionReason = isStrong(x.evidence) ? "ambiguous" : "weak";
    suggestions.push({ outIds: [x.out.t.id], inIds: [x.into.t.id], evidence: allEvidence(x.evidence), reason, fx: null });
    used.add(x.out.t.id);
    used.add(x.into.t.id);
  }
  const auto = new Set(automaticPairs(doc).flatMap((a) => [a.outId, a.inId]));
  for (const id of auto) used.add(id);

  // One payment in two parts (e.g. a card paid off with two transfers that week).
  for (const [, credits] of p.credits) {
    for (const into of credits) {
      if (used.has(into.t.id)) continue;
      const parts = p.debits.filter(
        (d) => !used.has(d.t.id) && d.t.currency === into.t.currency && -d.t.amount < into.t.amount && d.account.id !== into.account.id && withinWindow(d.t.date, into.t.date),
      );
      const withEvidence = parts
        .map((d) => ({ d, e: pairEvidence(p.expected, d.t, d.account, into.t, into.account) }))
        .filter((x) => x.e.outSide.length > 0);
      let found: Suggestion | null = null;
      for (let i = 0; i < withEvidence.length && !found; i++) {
        for (let j = i + 1; j < withEvidence.length && !found; j++) {
          const a = withEvidence[i];
          const b = withEvidence[j];
          if (!a || !b || -(a.d.t.amount + b.d.t.amount) !== into.t.amount) continue;
          const ids = [a.d.t.id, b.d.t.id, into.t.id];
          if (p.dismissed.has(pairKey(ids))) continue;
          const evidence = [...new Set<MatchEvidence>([...allEvidence(a.e), ...allEvidence(b.e)])];
          found = { outIds: [a.d.t.id, b.d.t.id], inIds: [into.t.id], evidence, reason: "split", fx: null };
        }
      }
      if (found) {
        suggestions.push(found);
        for (const id of [...found.outIds, ...found.inIds]) used.add(id);
      }
    }
  }

  // Different currencies, at a rate the owner entered.
  if (doc.fxRates.length > 0) {
    for (const out of p.debits) {
      if (used.has(out.t.id)) continue;
      for (const [currency, credits] of p.credits) {
        if (currency === out.t.currency) continue;
        const rate = rateFor(doc, out.t.currency, currency, out.t.date);
        if (!rate) continue;
        const converted = convertAtRate(-out.t.amount, out.t.currency, currency, rate);
        const from = addDays(out.t.date, -MATCH_DAYS_BEFORE);
        const to = addDays(out.t.date, MATCH_DAYS_AFTER);
        for (const into of credits) {
          if (into.t.date < from) continue;
          if (into.t.date > to) break;
          if (used.has(into.t.id) || into.account.id === out.account.id || p.dismissed.has(pairKey([out.t.id, into.t.id]))) continue;
          const diff = percentDifference(converted, into.t.amount);
          if (diff.exceeds) continue;
          const e = pairEvidence(p.expected, out.t, out.account, into.t, into.account);
          if (!isWorthSuggesting(e)) continue;
          suggestions.push({ outIds: [out.t.id], inIds: [into.t.id], evidence: [...allEvidence(e), "exchange-rate"], reason: "currency", fx: { rate: rate.rate, converted, differencePercent: diff.text } });
          used.add(out.t.id);
          used.add(into.t.id);
          break;
        }
        if (used.has(out.t.id)) break;
      }
    }
  }
  const dateOf = (s: Suggestion) => doc.transactions.find((t) => t.id === s.outIds[0])?.date ?? "";
  return suggestions.sort((a, b) => (dateOf(a) < dateOf(b) ? 1 : dateOf(a) > dateOf(b) ? -1 : 0));
}

/**
 * Other rows that could be the other side of a link's rows, for "choose a
 * different match": same amount and currency, inside the date window, on a
 * different household account, not linked elsewhere.
 */
export function alternativesFor(doc: WorkspaceDocument, linkId: Id<"link">): Suggestion[] {
  const link = doc.links.find((l) => l.id === linkId);
  if (!link || link.outIds.length !== 1 || link.inIds.length !== 1) return [];
  const p = pool(doc, new Set([...link.outIds, ...link.inIds]));
  const out = p.debits.find((d) => d.t.id === link.outIds[0]);
  const into = [...p.credits.values()].flat().find((c) => c.t.id === link.inIds[0]);
  if (!out || !into) return [];
  const result: Suggestion[] = [];
  for (const c of p.creditsByAmount.get(`${out.t.currency}|${-out.t.amount}`) ?? []) {
    if (c.t.id === into.t.id || c.account.id === out.account.id || !withinWindow(out.t.date, c.t.date)) continue;
    result.push({ outIds: [out.t.id], inIds: [c.t.id], evidence: allEvidence(pairEvidence(p.expected, out.t, out.account, c.t, c.account)), reason: "ambiguous", fx: null });
  }
  for (const d of p.debits) {
    if (d.t.id === out.t.id || d.t.currency !== into.t.currency || -d.t.amount !== into.t.amount || d.account.id === into.account.id || !withinWindow(d.t.date, into.t.date)) continue;
    result.push({ outIds: [d.t.id], inIds: [into.t.id], evidence: allEvidence(pairEvidence(p.expected, d.t, d.account, into.t, into.account)), reason: "ambiguous", fx: null });
  }
  return result;
}

// ── Keeping links valid, and automatic matching ─────────────────────────────

/** Why a link can no longer stand, or null if it is valid in `doc`. */
function linkProblem(link: Link, byId: ReadonlyMap<string, Transaction>, household: ReadonlySet<string>): string | null {
  const outs = link.outIds.map((id) => byId.get(id));
  const ins = link.inIds.map((id) => byId.get(id));
  const all = [...outs, ...ins];
  if (all.some((t) => !t)) return "deleted";
  const legs = all as Transaction[];
  if (legs.some((t) => t.duplicateOf !== null || t.accountId === null || !household.has(t.accountId))) return "moved";
  if (legs.some((t) => t.treatment !== null && !INTERNAL_TREATMENTS.includes(t.treatment))) return "reclassified";
  if ((outs as Transaction[]).some((t) => t.amount >= 0) || (ins as Transaction[]).some((t) => t.amount <= 0)) return "moved";
  const outAccounts = new Set((outs as Transaction[]).map((t) => t.accountId));
  if ((ins as Transaction[]).some((t) => outAccounts.has(t.accountId))) return "moved";
  const currencies = new Set(legs.map((t) => t.currency));
  if (currencies.size === 1) {
    const out = (outs as Transaction[]).reduce((s, t) => s - t.amount, 0);
    const into = (ins as Transaction[]).reduce((s, t) => s + t.amount, 0);
    if (out !== into) return "moved";
  }
  return null;
}

export interface RefreshResult {
  readonly doc: WorkspaceDocument;
  /** Links made automatically by this refresh (to tell the owner). */
  readonly made: readonly Link[];
  /** Links removed because a side was deleted, moved, hidden as a duplicate or reclassified. */
  readonly removed: number;
}

/** Remove links that no longer stand, then make every new automatic match. Audited; no amounts in the audit text. */
export function refreshMatches(doc: WorkspaceDocument, now: Date = new Date()): RefreshResult {
  const byId = new Map(doc.transactions.map((t) => [t.id as string, t]));
  const household = new Set<string>(doc.accounts.filter((a) => a.inHousehold).map((a) => a.id));
  const kept = doc.links.filter((l) => linkProblem(l, byId, household) === null);
  const removed = doc.links.length - kept.length;
  let next: WorkspaceDocument = removed ? { ...doc, links: kept } : doc;
  const at = now.toISOString();
  const made: Link[] = automaticPairs(next).map((p) => ({
    id: newId("link"),
    outIds: [p.outId],
    inIds: [p.inId],
    origin: "automatic",
    confirmed: false,
    evidence: p.evidence,
    createdAt: at,
  }));
  if (made.length) next = { ...next, links: [...next.links, ...made] };
  if (removed) next = appendAudit(next, "match.unlinked", `${removed} match(es) removed because a side was deleted, moved or reclassified; the other side is unmatched again.`, now);
  if (made.length) next = appendAudit(next, "match.linked", `${made.length} payment(s) matched automatically between your accounts.`, now);
  return { doc: next, made, removed };
}

// ── Owner actions ───────────────────────────────────────────────────────────

/** Link rows by hand: at least one money-out and one money-in row, on different household accounts. */
export function linkTransactions(doc: WorkspaceDocument, ids: readonly Id<"transaction">[], now: Date = new Date()): { doc: WorkspaceDocument; link: Link } {
  const unique = [...new Set(ids)];
  if (unique.length < 2) throw new ChangeError("Choose the money-out row and the money-in row that are the two sides of the same payment.");
  if (unique.length > MAX_LINK_LEGS) throw new ChangeError(`Choose up to ${MAX_LINK_LEGS} rows for one match.`);
  const rows = unique.map((id) => doc.transactions.find((t) => t.id === id));
  if (rows.some((t) => !t)) throw new ChangeError("Some chosen transactions are no longer in this workspace.");
  const legs = rows as Transaction[];
  if (legs.some((t) => t.duplicateOf !== null)) throw new ChangeError("One of the rows is already counted from another statement. Choose the row that counts.");
  const accounts = new Map(doc.accounts.map((a) => [a.id as string, a]));
  if (legs.some((t) => t.accountId === null)) throw new ChangeError("Choose an account for the statement first.");
  if (legs.some((t) => !accounts.get(t.accountId as string)?.inHousehold)) {
    throw new ChangeError("Matches are only between accounts inside the household. A payment to an account outside the household is money leaving the household.");
  }
  const linked = new Set(doc.links.flatMap((l) => [...l.outIds, ...l.inIds]));
  if (legs.some((t) => linked.has(t.id))) throw new ChangeError("One of the rows is already matched. Undo that match first.");
  const outs = legs.filter((t) => t.amount < 0);
  const ins = legs.filter((t) => t.amount > 0);
  if (outs.length === 0 || ins.length === 0 || outs.length + ins.length !== legs.length) {
    throw new ChangeError("A match needs money leaving one account and arriving in another: choose at least one Money out row and one Money in row.");
  }
  const outAccounts = new Set(outs.map((t) => t.accountId));
  if (ins.some((t) => outAccounts.has(t.accountId))) throw new ChangeError("Money can't move from an account to itself. Choose rows from two different accounts.");
  const currencies = new Set(legs.map((t) => t.currency));
  if (currencies.size === 1) {
    const out = outs.reduce((s, t) => s - t.amount, 0);
    const into = ins.reduce((s, t) => s + t.amount, 0);
    if (out !== into) throw new ChangeError("The money out and money in don't total the same. Choose every part of the payment on both sides.");
  } else if (new Set(outs.map((t) => t.currency)).size !== 1 || new Set(ins.map((t) => t.currency)).size !== 1) {
    throw new ChangeError("Across currencies, each side of a match must be in one currency.");
  }
  if (legs.some((t) => t.treatment !== null && !INTERNAL_TREATMENTS.includes(t.treatment))) {
    throw new ChangeError("One of the rows is set as spending or income. Change it back to automatic first if it is really a transfer.");
  }
  const expected = expectedIndex(doc);
  const evidence = new Set<MatchEvidence>(["owner"]);
  for (const o of outs) {
    for (const i of ins) {
      const from = accounts.get(o.accountId as string) as Account;
      const to = accounts.get(i.accountId as string) as Account;
      for (const e of allEvidence(pairEvidence(expected, o, from, i, to))) if (e !== "amount-and-dates" || currencies.size === 1) evidence.add(e);
    }
  }
  if (currencies.size > 1) {
    // Only when a rate the owner entered brings the two totals within the tolerance.
    const outTotal = outs.reduce((s, t) => s - t.amount, 0);
    const inTotal = ins.reduce((s, t) => s + t.amount, 0);
    const first = outs[0] as Transaction;
    const into = ins[0] as Transaction;
    const rate = rateFor(doc, first.currency, into.currency, first.date);
    if (rate && !percentDifference(convertAtRate(outTotal, first.currency, into.currency, rate), inTotal).exceeds) evidence.add("exchange-rate");
  }
  const link: Link = {
    id: newId("link"),
    outIds: outs.map((t) => t.id),
    inIds: ins.map((t) => t.id),
    origin: "owner",
    confirmed: true,
    evidence: [...evidence],
    createdAt: now.toISOString(),
  };
  const next: WorkspaceDocument = {
    ...doc,
    links: [...doc.links, link],
    // Linking by hand overrides an earlier "not a match" for these rows.
    dismissedMatches: doc.dismissedMatches.filter((d) => !d.ids.every((x) => unique.includes(x))),
  };
  return { doc: appendAudit(next, "match.linked", `${unique.length} transactions matched by you.`, now), link };
}

function dismiss(doc: WorkspaceDocument, groups: readonly (readonly Id<"transaction">[])[], at: string): DismissedMatch[] {
  const existing = new Set(doc.dismissedMatches.map((d) => d.ids.join("|")));
  const added: DismissedMatch[] = [];
  for (const g of groups) {
    const ids = [...g].sort() as Id<"transaction">[];
    const key = ids.join("|");
    if (existing.has(key)) continue;
    existing.add(key);
    added.push({ ids, at });
  }
  return [...doc.dismissedMatches, ...added];
}

/** Every money-out × money-in pair of a link, plus the whole group: what "never again" remembers. */
function linkGroups(link: Pick<Link, "outIds" | "inIds">): Id<"transaction">[][] {
  const groups: Id<"transaction">[][] = [];
  for (const o of link.outIds) for (const i of link.inIds) groups.push([o, i]);
  if (link.outIds.length + link.inIds.length > 2) groups.push([...link.outIds, ...link.inIds]);
  return groups;
}

/** Undo a match. The pairing is remembered so it isn't made again automatically. */
export function unlinkMatch(doc: WorkspaceDocument, linkId: Id<"link">, now: Date = new Date()): WorkspaceDocument {
  const link = doc.links.find((l) => l.id === linkId);
  if (!link) throw new ChangeError("That match is no longer in this workspace.");
  const next: WorkspaceDocument = { ...doc, links: doc.links.filter((l) => l.id !== linkId), dismissedMatches: dismiss(doc, linkGroups(link), now.toISOString()) };
  return appendAudit(next, "match.unlinked", "A match was undone by you; it won't be made again automatically.", now);
}

/** Replace a match with a different pairing chosen by the owner ("relink"). */
export function relinkMatch(doc: WorkspaceDocument, linkId: Id<"link">, ids: readonly Id<"transaction">[], now: Date = new Date()): { doc: WorkspaceDocument; link: Link } {
  return linkTransactions(unlinkMatch(doc, linkId, now), ids, now);
}

/** Keep automatic matches as they are ("go ahead"). */
export function confirmMatches(doc: WorkspaceDocument, linkIds: readonly Id<"link">[], now: Date = new Date()): WorkspaceDocument {
  const wanted = new Set<string>(linkIds);
  const found = doc.links.filter((l) => wanted.has(l.id));
  if (found.length !== wanted.size) throw new ChangeError("Some of those matches are no longer in this workspace.");
  const changing = found.filter((l) => !l.confirmed);
  if (changing.length === 0) return doc;
  const next: WorkspaceDocument = { ...doc, links: doc.links.map((l) => (wanted.has(l.id) ? { ...l, confirmed: true } : l)) };
  return appendAudit(next, "match.confirmed", `${changing.length} automatic match(es) kept by you.`, now);
}

/** Turn down a suggestion so it isn't suggested again. */
export function dismissSuggestion(doc: WorkspaceDocument, suggestion: Pick<Suggestion, "outIds" | "inIds">, now: Date = new Date()): WorkspaceDocument {
  const ids = [...suggestion.outIds, ...suggestion.inIds];
  if (ids.length < 2 || ids.some((id) => !doc.transactions.some((t) => t.id === id))) throw new ChangeError("That suggestion is no longer available.");
  const groups = suggestion.outIds.length + suggestion.inIds.length > 2 ? [ids] : linkGroups(suggestion);
  return appendAudit({ ...doc, dismissedMatches: dismiss(doc, groups, now.toISOString()) }, "match.dismissed", "A suggested match was turned down by you.", now);
}

/** Forget every turned-down suggestion and undone match, so they can be suggested again. */
export function clearDismissedMatches(doc: WorkspaceDocument, now: Date = new Date()): WorkspaceDocument {
  if (doc.dismissedMatches.length === 0) return doc;
  return appendAudit({ ...doc, dismissedMatches: [] }, "match.dismissed", `${doc.dismissedMatches.length} turned-down suggestion(s) forgotten; they can be suggested again.`, now);
}

/**
 * Set how transactions count, or back to automatic (null). Choosing a
 * spending- or income-type treatment for a matched row undoes its match (the
 * owner has said it isn't a transfer) and remembers that.
 */
export function setTreatment(doc: WorkspaceDocument, ids: readonly Id<"transaction">[], treatment: Treatment | null, now: Date = new Date()): WorkspaceDocument {
  if (ids.length === 0) throw new ChangeError("Select the transactions to change.");
  if (treatment !== null && !TREATMENTS.includes(treatment)) throw new ChangeError("Choose how the transactions count.");
  const wanted = new Set<string>(ids);
  const found = doc.transactions.filter((t) => wanted.has(t.id));
  if (found.length !== wanted.size) throw new ChangeError("Some selected transactions are no longer in this workspace.");
  const changing = found.filter((t) => t.treatment !== treatment);
  if (changing.length === 0) return doc;
  let next: WorkspaceDocument = { ...doc, transactions: doc.transactions.map((t) => (wanted.has(t.id) ? { ...t, treatment } : t)) };
  let undone = 0;
  if (treatment !== null && !INTERNAL_TREATMENTS.includes(treatment)) {
    const affected = next.links.filter((l) => [...l.outIds, ...l.inIds].some((id) => wanted.has(id)));
    for (const l of affected) next = { ...next, links: next.links.filter((x) => x.id !== l.id), dismissedMatches: dismiss(next, linkGroups(l), now.toISOString()) };
    undone = affected.length;
  }
  const what = treatment === null ? "set back to automatic" : `set as ${treatment}`;
  const extra = undone ? ` ${undone} match(es) undone.` : "";
  return appendAudit(next, "treatment.changed", `${changing.length} transaction(s) ${what}.${extra}`, now);
}
