/**
 * Words statements use, by meaning rather than by bank (PRD §4.2 "normalise
 * fields by meaning, context and account type rather than a fixed bank name,
 * label, column order or coordinates"). Adding a bank's wording here is a data
 * change, not a redesign.
 */
import type { PdfColumnRole, StatementFieldKey } from "../workspace/schema";

/** Lower-case, no currency markers or punctuation, single spaces. */
export function normaliseLabel(text: string): string {
  return text
    .toLowerCase()
    .replace(/\((?:£|\$|€|gbp|eur|usd)\)/g, " ")
    // A short bracketed unit at the end, as text recognition may misread "(£)" as "(8)" or "(E)".
    .replace(/\s*\([^)\s]{1,3}\)\s*$/, " ")
    .replace(/[£$€]/g, " ")
    .replace(/\b(?:gbp|eur|usd)\b/g, " ")
    .replace(/[^a-z0-9/&' ]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

// ── Column headings ──────────────────────────────────────────────────────────

const HEADER_WORDS: Record<Exclude<PdfColumnRole, "ignore">, readonly string[]> = {
  date: ["date", "transaction date", "trans date", "date of transaction", "txn date", "value date", "booking date", "entry date", "transaction date date", "trans date date"],
  postedDate: ["posting date", "posted", "posted date", "date posted", "received by us", "date received", "processed", "processed date", "post date"],
  description: [
    "description", "details", "transaction details", "transaction description", "payment type and details", "particulars", "narrative",
    "merchant", "transaction", "transactions", "description of transaction", "payee", "transaction information", "details of transaction",
  ],
  typeCode: ["type", "transaction type", "payment type"],
  moneyIn: ["money in", "paid in", "in", "credit", "credits", "deposits", "deposit", "receipts", "payments in", "credit amount", "amount in", "money in &"],
  moneyOut: ["money out", "paid out", "out", "debit", "debits", "withdrawals", "withdrawal", "payments out", "payments", "debit amount", "amount out", "withdrawn"],
  amount: ["amount", "value", "transaction amount", "sum", "amount gbp"],
  balance: ["balance", "running balance", "account balance", "balance gbp"],
};

const HEADER_LOOKUP = new Map<string, Exclude<PdfColumnRole, "ignore">>();
for (const [role, words] of Object.entries(HEADER_WORDS) as [Exclude<PdfColumnRole, "ignore">, readonly string[]][]) {
  for (const word of words) HEADER_LOOKUP.set(word, role);
}

/** Column role for a heading, or null. */
export function headerRole(text: string): Exclude<PdfColumnRole, "ignore"> | null {
  return HEADER_LOOKUP.get(normaliseLabel(text)) ?? null;
}

// ── Summary labels ───────────────────────────────────────────────────────────

export interface LabelRule {
  readonly key: StatementFieldKey;
  readonly pattern: RegExp;
}

/**
 * Summary labels in priority order. Patterns run against normaliseLabel()
 * output, anchored at the start so a description that merely contains a word
 * doesn't match. "Balance on <date>" is handled separately (its key depends on
 * which date is earlier).
 */
export const LABEL_RULES: readonly LabelRule[] = [
  { key: "statement-date", pattern: /^(statement date|date of statement|statement issued|issue date|date issued|statement produced)\b/ },
  { key: "previous-balance", pattern: /^(previous (statement )?balance|last statement balance|balance from (your )?(last|previous) statement)\b/ },
  { key: "new-balance", pattern: /^(new balance|statement balance|new statement balance|balance this statement)\b/ },
  { key: "transaction-balance", pattern: /^transaction balance\b/ },
  { key: "opening-balance", pattern: /^(opening balance|balance brought forward|brought forward|start(ing)? balance|balance at start( of period)?|balance b ?\/ ?f|balance bf)\b/ },
  { key: "closing-balance", pattern: /^(closing balance|balance carried forward|carried forward|end(ing)? balance|balance at end( of period)?|balance c ?\/ ?f|balance cf)\b/ },
  { key: "money-in", pattern: /^(total )?(money in|paid in|payments in|deposits|total credits|credits in|receipts|money received)\b/ },
  { key: "money-out", pattern: /^(total )?(money out|paid out|payments out|withdrawals|total debits|debits out|money spent)\b/ },
  { key: "debits", pattern: /^(total )?(debits|purchases and debits|new purchases|purchases & debits)\b/ },
  { key: "credits", pattern: /^(total )?(credits|payments and credits|payments & credits)\b/ },
  { key: "minimum-payment", pattern: /^(minimum (payment|amount|repayment)( due| to pay)?|minimum to pay|min(imum)? payment due)\b/ },
  { key: "payment-due-date", pattern: /^(payment to be credited by|payment due( date| by)?|pay(ment)? by|please pay by|due date|to reach us by)\b/ },
  { key: "credit-limit", pattern: /^(credit limit|your credit limit)\b/ },
  { key: "available-credit", pattern: /^(available credit|credit available|available to spend)\b/ },
  { key: "apr", pattern: /^(apr|annual percentage rate|(purchase|cash|balance transfer|standard( purchase)?) (rate|apr|interest rate)|interest rate)\b/ },
];

/** "Balance on 01 March 2025" style labels (Lloyds and others). */
export const BALANCE_ON_DATE = /^balance (on|at|as at|as of)\b/;

// ── Identity labels ──────────────────────────────────────────────────────────

export const ACCOUNT_NUMBER_LABEL = /\b(account (number|no)|a\/c (number|no)|acc(ount)? no|card (number|no)|card ending( in)?|account ending( in)?)\b/i;
export const SORT_CODE_LABEL = /\bsort code\b/i;
export const IBAN_LABEL = /\biban\b/i;

// ── Statement kind ───────────────────────────────────────────────────────────

export const CARD_SIGNALS: readonly RegExp[] = [
  /\bcredit card\b/i,
  /\bcredit limit\b/i,
  /\bminimum (payment|amount|repayment)\b/i,
  /\bnew balance\b/i,
  /\bprevious balance\b/i,
  /\bpayment to be credited by\b/i,
  /\bcard number\b/i,
  /\bmastercard\b/i,
  /\bvisa (card|credit)\b/i,
  /\bminimum to pay\b/i,
  /\bcard ending( in)?\b/i,
  /\bstatement balance\b/i,
  /\bbalance from (your )?(last|previous) statement\b/i,
  /\bavailable to spend\b/i,
  /\bavailable credit\b/i,
  /\b(purchase|cash|balance transfer) (rate|apr)\b/i,
];

export const SAVINGS_SIGNALS: readonly RegExp[] = [/\bsavings? account\b/i, /\b(cash )?isa\b/i, /\bsaver\b/i, /\bfixed (term|rate) (bond|saver)\b/i];
export const CURRENT_SIGNALS: readonly RegExp[] = [/\bcurrent account\b/i, /\bbank account\b/i, /\bclassic account\b/i, /\bclub lloyds\b/i, /\badvance account\b/i, /\bpremier account\b/i];

// ── Institutions ─────────────────────────────────────────────────────────────

export interface Institution {
  readonly name: string;
  readonly pattern: RegExp;
}

/** Recognised names only label the account; any bank can still be read (no whitelist, §4.1). */
export const INSTITUTIONS: readonly Institution[] = [
  { name: "Lloyds Bank", pattern: /\blloyds bank\b(?! ?ing group)|\blloyds\b(?! ?banking group)/i },
  { name: "HSBC UK", pattern: /\bhsbc\b/i },
  { name: "first direct", pattern: /\bfirst direct\b/i },
  { name: "NatWest", pattern: /\bnat ?west\b|\bnational westminster\b/i },
  { name: "Royal Bank of Scotland", pattern: /\broyal bank of scotland\b/i },
  { name: "Barclays", pattern: /\bbarclays\b(?!card)/i },
  { name: "Barclaycard", pattern: /\bbarclaycard\b/i },
  { name: "Santander", pattern: /\bsantander\b/i },
  { name: "Nationwide", pattern: /\bnationwide\b/i },
  { name: "Halifax", pattern: /\bhalifax\b/i },
  { name: "Bank of Scotland", pattern: /\bbank of scotland\b/i },
  { name: "TSB", pattern: /\btsb\b/i },
  { name: "Monzo", pattern: /\bmonzo\b/i },
  { name: "Starling Bank", pattern: /\bstarling\b/i },
  { name: "Metro Bank", pattern: /\bmetro bank\b/i },
  { name: "The Co-operative Bank", pattern: /\bco-?operative bank\b/i },
  { name: "Virgin Money", pattern: /\bvirgin money\b/i },
  { name: "American Express", pattern: /\bamerican express\b|\bamex\b/i },
  { name: "Revolut", pattern: /\brevolut\b/i },
  { name: "Chase", pattern: /\bchase\b/i },
  { name: "Tesco Bank", pattern: /\btesco bank\b/i },
  { name: "Capital One", pattern: /\bcapital one\b/i },
  { name: "MBNA", pattern: /\bmbna\b/i },
  { name: "Clydesdale Bank", pattern: /\bclydesdale\b/i },
  { name: "Yorkshire Bank", pattern: /\byorkshire bank\b/i },
  { name: "Ulster Bank", pattern: /\bulster bank\b/i },
  { name: "Danske Bank", pattern: /\bdanske\b/i },
  { name: "Bank of Ireland", pattern: /\bbank of ireland\b/i },
  { name: "AIB", pattern: /\ballied irish\b|\baib\b/i },
  { name: "Marcus", pattern: /\bmarcus by goldman\b/i },
  { name: "Wise", pattern: /\bwise payments\b/i },
];

// ── Payment type codes (§4.2 "expand bank-specific payment codes") ───────────

export const TYPE_CODES: Readonly<Record<string, string>> = {
  BGC: "Bank giro credit",
  BP: "Bill payment",
  CHG: "Charge",
  CHQ: "Cheque",
  COR: "Correction",
  CPT: "Cash machine",
  CSH: "Cash",
  DD: "Direct debit",
  DEB: "Debit card",
  DEP: "Deposit",
  FEE: "Fee",
  FPI: "Faster payment in",
  FPO: "Faster payment out",
  MPI: "Mobile payment in",
  MPO: "Mobile payment out",
  PAY: "Payment",
  SO: "Standing order",
  TFR: "Transfer",
  INT: "Interest",
  ATM: "Cash machine",
  VIS: "Visa card payment",
  ")))": "Contactless card payment",
  CR: "Credit",
  DR: "Debit",
  OBP: "Online bill payment",
  DIV: "Dividend",
  POS: "Card payment",
  CRD: "Card payment",
  BACS: "BACS payment",
};

/** Human label for a type code (codes alone don't establish purpose, §4.2). */
export function typeCodeLabel(code: string | null): string | null {
  if (!code) return null;
  return TYPE_CODES[code.toUpperCase()] ?? null;
}

/**
 * Leading code in a description, as HSBC prints it ("DD BRITISH GAS"). CR and
 * DR are taken as codes only when the row's direction agrees (CR on money in,
 * DR on money out), since otherwise they may be part of a name.
 */
export function leadingTypeCode(description: string, amount: number | null = null): { code: string; rest: string } | null {
  const match = /^(\)\)\)|[A-Z]{2,4})\s+(.+)$/.exec(description);
  if (!match) return null;
  const code = match[1] ?? "";
  if (!(code in TYPE_CODES)) return null;
  if (code === "CR" && !(amount !== null && amount > 0)) return null;
  if (code === "DR" && !(amount !== null && amount < 0)) return null;
  return { code, rest: (match[2] ?? "").trim() };
}

