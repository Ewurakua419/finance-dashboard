/**
 * Dates and amounts as printed in statements.
 *
 * Dates: "05 Mar 25", "5 March 2025", "05Mar25", "05 Mar" (no year),
 * "05/03/2025", "05.03.25", "2025-03-05". A missing or two-digit year is
 * resolved only from credible statement-cycle evidence (the statement's own
 * period or statement date, PRD §4.1, §5), never from an unrelated year that
 * happens to appear on the page (e.g. "Member since 2011").
 *
 * Amounts: always printed with two decimals in statements, so a value must
 * have them; that keeps reference numbers, dates and card numbers from being
 * read as money.
 */
import { addDays, fromParts, InvalidDateError, toDayNumber, type LocalDate } from "../dates";
import type { CurrencyCode } from "../money";
import type { CsvDateOrder } from "../workspace/schema";
import { readAmount, ValueError } from "../ledger/values";
import { monthFromName } from "./vocabulary";

// ── Dates ────────────────────────────────────────────────────────────────────

export interface PartialDate {
  readonly day: number;
  readonly month: number;
  /** Full year, or null when the statement prints none. */
  readonly year: number | null;
  /** True when the year was printed with two digits. */
  readonly shortYear: boolean;
}

const MONTH_WORD = "(Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|June?|July?|Aug(?:ust)?|Sept?(?:ember)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\\.?";
const NAMED = new RegExp(`^(\\d{1,2})(?:st|nd|rd|th)?[\\s\\-./]*${MONTH_WORD}(?:[\\s\\-./,]*(\\d{4}|\\d{2}))?$`, "i");
const NAMED_US = new RegExp(`^${MONTH_WORD}\\s+(\\d{1,2})(?:st|nd|rd|th)?,?\\s+(\\d{4})$`, "i");
const NUMERIC = /^(\d{1,4})[/.\-](\d{1,2})[/.\-](\d{2,4})$/;
const ISO = /^(\d{4})-(\d{2})-(\d{2})$/;

/** Dates inside running text, for periods and labelled values. */
export const DATE_IN_TEXT = new RegExp(
  `\\b(\\d{1,2}(?:st|nd|rd|th)?[\\s\\-./]*${MONTH_WORD}(?:[\\s\\-./,]*(?:\\d{4}|\\d{2}))?|\\d{1,2}[/.\\-]\\d{1,2}[/.\\-]\\d{2,4}|\\d{4}-\\d{2}-\\d{2}|${MONTH_WORD}\\s+\\d{1,2}(?:st|nd|rd|th)?,?\\s+\\d{4})\\b`,
  "gi",
);

function validDay(year: number, month: number, day: number): boolean {
  try {
    fromParts(year, month, day);
    return true;
  } catch (error) {
    if (error instanceof InvalidDateError) return false;
    throw error;
  }
}

/** Read one date token. Returns null if the text isn't exactly a date. */
export function readPartialDate(raw: string, order: CsvDateOrder = "dmy"): PartialDate | null {
  const text = raw.trim().replace(/\s+/g, " ");
  const year = (digits: string | undefined): { year: number | null; shortYear: boolean } => {
    if (!digits) return { year: null, shortYear: false };
    return digits.length === 4 ? { year: Number(digits), shortYear: false } : { year: 2000 + Number(digits), shortYear: true };
  };
  const check = (d: PartialDate): PartialDate | null => (d.month >= 1 && d.month <= 12 && d.day >= 1 && validDay(d.year ?? 2000, d.month, d.day) ? d : null);
  let m = ISO.exec(text);
  if (m) return check({ day: Number(m[3]), month: Number(m[2]), year: Number(m[1]), shortYear: false });
  m = NAMED.exec(text);
  if (m) {
    const month = monthFromName(m[2] ?? "");
    if (!month) return null;
    return check({ day: Number(m[1]), month, ...year(m[3]) });
  }
  m = NAMED_US.exec(text);
  if (m) {
    const month = monthFromName(m[1] ?? "");
    if (!month) return null;
    return check({ day: Number(m[2]), month, ...year(m[3]) });
  }
  m = NUMERIC.exec(text);
  if (m) {
    const [a = "", b = "", c = ""] = [m[1], m[2], m[3]];
    if (a.length === 4) return check({ day: Number(c), month: Number(b), year: Number(a), shortYear: false });
    if (a.length > 2) return null;
    const y = year(c);
    return order === "mdy" ? check({ day: Number(b), month: Number(a), ...y }) : check({ day: Number(a), month: Number(b), ...y });
  }
  return null;
}

/** Credible statement-cycle evidence for resolving years. */
export interface DateContext {
  readonly periodStart: LocalDate | null;
  readonly periodEnd: LocalDate | null;
  readonly statementDate: LocalDate | null;
}

export const NO_DATE_CONTEXT: DateContext = { periodStart: null, periodEnd: null, statementDate: null };

/** Days a transaction may precede the period start (card purchases post later) or follow its end. */
const BEFORE_WINDOW = 62;
const AFTER_WINDOW = 31;

/**
 * Resolve a printed date to a full date using the statement's own cycle.
 * Returns null (never a guess) when the year can't be established.
 */
