/**
 * Statement headers and summaries (PRD §4.2, §5): period, statement date,
 * balances, totals, card summary fields, account identity, bank, statement
 * kind and a card's scheduled repayment notice.
 *
 * Only lines OUTSIDE the transaction table are searched, so a counterparty's
 * account number or a payee called "Balance Ltd" can never become the
 * statement's identity or a summary figure (§4.1 "do not use another
 * account's counterparty number"). Each value keeps the statement's own label
 * and page. When the same label is printed with different values, none is
 * chosen: the field is recorded as a conflict (never a guess).
 */
import { addDays, fromParts, type LocalDate } from "../dates";
import type { CurrencyCode } from "../money";
import type { CsvDateOrder, ExpectedRepayment, RepaymentBasis, StatementField, StatementFieldKey, StatementFieldValue, StatementKind } from "../workspace/schema";
import { SHORT_TEXT_MAX_LENGTH } from "../workspace/schema";
import type { Cell, Line } from "./model";
import { datesInText, isAmountText, readPartialDate, readPrintedAmount, resolveDate, spanDays, type DateContext, type PartialDate, type PrintedAmount } from "./tokens";
import {
  ACCOUNT_NUMBER_LABEL,
  BALANCE_ON_DATE,
  CARD_SIGNALS,
  CURRENT_SIGNALS,
  INSTITUTIONS,
  isBoilerplate,
  LABEL_RULES,
  normaliseLabel,
  SAVINGS_SIGNALS,
} from "./vocabulary";

const MONEY_KEYS: ReadonlySet<StatementFieldKey> = new Set([
  "opening-balance", "closing-balance", "money-in", "money-out", "previous-balance", "new-balance", "debits", "credits",
  "transaction-balance", "minimum-payment", "credit-limit", "available-credit",
]);
const DATE_KEYS: ReadonlySet<StatementFieldKey> = new Set(["statement-date", "payment-due-date"]);

export interface Candidate {
  readonly key: StatementFieldKey;
  readonly label: string;
  readonly page: number;
  readonly value: { type: "money"; amount: PrintedAmount } | { type: "date"; date: PartialDate } | { type: "rate"; percent: string };
  /** For "Balance on <date>" labels: the date in the label. */
  readonly labelDate: PartialDate | null;
}

const AMOUNT_AT_END = /^(.*?)[\s:]+((?:[-+(]\s*)?[£$€]?\s*-?\s*\d[\d,.\s]*[.,]\d{2}\s*\)?\s*(?:CR|DR|OD|D)?)$/i;
const PERCENT = /(\d{1,3}(?:\.\d{1,4})?)\s*%/;

/**
 * Labels are stored in the workspace, so they must never carry an account,
 * card or sort-code number that happens to share the line: any run of six or
 * more digits (allowing spaces, dashes and masking asterisks between them) is
 * removed. Dates keep their slashes or words and so survive.
 */
const IDENTIFIER_RUN = /[\d*](?:[\s\-]*[\d*]){5,}/g;
const cleanLabel = (text: string) =>
  text
    .replace(IDENTIFIER_RUN, " ")
    .replace(/\s+/g, " ")
    .replace(/[:\s]+$/, "")
    .replace(/^[:\s]+/, "")
    .trim()
    .slice(0, SHORT_TEXT_MAX_LENGTH);

function labelKey(label: string): { key: StatementFieldKey | null; balanceOn: boolean } {
  const normal = normaliseLabel(label);
  if (BALANCE_ON_DATE.test(normal)) return { key: null, balanceOn: true };
  const rule = LABEL_RULES.find((r) => r.pattern.test(normal));
  return { key: rule?.key ?? null, balanceOn: false };
}

/** Values printed after or below a label cell. */
function valueCells(lines: readonly Line[], lineIndex: number, cellIndex: number): Cell[] {
  const line = lines[lineIndex] as Line;
  const label = line.cells[cellIndex] as Cell;
  const right = line.cells.slice(cellIndex + 1, cellIndex + 3);
  const below: Cell[] = [];
  for (let k = lineIndex + 1; k < Math.min(lines.length, lineIndex + 3); k++) {
    const next = lines[k] as Line;
    if (next.page !== line.page || next.top - line.bottom > line.height * 2.5) break;
    const cell = next.cells.find((c) => c.x0 < label.x1 + 4 && label.x0 - 4 < c.x1);
    if (cell) {
      below.push(cell);
      break;
    }
  }
  return [...right, ...below];
}

