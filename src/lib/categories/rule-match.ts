/**
 * Which rule applies to a row (PRD §6.3, §6.5). A rule matches when its payee
 * words occur in the description as whole consecutive words, and every
 * narrowing it has (direction, account, type code, reference word) agrees.
 * There are no free patterns, so a rule can't match inside a word ("EE" never
 * matches "FEES") and can't be made to match everything.
 *
 * When several rules match, the most specific wins: more payee words first,
 * then each narrowing, then the most recently edited, then the identifier, so
 * the outcome never depends on the order rules were stored in.
 */
import { containsPhrase, words } from "../classify/normalise";
import type { Rule, RuleMatch } from "../workspace/schema";

export interface RuleRow {
  readonly description: string;
  readonly typeCode: string | null;
  readonly reference: string | null;
  readonly amount: number;
  readonly accountId: string | null;
}

export function ruleMatches(m: RuleMatch, t: RuleRow): boolean {
  if (t.amount === 0) return false;
  if (m.direction === "in" && t.amount < 0) return false;
  if (m.direction === "out" && t.amount > 0) return false;
  if (m.accountId !== null && t.accountId !== m.accountId) return false;
  const list = words(t.description);
  if (!containsPhrase(list, m.payee.split(" "))) return false;
  if (m.typeCode !== null && words(t.typeCode ?? "").join(" ") !== words(m.typeCode).join(" ")) return false;
  if (m.reference !== null) {
    const wanted = words(m.reference);
    if (!containsPhrase(words(t.reference ?? ""), wanted) && !containsPhrase(list, wanted)) return false;
  }
  return true;
}

/** Higher is more specific. */
export function specificity(m: RuleMatch): number {
  return m.payee.split(" ").length * 100 + (m.reference !== null ? 8 : 0) + (m.typeCode !== null ? 4 : 0) + (m.accountId !== null ? 2 : 0) + (m.direction !== "any" ? 1 : 0);
}

/** Order rules from most to least specific (deterministic). */
export function compareRules(a: Rule, b: Rule): number {
  return (
    specificity(b.match) - specificity(a.match) ||
    b.match.payee.length - a.match.payee.length ||
    (a.updatedAt < b.updatedAt ? 1 : a.updatedAt > b.updatedAt ? -1 : 0) ||
    (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
  );
}

/** The rule that applies to `t` among `rules` (already filtered for enabled / future as needed), or null. */
export function bestRule(rules: readonly Rule[], t: RuleRow): Rule | null {
  let best: Rule | null = null;
  for (const r of rules) if (ruleMatches(r.match, t) && (best === null || compareRules(r, best) < 0)) best = r;
  return best;
}

/** Plain-English description of what a rule matches, e.g. 'money out containing "SOUTH EAST WATER"'. */
export function describeMatch(m: RuleMatch, accountName: string | null): string {
  const way = m.direction === "in" ? "Money in" : m.direction === "out" ? "Money out" : "Money in or out";
  const parts = [`${way} with "${m.payee}" in the description`];
  if (accountName) parts.push(`on ${accountName}`);
  if (m.typeCode) parts.push(`with type ${m.typeCode}`);
  if (m.reference) parts.push(`mentioning "${m.reference}"`);
  return parts.join(", ");
}