export function resolveDate(date: PartialDate, context: DateContext): LocalDate | null {
  const anchorEnd = context.periodEnd ?? context.statementDate;
  const anchorStart = context.periodStart ?? (anchorEnd ? addDays(anchorEnd, -45) : null);
  if (date.year !== null && !date.shortYear) return fromParts(date.year, date.month, date.day);
  if (!anchorEnd || !anchorStart) {
    // A two-digit year with no cycle evidence: 20yy is the only credible reading for a current statement.
    return date.shortYear && date.year !== null ? fromParts(date.year, date.month, date.day) : null;
  }
  const lo = toDayNumber(addDays(anchorStart, -BEFORE_WINDOW));
  const hi = toDayNumber(addDays(anchorEnd, AFTER_WINDOW));
  const endYear = Number(anchorEnd.slice(0, 4));
  const candidates: LocalDate[] = [];
  const years = date.shortYear && date.year !== null ? [date.year - 100, date.year, date.year + 100] : [endYear - 1, endYear, endYear + 1];
  for (const y of years) {
    if (!validDay(y, date.month, date.day)) continue;
    const candidate = fromParts(y, date.month, date.day);
    const n = toDayNumber(candidate);
    if (n >= lo && n <= hi) candidates.push(candidate);
  }
  if (candidates.length === 1) return candidates[0] ?? null;
  if (date.shortYear && date.year !== null) return fromParts(date.year, date.month, date.day);
  return null;
}

/** Find every date in a piece of text, with its position. */
export function datesInText(text: string, order: CsvDateOrder = "dmy"): { date: PartialDate; index: number; raw: string }[] {
  const found: { date: PartialDate; index: number; raw: string }[] = [];
  for (const match of text.matchAll(DATE_IN_TEXT)) {
    const raw = match[0];
    const date = readPartialDate(raw, order);
    if (date) found.push({ date, index: match.index ?? 0, raw });
  }
  return found;
}

// ── Amounts ──────────────────────────────────────────────────────────────────

export type AmountMarker = "CR" | "DR" | "minus" | null;

export interface PrintedAmount {
  readonly magnitude: number;
  /** CR / DR as printed; D and OD (overdrawn) are read as DR; minus covers "-" and brackets. */
  readonly marker: AmountMarker;
}

const POINT_AMOUNT = /^[-+(]?\s*[£$€]?\s*-?\s*\d{1,3}(?:,?\d{3})*\.\d{2}\s*\)?\s*-?\s*(?:CR|DR|OD|D|C)?\.?$/i;
const COMMA_AMOUNT = /^[-+(]?\s*[£$€]?\s*-?\s*\d{1,3}(?:[.\s]?\d{3})*,\d{2}\s*\)?\s*-?\s*(?:CR|DR|OD|D|C)?\.?$/i;

/** True when the text is a money amount written with two decimals. */
export function isAmountText(text: string, decimal: "." | "," = "."): boolean {
  const t = text.trim();
  return (decimal === "." ? POINT_AMOUNT : COMMA_AMOUNT).test(t);
}

/** Read a printed amount. Throws ValueError for anything else. */
export function readPrintedAmount(text: string, currency: CurrencyCode, decimal: "." | "," = "."): PrintedAmount {
  if (!isAmountText(text, decimal)) throw new ValueError(`"${text}" is not an amount`);
  let t = text.trim().replace(/\.$/, "");
  let suffix: "CR" | "DR" | null = null;
  const marker = /\s*(CR|DR|OD|D|C)$/i.exec(t);
  if (marker) {
    const word = (marker[1] ?? "").toUpperCase();
    suffix = word === "CR" || word === "C" ? "CR" : "DR";
    t = t.slice(0, marker.index).trim();
  }
  if (decimal === ",") t = t.replace(/[.\s](?=\d{3}\b)/g, "").replace(",", ".");
  const value = readAmount(t, currency, ".");
  const minus = value.minus;
  return { magnitude: value.magnitude, marker: suffix ?? (minus ? "minus" : null) };
}

/** Which decimal separator the document uses, by counting both forms. */
export function detectDecimalSeparator(texts: readonly string[]): "." | "," {
  let point = 0;
  let comma = 0;
  for (const text of texts) {
    if (POINT_AMOUNT.test(text.trim())) point += 1;
    else if (COMMA_AMOUNT.test(text.trim())) comma += 1;
  }
  return comma > point ? "," : ".";
}

/**
 * A printed balance in the account's own convention: for a bank account,
 * money held is positive and an overdraft negative; for a card, the amount
 * owed is positive and a credit balance negative (PRD §4.2, §5).
 */
export function signedBalance(amount: PrintedAmount, owed: boolean): number {
  const negative = owed ? amount.marker === "CR" || amount.marker === "minus" : amount.marker === "DR" || amount.marker === "minus";
  return negative ? -amount.magnitude : amount.magnitude;
}

/** Days between two dates (b − a). */
export function spanDays(a: LocalDate, b: LocalDate): number {
  return toDayNumber(b) - toDayNumber(a);
}