function readValue(key: StatementFieldKey, text: string, currency: CurrencyCode, decimal: "." | ",", order: CsvDateOrder): Candidate["value"] | null {
  if (key === "apr") {
    const m = PERCENT.exec(text);
    return m ? { type: "rate", percent: m[1] ?? "" } : null;
  }
  if (DATE_KEYS.has(key)) {
    const date = readPartialDate(text, order) ?? datesInText(text, order)[0]?.date ?? null;
    return date ? { type: "date", date } : null;
  }
  if (MONEY_KEYS.has(key) && isAmountText(text, decimal)) return { type: "money", amount: readPrintedAmount(text, currency, decimal) };
  return null;
}

/** Collect labelled values from non-table lines. */
export function collectCandidates(lines: readonly Line[], currency: CurrencyCode, decimal: "." | ",", order: CsvDateOrder): Candidate[] {
  const found: Candidate[] = [];
  lines.forEach((line, li) => {
    if (isBoilerplate(line.text)) return;
    line.cells.forEach((cell, ci) => {
      // The label and value may share a cell ("Previous balance £1,234.56").
      let labelText = cell.text;
      let inline: string | null = null;
      const tail = AMOUNT_AT_END.exec(cell.text);
      if (tail && /[a-z]/i.test(tail[1] ?? "")) {
        labelText = tail[1] ?? "";
        inline = tail[2] ?? null;
      }
      const { key, balanceOn } = labelKey(labelText);
      if (!key && !balanceOn) return;
      const label = cleanLabel(labelText);
      if (balanceOn) {
        // The date may be split from the label into the next cell(s) ("Balance on" | "1 March 2026").
        let labelDate = datesInText(labelText, order)[0]?.date ?? null;
        let joined = labelText;
        for (let k = ci + 1; !labelDate && k <= ci + 2 && k < line.cells.length; k++) {
          joined = `${joined} ${line.cells[k]?.text ?? ""}`;
          labelDate = datesInText(joined, order)[0]?.date ?? null;
        }
        if (!labelDate) return;
        const valueText = inline ?? valueCells(lines, li, ci).find((c) => isAmountText(c.text, decimal))?.text ?? null;
        if (!valueText) return;
        found.push({ key: "opening-balance", label: cleanLabel(joined), page: line.page, value: { type: "money", amount: readPrintedAmount(valueText, currency, decimal) }, labelDate });
        return;
      }
      if (!key) return;
      // A date or rate can sit in the label cell itself ("Statement date 15 March 2025", "Purchases 24.9%").
      const candidates = [inline, DATE_KEYS.has(key) || key === "apr" ? labelText : null, ...valueCells(lines, li, ci).map((c) => c.text)].filter((t): t is string => t !== null);
      for (const text of candidates) {
        const value = readValue(key, text, currency, decimal, order);
        if (value) {
          found.push({ key, label: DATE_KEYS.has(key) || key === "apr" ? cleanLabel(labelText.replace(/\d.*$/, "")) || label : label, page: line.page, value, labelDate: null });
          break;
        }
      }
    });
  });
  return found;
}

// ── Period ───────────────────────────────────────────────────────────────────

const PERIOD_JOIN = /^\s*(?:-|–|—|to|until|till|through)\s*$/i;

/** The statement period: two dates joined by "to" (or a dash) in a header line, both resolvable. */
const PERIOD_WORDS = /\b(period|dates?|from)\b|:\s*$/i;

/**
 * The label printed with a period: the words before the first date in the same
 * cell, or the cell just before it when that reads like a period label.
 * Anything else on the line (an account number, a product name) is not the label.
 */
function periodLabel(line: Line, offset: number): string {
  let start = 0;
  for (let i = 0; i < line.cells.length; i++) {
    const cell = line.cells[i] as Cell;
    const end = start + cell.text.length;
    if (offset < end) {
      const own = cleanLabel(cell.text.slice(0, offset - start));
      if (own !== "") return own;
      const previous = line.cells[i - 1];
      const label = previous && !/\d/.test(previous.text) && PERIOD_WORDS.test(previous.text) ? cleanLabel(previous.text) : "";
      return label || "Statement period";
    }
    start = end + 1;
  }
  return "Statement period";
}

