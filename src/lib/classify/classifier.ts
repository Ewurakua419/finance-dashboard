/**
 * The built-in, offline classifier (PRD §6.2, §6.4). It reads one row's
 * description, type code, direction and account type, and says which
 * built-in category it most likely belongs to, how sure it is, and why, in
 * plain words. It never sees amounts beyond their sign, never learns from the
 * network, and is versioned: a stored automatic category records the version
 * that made it, and re-running a newer version is an explicit, previewed
 * owner action.
 *
 * How it decides:
 *  1. Every dictionary alias that occurs as whole consecutive words is found.
 *     A match inside a longer one is dropped ("TESCO" inside "TESCO MOBILE").
 *  2. A money-transfer or mobile-money service, or a bank or lender, means
 *     no purpose: those say how money moved, not why.
 *  3. One category left: that category. Several different ones: the longest
 *     is offered as a suggestion only, never applied automatically.
 *  4. Money coming back from a payee you normally pay (a credit from TESCO)
 *     is only ever a suggestion: it may be a refund, or wages from that firm.
 *  5. Without a dictionary match: cash machine withdrawals, the bank's own
 *     interest and fee lines, and council direct debits, by their words.
 */
import { BUILT_IN_CATEGORIES, directionProblem } from "../categories/taxonomy";
import type { AccountFamily } from "../reconcile/evidence";
import { hasTransferWords } from "../reconcile/evidence";
import type { CategoryGroup } from "../workspace/schema";
import { PAYEES, SERVICES, type Confidence, type PayeeEntry, type ServiceEntry } from "./dictionary";
import { channelOf, payeeWords, words, type Channel } from "./normalise";

/** Goes up whenever the dictionary or the rules below change what they decide. */
export const CLASSIFIER_VERSION = 1;

export interface ClassifierInput {
  readonly description: string;
  readonly typeCode: string | null;
  /** Negative = money out. Only the sign is used. */
  readonly amount: number;
  readonly family: AccountFamily;
}

export type ClassifierResult =
  | { readonly kind: "category"; readonly key: string; readonly confidence: Confidence; readonly evidence: string }
  | { readonly kind: "channel-only"; readonly service: ServiceEntry; readonly evidence: string }
  | { readonly kind: "none" };

const GROUP_OF = new Map<string, CategoryGroup>(BUILT_IN_CATEGORIES.map((c) => [c.key, c.group]));
const NAME_OF = new Map<string, string>(BUILT_IN_CATEGORIES.map((c) => [c.key, c.name]));

/** The group of a built-in key; throws for unknown keys (a dictionary mistake, caught by the tests). */
export function groupOfKey(key: string): CategoryGroup {
  const group = GROUP_OF.get(key);
  if (!group) throw new Error(`unknown built-in category "${key}"`);
  return group;
}

type Target = { readonly payee: PayeeEntry } | { readonly service: ServiceEntry };

interface Alias {
  readonly words: readonly string[];
  readonly text: string;
  readonly target: Target;
}

interface Found {
  readonly alias: Alias;
  readonly start: number;
  readonly end: number;
}

/** Aliases by their first word, built once. */
const INDEX: ReadonlyMap<string, readonly Alias[]> = (() => {
  const map = new Map<string, Alias[]>();
  const add = (text: string, target: Target) => {
    const list = words(text);
    const first = list[0];
    if (!first) return;
    const alias: Alias = { words: list, text: list.join(" "), target };
    const existing = map.get(first);
    if (existing) existing.push(alias);
    else map.set(first, [alias]);
  };
  for (const payee of PAYEES) for (const a of payee.aliases) add(a, { payee });
  for (const service of SERVICES) for (const a of service.aliases) add(a, { service });
  return map;
})();

/** Every alias in `list`, minus those inside a longer match. */
export function findAliases(list: readonly string[]): Found[] {
  const found: Found[] = [];
  list.forEach((w, i) => {
    for (const alias of INDEX.get(w) ?? []) {
      if (i + alias.words.length > list.length) continue;
      if (alias.words.every((x, j) => list[i + j] === x)) found.push({ alias, start: i, end: i + alias.words.length });
    }
  });
  return found.filter((f) => !found.some((g) => g !== f && g.start <= f.start && g.end >= f.end && g.end - g.start > f.end - f.start));
}

const CHANNEL_TEXT: Record<Exclude<Channel, null>, string> = {
  "direct-debit": "paid by direct debit",
  "standing-order": "paid by standing order",
  card: "paid by card",
  transfer: "sent as a bank transfer",
  credit: "received as a bank credit",
  "cash-machine": "taken at a cash machine",
};

const withChannel = (text: string, channel: Channel): string => (channel ? `${text}, ${CHANNEL_TEXT[channel]}` : text);

