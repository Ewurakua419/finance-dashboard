/**
 * Evidence that two transactions are the two sides of one movement between
 * household accounts (PRD §5: "amount, currency, dates/timing window,
 * payee/reference, direction, account identity and other evidence"), and the
 * word cues used to treat a single row (purchase, fee, cash, refund, payment).
 *
 * Every rule here is deterministic and uses only data already in the
 * workspace: descriptions, references, account types, last four digits,
 * nicknames, providers and expected card repayments. Nothing is guessed from
 * a payee's name alone, and an amount on its own is never enough to treat an
 * ordinary payment as a transfer.
 */
import { addDays, daysBetween, type LocalDate } from "../dates";
import type { Account, AccountType, MatchEvidence, Statement, Transaction, WorkspaceDocument } from "../workspace/schema";

/** A credit may be dated up to this many days before / after the debit it matches (posting delays, weekends). */
export const MATCH_DAYS_BEFORE = 3;
export const MATCH_DAYS_AFTER = 7;
/** A scheduled card repayment is looked for this many days either side of its date. */
export const REPAYMENT_DAYS_BEFORE = 3;
export const REPAYMENT_DAYS_AFTER = 5;
/** A card's own record of the payment can arrive this many days after the scheduled date. */
export const REPAYMENT_CARD_DAYS_AFTER = 10;

// "CARD PAYMENT TO TESCO" / "CARD PAYMENT AT …" is a debit-card purchase, not a payment to a card.
const CARD_WORDS_OUT = /\b(credit\s*card|card\s*(?:re)?payment(?!\s+(?:to|at)\b)|cc\s*(?:payment|pymt|pmt)|card\s*account|barclaycard|amex|american\s+express|mbna)\b/i;
const CARD_PAYMENT_IN = /\b(payment|payments|thank\s*you|direct\s*debit|received|repayment|dd)\b/i;
const TRANSFER_WORDS = /\b(transfer|transfers|tfr|trf|xfer|to\s+a\/?c|from\s+a\/?c|own\s+account|between\s+accounts|internal)\b/i;
const INTEREST_FEE = /\b(interest|fee|fees|charge|charges|late\s+payment|over\s*limit|overlimit)\b/i;
const CASH_WORDS = /\b(cash|atm)\b/i;
const REFUND_WORDS = /\b(refund|refunded|reversal|returned|cashback)\b/i;

/** Plain-English names of the evidence categories (shown next to every match). */
export const EVIDENCE_LABELS: Record<MatchEvidence, string> = {
  "amount-and-dates": "same amount within a few days",
  "names-other-account": "the description names the other account",
  "card-payment-words": "described as a card payment",
  "transfer-words": "described as a transfer",
  reference: "same reference on both sides",
  "expected-repayment": "matches the repayment the card statement said would be collected",
  "exchange-rate": "close to the amount at an exchange rate you entered",
  owner: "you linked them",
};

export const hasCardWordsOut = (text: string): boolean => CARD_WORDS_OUT.test(text);
export const hasCardPaymentWordsIn = (text: string): boolean => CARD_PAYMENT_IN.test(text) && !REFUND_WORDS.test(text);
export const hasTransferWords = (text: string): boolean => TRANSFER_WORDS.test(text);
export const hasInterestOrFeeWords = (text: string): boolean => INTEREST_FEE.test(text);
export const hasCashWords = (text: string): boolean => CASH_WORDS.test(text);
export const hasRefundWords = (text: string): boolean => REFUND_WORDS.test(text);

export type AccountFamily = "card" | "loan" | "saving" | "everyday";

/** Broad family of an account type, for treating rows and naming a match. */
export function accountFamily(type: AccountType): AccountFamily {
  if (type === "credit-card") return "card";
  if (type === "loan" || type === "mortgage") return "loan";
  if (type === "savings" || type === "investment" || type === "pension") return "saving";
  return "everyday";
}

const GENERIC_NICKNAMES = new Set(["CURRENT", "CURRENT ACCOUNT", "SAVINGS", "SAVINGS ACCOUNT", "ACCOUNT", "CARD", "CREDIT CARD", "JOINT", "JOINT ACCOUNT", "MAIN", "MAIN ACCOUNT", "BANK", "LOAN", "MORTGAGE", "ISA", "PENSION"]);

function normalise(text: string): string {
  return ` ${text.normalize("NFKD").toUpperCase().replace(/[^A-Z0-9*•]+/g, " ").trim()} `;
}

/** The last four digits ending a run of digits or mask characters, e.g. "99990001", "****0001", "••0001" (never inside a longer number). */
function mentionsLast4(description: string, last4: string): boolean {
  return new RegExp(`(?:^|[^0-9])[0-9*xX•]*${last4}(?![0-9])`).test(description);
}