export function findPeriod(lines: readonly Line[], order: CsvDateOrder): { start: LocalDate; end: LocalDate; label: string; page: number } | null {
  for (const line of lines) {
    if (isBoilerplate(line.text)) continue;
    const text = line.text;
    const dates = datesInText(text, order);
    for (let i = 0; i + 1 < dates.length; i++) {
      const a = dates[i] as (typeof dates)[number];
      const b = dates[i + 1] as (typeof dates)[number];
      const between = text.slice(a.index + a.raw.length, b.index);
      if (!PERIOD_JOIN.test(between)) continue;
      if (b.date.year === null) continue;
      const end = fromParts(b.date.year, b.date.month, b.date.day);
      let startYear = a.date.year ?? (a.date.month > b.date.month || (a.date.month === b.date.month && a.date.day > b.date.day) ? b.date.year - 1 : b.date.year);
      if (a.date.shortYear && a.date.year !== null) startYear = a.date.year;
      const start = fromParts(startYear, a.date.month, a.date.day);
      const span = spanDays(start, end);
      if (span < 0 || span > 400) continue;
      return { start, end, label: periodLabel(line, a.index), page: line.page };
    }
  }
  return null;
}

// ── Identity, bank and kind ──────────────────────────────────────────────────

export interface IdentityEvidence {
  /** Digits (and masked positions removed) used for the fingerprint; never stored. */
  readonly number: string | null;
  readonly last4: string | null;
  /** Two or more different numbers were printed as the statement's own: none is used. */
  readonly conflicting: boolean;
}

const NUMBER_AFTER_LABEL = /(?:account (?:number|no)|a\/c (?:number|no)|acc(?:ount)? no|card (?:number|no)|card ending(?: in)?|account ending(?: in)?)\.?\s*:?\s*((?:[\d*•xX]{1,6}[\s-]?){1,5}\d{2,4})\b/i;

function numberCandidate(text: string): string | null {
  const m = NUMBER_AFTER_LABEL.exec(text);
  if (!m) return null;
  const raw = (m[1] ?? "").trim();
  const digits = raw.replace(/\D/g, "");
  if (digits.length < 4 || digits.length > 19) return null;
  // A sort code (12-34-56) printed after the label is not an account number.
  if (/^\d{2}-\d{2}-\d{2}$/.test(raw)) return null;
  return raw;
}

/**
 * The statement's own account or card number, from labelled header cells only.
 * A label inside a sentence ("we will collect … from your account ending 9911")
 * describes ANOTHER account and is ignored (§4.1, §5 nominated account).
 */
export function findIdentity(lines: readonly Line[]): IdentityEvidence {
  const seen = new Set<string>();
  const isHeaderLabel = (text: string) => {
    const m = ACCOUNT_NUMBER_LABEL.exec(text);
    if (!m) return false;
    const before = text.slice(0, m.index).trim();
    return text.length <= 60 && /^(your|the|visa|mastercard|credit|card|debit|current|savings|\s)*$/i.test(before);
  };
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i] as Line;
    line.cells.forEach((cell, ci) => {
      if (!isHeaderLabel(cell.text)) return;
      let raw = numberCandidate(cell.text);
      const right = line.cells[ci + 1];
      if (!raw && right) raw = numberCandidate(`${cell.text} ${right.text}`);
      const next = lines[i + 1];
      if (!raw && next && next.page === line.page && next.top - line.bottom < line.height * 2) {
        const below = next.cells.find((c) => c.x0 < cell.x1 + 4 && cell.x0 - 4 < c.x1);
        if (below) raw = numberCandidate(`${cell.text} ${below.text}`);
      }
      if (raw) seen.add(raw.replace(/\D/g, ""));
    });
  }
  const numbers = [...seen];
  // The same card printed masked in one place and in full elsewhere shares its last four digits.
  const last4s = new Set(numbers.map((n) => n.slice(-4)));
  if (numbers.length === 0) return { number: null, last4: null, conflicting: false };
  if (last4s.size > 1) return { number: null, last4: null, conflicting: true };
  const longest = numbers.reduce((a, b) => (b.length > a.length ? b : a));
  return { number: longest, last4: longest.slice(-4), conflicting: false };
}