// ── Boilerplate (§4.2 CF-01: match by layout and known phrases, not by deleting words) ──

export const BOILERPLATE: readonly RegExp[] = [
  /^page \d+( of \d+)?$/i,
  /^\d+ of \d+$/,
  /\bcontinued (on|over)\b/i,
  /^\(?continued\)?$/i,
  /financial services compensation scheme|\bfscs\b/i,
  /\bregistered (office|in england|in scotland|number)\b/i,
  /\bauthori[sz]ed by the prudential regulation authority\b/i,
  /\bregulated by the financial conduct authority\b/i,
  /^www\.\S+$/i,
  /\bplease (see|turn) over\b/i,
  /^(statement|sheet) (no|number)\b/i,
  /\bif you (have|need|think|would like)\b/i,
  /\bcall us on\b/i,
  /\btextphone\b/i,
  /\beligible for protection\b/i,
  /\bmember since\b/i,
  /^©|\bcopyright\b/i,
];

export function isBoilerplate(text: string): boolean {
  return BOILERPLATE.some((pattern) => pattern.test(text.trim()));
}

/** Table rows that state a balance or total instead of a transaction (never ledger rows, §5). */
export const BALANCE_ROW = /^(balance )?(brought|carried) forward\b|^balance b ?\/ ?f\b|^balance c ?\/ ?f\b|^(opening|closing|start(ing)?|end(ing)?) balance\b|^previous balance\b|^new balance\b|^balance (on|at)\b/i;
export const TOTAL_ROW = /^(total|totals|sub-?total)\b/i;