/** Words a bank uses for its own interest and fee lines. A row made only of these is the bank's own charge. */
const FEE_LINE_WORDS = new Set([
  "INTEREST", "FEE", "FEES", "CHARGE", "CHARGES", "CHARGED", "OVERDRAFT", "ARRANGED", "UNARRANGED", "ACCOUNT", "MONTHLY", "LATE", "PAYMENT",
  "OVERLIMIT", "OVER", "LIMIT", "DAILY", "USAGE", "CASH", "PURCHASE", "PURCHASES", "NON", "STERLING", "TRANSACTION", "FOREIGN", "ANNUAL",
  "SERVICE", "DEBIT", "PAID", "ON", "BALANCE", "TRANSFER", "ADVANCE", "RETURNED", "UNPAID", "ITEM", "ITEMS", "PLAN", "PACKAGED", "MAINTENANCE",
  "COMMISSION", "SMS", "ALERT", "ALERTS", "CARD", "REPLACEMENT", "STATEMENT", "COPY", "BANK", "TO", "OF", "FOR", "THE", "AND", "PERIOD",
]);
const INTEREST_IN_WORDS = new Set(["INTEREST", "GROSS", "NET", "CREDIT", "PAID", "EARNED", "BONUS", "AER", "ON", "SAVINGS", "BALANCE", "MONTHLY", "ANNUAL", "TO", "OF", "THE", "ACCOUNT", "CREDITED"]);
const FEE_WORDS = new Set(["INTEREST", "FEE", "FEES", "CHARGE", "CHARGES", "CHARGED", "OVERLIMIT", "COMMISSION"]);

function patternResult(input: ClassifierInput, list: readonly string[], payee: readonly string[], channel: Channel): ClassifierResult {
  const out = input.amount < 0;
  if (out && channel === "cash-machine") {
    return { kind: "category", key: "cash-withdrawal", confidence: "high", evidence: input.family === "card" ? "Cash taken on the card at a cash machine" : "A cash machine withdrawal" };
  }
  if (out && list.some((w) => FEE_WORDS.has(w)) && !hasTransferWords(input.description)) {
    const bankLine = input.family === "card" || input.family === "loan" || payee.every((w) => FEE_LINE_WORDS.has(w));
    return {
      kind: "category",
      key: "interest-charges",
      confidence: bankLine ? "high" : "suggest",
      evidence: bankLine ? "The bank's own interest or fee line" : "Mentions a fee or charge; check it is the bank's own",
    };
  }
  if (!out && list.includes("INTEREST") && input.family !== "card" && input.family !== "loan") {
    const own = payee.every((w) => INTEREST_IN_WORDS.has(w));
    return { kind: "category", key: "interest-dividends", confidence: own ? "high" : "suggest", evidence: own ? "Interest paid by the bank" : "Mentions interest" };
  }
  if (out && (list.includes("COUNCIL") || list.includes("BOROUGH")) && (channel === "direct-debit" || channel === "standing-order")) {
    return { kind: "category", key: "council-tax", confidence: "suggest", evidence: withChannel("A council", channel) };
  }
  return { kind: "none" };
}

/** Classify one row. Pure and deterministic. */
export function classifyRow(input: ClassifierInput): ClassifierResult {
  if (input.amount === 0) return { kind: "none" };
  const list = words(input.description);
  const payee = payeeWords(input.description);
  const channel = channelOf(input.description, input.typeCode);
  const found = findAliases(list);
  const blocking = found.find((f) => "service" in f.alias.target && f.alias.target.service.kind !== "payment-intermediary");
  if (blocking && "service" in blocking.alias.target) {
    const service = blocking.alias.target.service;
    const what =
      service.kind === "bank-or-lender"
        ? `A payment involving ${service.name}: it could be a card or loan repayment, a transfer to your own account, or something else`
        : `Sent or received through ${service.name}: a ${service.kind === "mobile-money" ? "mobile money" : "money transfer"} service says how the money moved, not what it was for`;
    return { kind: "channel-only", service, evidence: what };
  }
  const via = found.find((f) => "service" in f.alias.target);
  const viaText = via && "service" in via.alias.target ? ` through ${via.alias.target.service.name}` : "";
  const out = input.amount < 0;
  const candidates: { found: Found; payee: PayeeEntry; confidence: Confidence }[] = [];
  for (const f of found) {
    if (!("payee" in f.alias.target)) continue;
    const entry = f.alias.target.payee;
    const sameWay = (entry.direction === "out") === out;
    if (sameWay) {
      candidates.push({ found: f, payee: entry, confidence: entry.confidence });
    } else if (entry.direction === "out" && directionProblem(groupOfKey(entry.key), input.amount) === null) {
      // Money back from a payee you normally pay: a refund, or something else from them. Never automatic.
      candidates.push({ found: f, payee: entry, confidence: "suggest" });
    }
  }
  if (candidates.length === 0) return patternResult(input, list, payee, channel);
  const keys = new Set(candidates.map((c) => c.payee.key));
  const best = [...candidates].sort(
    (a, b) => b.found.end - b.found.start - (a.found.end - a.found.start) || b.found.alias.text.length - a.found.alias.text.length || (a.confidence === "high" ? -1 : 1),
  )[0] as (typeof candidates)[number];
  const sameWay = (best.payee.direction === "out") === out;
  if (keys.size > 1) {
    const names = [...keys].map((k) => NAME_OF.get(k) ?? k);
    return {
      kind: "category",
      key: best.payee.key,
      confidence: "suggest",
      evidence: `Matched "${best.found.alias.text}"${viaText}, but the description also fits ${names.filter((n) => n !== NAME_OF.get(best.payee.key)).join(", ")}`,
    };
  }
  const confidence = candidates.some((c) => c.confidence === "high") && sameWay ? "high" : "suggest";
  const base = `Matched "${best.found.alias.text}"${viaText}`;
  const evidence = sameWay ? withChannel(base, channel) : `${base}, but the money came in: perhaps a refund, or a payment from them`;
  return { kind: "category", key: best.payee.key, confidence, evidence };
}