/** The bank or provider named by the statement, or null when absent or ambiguous. */
export function findProvider(lines: readonly Line[], pageHeights: ReadonlyMap<number, number>): string | null {
  const scores = new Map<string, number>();
  for (const line of lines) {
    for (const inst of INSTITUTIONS) {
      if (!inst.pattern.test(line.text)) continue;
      const height = pageHeights.get(line.page) ?? 842;
      const top = line.page === 1 && line.top < height * 0.25 ? 3 : 1;
      const legal = /\b(plc|limited|ltd|registered|authori[sz]ed)\b/i.test(line.text) ? 2 : 0;
      scores.set(inst.name, (scores.get(inst.name) ?? 0) + top + legal);
    }
  }
  const ranked = [...scores.entries()].sort((a, b) => b[1] - a[1]);
  const [first, second] = ranked;
  if (!first) return null;
  if (second && second[1] * 1.5 > first[1]) return null;
  return first[0];
}

export function findKind(text: string, hasPostedColumn: boolean): StatementKind {
  const card = CARD_SIGNALS.filter((p) => p.test(text)).length + (hasPostedColumn ? 1 : 0);
  if (card >= 2) return "card";
  if (/\b(money in|money out|paid in|paid out|payments in|payments out|opening balance|closing balance|brought forward|carried forward|balance on)\b/i.test(text) || CURRENT_SIGNALS.some((p) => p.test(text)) || SAVINGS_SIGNALS.some((p) => p.test(text))) return "deposit";
  return "unknown";
}

export function findAccountType(text: string, kind: StatementKind): "credit-card" | "savings" | "current" | null {
  if (kind === "card") return "credit-card";
  if (SAVINGS_SIGNALS.some((p) => p.test(text))) return "savings";
  if (CURRENT_SIGNALS.some((p) => p.test(text))) return "current";
  return null;
}

/** A product heading such as "Classic Account" (used only to name a new account). */
export function findProductName(lines: readonly Line[]): string | null {
  for (const line of lines.slice(0, 40)) {
    for (const cell of line.cells) {
      const m = /^((?:[A-Z][a-zA-Z]+ ){1,3}(?:Account|Saver|ISA|Credit Card|Card))$/.exec(cell.text.trim());
      if (!m) continue;
      const words = (m[1] ?? "").split(" ").filter((w) => !/^(your|the|this|my|statement|bank)$/i.test(w));
      if (words.length >= 2 && (m[1] ?? "").length <= 40) return m[1] ?? null;
    }
  }
  return null;
}

export function findCurrency(text: string, fallback: CurrencyCode): CurrencyCode {
  const counts: [CurrencyCode, number][] = [
    ["GBP", (text.match(/£|\bGBP\b/g) ?? []).length],
    ["EUR", (text.match(/€|\bEUR\b/g) ?? []).length],
    ["USD", (text.match(/\bUSD\b|US\$/g) ?? []).length],
  ];
  counts.sort((a, b) => b[1] - a[1]);
  const [top, next] = counts;
  if (!top || top[1] === 0) return fallback;
  if (next && next[1] === top[1]) return fallback;
  return top[0];
}

// ── Card repayment notice (§5) ───────────────────────────────────────────────

const REPAYMENT = /(?:direct debit|payment)[^.]{0,80}?(£\s?[\d,]+\.\d{2})[^.]{0,160}?\b(?:on|after|from)\s+(\d{1,2}(?:st|nd|rd|th)?\s+[A-Za-z]{3,9}\.?(?:\s+\d{2,4})?|\d{1,2}\/\d{1,2}\/\d{2,4})|(?:we will|will)\s+(?:collect|take|debit|request)[^.]{0,40}?(£\s?[\d,]+\.\d{2})[^.]{0,160}?\b(?:on|after)\s+(\d{1,2}(?:st|nd|rd|th)?\s+[A-Za-z]{3,9}\.?(?:\s+\d{2,4})?|\d{1,2}\/\d{1,2}\/\d{2,4})/i;