// ── Months ───────────────────────────────────────────────────────────────────

export const MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];

export function monthFromName(name: string): number | null {
  const lower = name.toLowerCase().replace(/\.$/, "");
  const index = MONTHS.findIndex((full) => full === lower || full.slice(0, 3) === lower || (full === "september" && lower === "sept"));
  return index >= 0 ? index + 1 : null;
}

// ── Words kept by the redacted layout report ─────────────────────────────────

const REPORT_EXTRA = [
  "the", "of", "to", "on", "from", "for", "and", "your", "you", "our", "we", "us", "by", "be", "will", "at", "as", "a", "an", "or", "is", "this", "that", "with",
  "account", "accounts", "number", "no", "sort", "code", "statement", "statements", "date", "dates", "period", "page", "pages", "balance", "balances",
  "money", "in", "out", "paid", "details", "description", "type", "total", "totals", "opening", "closing", "previous", "new", "credit", "credits", "debit", "debits",
  "minimum", "payment", "payments", "apr", "limit", "available", "direct", "interest", "rate", "rates", "card", "cards", "brought", "carried", "forward",
  "bank", "plc", "uk", "summary", "transaction", "transactions", "amount", "received", "due", "credited", "scheduled", "collect", "collected", "ending", "taken",
  "purchases", "purchase", "cash", "fee", "fees", "charges", "charge", "currency", "gbp", "eur", "usd", "overdraft", "arranged", "iban", "bic", "swift",
  "continued", "over", "issued", "issue", "start", "end", "starting", "ending", "between", "until", "standard", "annual", "percentage", "estimated",
  "cr", "dr", "od", "d", "per", "annum", "monthly", "month", "year", "pay", "please", "reach", "full", "fixed", "nominated", "debited", "debit", "visa", "mastercard",
  "current", "savings", "saver", "isa", "classic", "club", "advance", "premier", "contactless", "transfer", "standing", "order", "bill", "giro", "faster", "mobile",
  // Words of the reader's own reasons, so "rows that couldn't be used" stay legible.
  "line", "lines", "not", "has", "have", "doesn", "couldn", "isn", "t", "show", "shows", "its", "dated", "row", "rows", "read", "could", "found", "missing",
  "year", "years", "no", "heading", "headings", "column", "columns", "table", "valid", "text", "recognition", "confidence", "low", "too",
];

export const REPORT_VOCABULARY: ReadonlySet<string> = new Set(
  [
    ...REPORT_EXTRA,
    ...MONTHS,
    ...MONTHS.map((m) => m.slice(0, 3)),
    "sept",
    ...Object.values(HEADER_WORDS).flat().flatMap((w) => w.split(" ")),
    ...INSTITUTIONS.flatMap((i) => i.name.toLowerCase().split(/\s+/)),
    ...Object.keys(TYPE_CODES).map((c) => c.toLowerCase()),
  ].filter((w) => /^[a-z&'/-]+$/.test(w)),
);