/**
 * True when a description names `target`: one of its last-four digits, its
 * nickname (when specific, at least five letters), or its provider when that
 * differs from the provider of the account the row belongs to.
 */
export function namesAccount(description: string, target: Account, from: Account | null): boolean {
  for (const identity of [target.identity, ...target.identityAliases]) {
    if (identity && mentionsLast4(description, identity.last4)) return true;
  }
  const text = normalise(description);
  const nickname = normalise(target.nickname).trim();
  if (nickname.replace(/[^A-Z]/g, "").length >= 5 && !GENERIC_NICKNAMES.has(nickname) && text.includes(` ${nickname} `)) return true;
  const provider = target.provider ? normalise(target.provider).trim() : "";
  const ownProvider = from?.provider ? normalise(from.provider).trim() : "";
  return provider.length >= 3 && provider !== ownProvider && text.includes(` ${provider} `);
}

/** Days from the debit to the credit lie inside the matching window. */
export function withinWindow(debitDate: LocalDate, creditDate: LocalDate): boolean {
  const days = daysBetween(debitDate, creditDate);
  return days >= -MATCH_DAYS_BEFORE && days <= MATCH_DAYS_AFTER;
}

export interface PairEvidence {
  /** Evidence from the money-out side: what the paying row says about where the money went. */
  readonly outSide: readonly MatchEvidence[];
  /** Evidence from the money-in side. */
  readonly inSide: readonly MatchEvidence[];
  /** Evidence joining both sides: the same reference, or a scheduled repayment. */
  readonly joint: readonly MatchEvidence[];
}

export function allEvidence(e: PairEvidence): MatchEvidence[] {
  return [...new Set<MatchEvidence>(["amount-and-dates", ...e.outSide, ...e.inSide, ...e.joint])];
}

/** Expected card repayments recorded on statements, by card account. */
export type ExpectedIndex = ReadonlyMap<string, readonly Statement[]>;

export function expectedIndex(doc: WorkspaceDocument): ExpectedIndex {
  const map = new Map<string, Statement[]>();
  for (const s of doc.statements) {
    if (!s.expectedRepayment || s.accountId === null) continue;
    const list = map.get(s.accountId);
    if (list) list.push(s);
    else map.set(s.accountId, [s]);
  }
  return map;
}

/** True when `out` (from `from`) is the payment a statement of `card` said would be collected. */
export function matchesExpectedRepayment(expected: ExpectedIndex, out: Transaction, from: Account, card: Account): boolean {
  for (const s of expected.get(card.id) ?? []) {
    const r = s.expectedRepayment;
    if (!r || r.date === null || r.amount !== -out.amount) continue;
    if (r.fromAccountLast4 && from.identity?.last4 !== r.fromAccountLast4 && !from.identityAliases.some((a) => a.last4 === r.fromAccountLast4)) continue;
    if (out.date >= addDays(r.date, -REPAYMENT_DAYS_BEFORE) && out.date <= addDays(r.date, REPAYMENT_DAYS_AFTER)) return true;
  }
  return false;
}

/**
 * Evidence for "`out` on account `from` paid `into` on account `to`". The
 * amounts and dates are checked by the caller.
 */
export function pairEvidence(expected: ExpectedIndex, out: Transaction, from: Account, into: Transaction, to: Account): PairEvidence {
  const outSide: MatchEvidence[] = [];
  const inSide: MatchEvidence[] = [];
  const joint: MatchEvidence[] = [];
  const toCard = accountFamily(to.type) === "card";
  if (namesAccount(out.description, to, from)) outSide.push("names-other-account");
  if (toCard && hasCardWordsOut(out.description)) outSide.push("card-payment-words");
  if (hasTransferWords(out.description)) outSide.push("transfer-words");
  if (namesAccount(into.description, from, to)) inSide.push("names-other-account");
  if (toCard && hasCardPaymentWordsIn(into.description)) inSide.push("card-payment-words");
  if (hasTransferWords(into.description)) inSide.push("transfer-words");
  const ref = (t: Transaction) => (t.reference ?? "").replace(/\s+/g, "").toUpperCase();
  if (ref(out).length >= 4 && ref(out) === ref(into)) joint.push("reference");
  if (toCard && matchesExpectedRepayment(expected, out, from, to)) joint.push("expected-repayment");
  return { outSide, inSide, joint };
}

/**
 * Strong enough to link without asking (the owner is still told, and can undo):
 * the paying side says where the money went, AND either the receiving side
 * says where it came from or a reference / scheduled repayment joins them.
 */
export function isStrong(e: PairEvidence): boolean {
  return e.outSide.length > 0 && (e.inSide.length > 0 || e.joint.length > 0);
}

/** Worth suggesting: at least one piece of evidence beyond the amount and dates. */
export function isWorthSuggesting(e: PairEvidence): boolean {
  return e.outSide.length + e.inSide.length + e.joint.length > 0;
}