export function findRepayment(text: string, currency: CurrencyCode, context: DateContext, order: CsvDateOrder): ExpectedRepayment | null {
  const sentence = REPAYMENT.exec(text);
  if (!sentence) return null;
  const amountText = sentence[1] ?? sentence[3] ?? "";
  const dateText = sentence[2] ?? sentence[4] ?? "";
  if (!/\b(direct debit|collect|debit(ed)?|take|taken)\b/i.test(sentence[0])) return null;
  let amount: PrintedAmount;
  try {
    amount = readPrintedAmount(amountText.replace(/\s/g, ""), currency, ".");
  } catch {
    return null;
  }
  const partial = readPartialDate(dateText, order);
  const date = partial ? resolveDate(partial, { ...context, periodEnd: context.statementDate ?? context.periodEnd, periodStart: context.statementDate ?? context.periodStart }) : null;
  const last4 = /account\s+(?:number\s+)?(?:ending(?:\s+in)?|no\.?|number)\s*[*•xX\s-]*(\d{4})\b/i.exec(sentence[0])?.[1] ?? null;
  const basis: RepaymentBasis = /full (statement |outstanding )?balance|in full/i.test(sentence[0])
    ? "full"
    : /minimum (payment|amount)/i.test(sentence[0])
      ? "minimum"
      : /fixed amount/i.test(sentence[0])
        ? "fixed"
        : "unknown";
  return { amount: amount.magnitude, date, fromAccountLast4: last4, basis, label: sentence[0].replace(/\s+/g, " ").trim().slice(0, 500) };
}

// ── Fields ───────────────────────────────────────────────────────────────────

/**
 * Turn candidates into statement fields: identical repeats collapse to one,
 * different values become a conflict. "Balance on <date>" becomes opening
 * (earliest date) and closing (latest date).
 */
export function buildFields(candidates: readonly Candidate[], context: DateContext): StatementField[] {
  const fields: StatementField[] = [];
  const balanceOn = candidates.filter((c) => c.labelDate !== null);
  const resolved = balanceOn
    .map((c) => ({ c, date: c.labelDate ? resolveDate(c.labelDate, context) : null }))
    .filter((x): x is { c: Candidate; date: LocalDate } => x.date !== null)
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  const distinctDates = [...new Set(resolved.map((r) => r.date))];
  const regular = candidates.filter((c) => c.labelDate === null);
  if (distinctDates.length >= 2) {
    const first = distinctDates[0];
    const last = distinctDates.at(-1);
    regular.push(...resolved.filter((r) => r.date === first).map((r) => ({ ...r.c, key: "opening-balance" as const })));
    regular.push(...resolved.filter((r) => r.date === last).map((r) => ({ ...r.c, key: "closing-balance" as const })));
  } else if (distinctDates.length === 1) {
    const only = distinctDates[0];
    const key: StatementFieldKey | null = only === context.periodStart ? "opening-balance" : only === context.periodEnd || only === context.statementDate ? "closing-balance" : null;
    if (key) regular.push(...resolved.map((r) => ({ ...r.c, key })));
  }
  const groups = new Map<string, Candidate[]>();
  for (const c of regular) {
    const groupKey = c.key === "apr" ? `apr:${normaliseLabel(c.label)}` : c.key;
    groups.set(groupKey, [...(groups.get(groupKey) ?? []), c]);
  }
  for (const group of groups.values()) {
    const first = group[0] as Candidate;
    const values = new Set(group.map((c) => JSON.stringify(c.value)));
    let value: StatementFieldValue | null;
    if (values.size > 1) {
      value = { type: "conflict", count: values.size };
    } else if (first.value.type === "money") {
      value = { type: "money", minor: first.value.amount.magnitude, marker: first.value.amount.marker };
    } else if (first.value.type === "date") {
      const date = resolveDate(first.value.date, context);
      value = date ? { type: "date", date } : null;
    } else {
      value = { type: "rate", percent: first.value.percent };
    }
    if (value) fields.push({ key: first.key, label: first.label || first.key, page: first.page, value });
  }
  return fields.slice(0, 60);
}

/** The statement date, read before transaction years are resolved. */
export function statementDateFrom(candidates: readonly Candidate[], period: { start: LocalDate; end: LocalDate } | null): LocalDate | null {
  const dates = candidates.filter((c) => c.key === "statement-date" && c.value.type === "date");
  const resolved = new Set<string>();
  let result: LocalDate | null = null;
  for (const c of dates) {
    if (c.value.type !== "date") continue;
    const d = c.value.date;
    const date = d.year !== null ? fromParts(d.year, d.month, d.day) : period ? resolveDate(d, { periodStart: period.start, periodEnd: period.end, statementDate: null }) : null;
    if (date) {
      resolved.add(date);
      result = date;
    }
  }
  return resolved.size === 1 ? result : null;
}

export { addDays };
