/**
 * Reading individual values from statement files: amounts, dates and text.
 * Every function either returns an exact value or throws a ValueError with a
 * plain reason; nothing is guessed (PRD §4.1 "never invent dates", §7.1
 * reconcile to the penny).
 */
import { fromParts, InvalidDateError, type LocalDate } from "../dates";
import { AmountFormatError, type CurrencyCode, parseAmount, PrecisionError } from "../money";
import { DESCRIPTION_MAX_LENGTH, type CsvDateOrder } from "../workspace/schema";

export class ValueError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ValueError";
  }
}

const CONTROL = /[\u0000-\u001f\u007f]+/g;

/** Collapse whitespace and remove control characters; limit length. */
export function cleanText(value: string, max = DESCRIPTION_MAX_LENGTH): string {
  const cleaned = value.normalize("NFC").replace(CONTROL, " ").replace(/\s+/g, " ").trim();
  return [...cleaned].slice(0, max).join("");
}

const CURRENCY_SYMBOLS = /[£$€¥₵₦]|GBP|USD|EUR|GHS/gi;

/**
 * Parse an amount as written in a statement: "1,234.56", "-12.30", "(12.30)",
 * "12.30 CR", "12.30DR", "£12.30", "+5.00". Returns signed minor units where
 * CR / brackets / minus are reported as `negative` flags for the caller to
 * interpret, because what "CR" means depends on the column and account type.
 */
export interface StatementAmount {
  /** Absolute value in minor units. */
  readonly magnitude: number;
  /** True for a leading minus or brackets. */
  readonly minus: boolean;
  /** "CR" / "DR" suffix or prefix, if present. */
  readonly marker: "CR" | "DR" | null;
}

export function readAmount(raw: string, currency: CurrencyCode, decimalSeparator: "." | "," = "."): StatementAmount {
  let text = raw.trim();
  if (text === "") throw new ValueError("the amount is empty");
  let marker: "CR" | "DR" | null = null;
  const markerMatch = /^(CR|DR)\s*(.+)$/i.exec(text) ?? /^(.+?)\s*(CR|DR)$/i.exec(text);
  if (markerMatch) {
    const [, a = "", b = ""] = markerMatch;
    const isPrefix = /^(CR|DR)$/i.test(a);
    marker = (isPrefix ? a : b).toUpperCase() as "CR" | "DR";
    text = (isPrefix ? b : a).trim();
  }
  let minus = false;
  if (/^\(.*\)$/.test(text)) {
    minus = true;
    text = text.slice(1, -1).trim();
  }
  text = text.replace(CURRENCY_SYMBOLS, "").trim();
  if (text.startsWith("-")) {
    minus = !minus;
    text = text.slice(1).trim();
  } else if (text.startsWith("+")) {
    text = text.slice(1).trim();
  }
  text = text.replace(CURRENCY_SYMBOLS, "").trim();
  if (text.endsWith("-")) {
    // Trailing minus ("12.30-") used by some exports.
    minus = !minus;
    text = text.slice(0, -1).trim();
  }
  try {
    const value = parseAmount(text, currency, { decimalSeparator });
    if (value.minor < 0) throw new ValueError(`"${raw}" is not a valid amount`);
    return { magnitude: value.minor, minus, marker };
  } catch (error) {
    if (error instanceof PrecisionError) throw new ValueError(`"${raw}" has more decimal places than ${currency} allows`);
    if (error instanceof AmountFormatError || error instanceof ValueError) throw new ValueError(`"${raw}" is not a valid amount`);
    throw error;
  }
}

/** Signed amount where minus or brackets mean negative. CR/DR markers are refused (ambiguous). */
export function readSignedAmount(raw: string, currency: CurrencyCode, decimalSeparator: "." | "," = "."): number {
  const value = readAmount(raw, currency, decimalSeparator);
  if (value.marker) throw new ValueError(`"${raw}" uses ${value.marker}; enter the amount as a positive or negative number instead`);
  return value.minus ? -value.magnitude : value.magnitude;
}

/** A positive amount for a "Money in" or "Money out" column. Zero is allowed only when explicitly written. */
export function readPositiveAmount(raw: string, currency: CurrencyCode, decimalSeparator: "." | "," = "."): number {
  const value = readAmount(raw, currency, decimalSeparator);
  if (value.minus) throw new ValueError(`"${raw}" is negative; Money in and Money out are written as positive amounts`);
  if (value.marker) throw new ValueError(`"${raw}" uses ${value.marker}; Money in and Money out are written as plain amounts`);
  return value.magnitude;
}

const MONTH_NAMES = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];

/** "Jan", "Sept" or "January" → 1–12; anything else → null. */
function monthNumber(name: string): number | null {
  const lower = name.toLowerCase();
  const index = MONTH_NAMES.findIndex((full) => full === lower || full.slice(0, 3) === lower || (full === "september" && lower === "sept"));
  return index >= 0 ? index + 1 : null;
}

/**
 * Read a date written as dd/mm/yyyy (or with - or .), yyyy-mm-dd, or
 * "5 Jan 2024" / "05-Jan-2024". Two-digit years are refused rather than
 * guessed. `order` decides between day-first and month-first numeric dates.
 */
export function readDate(raw: string, order: CsvDateOrder = "dmy"): LocalDate {
  const text = raw.trim();
  if (text === "") throw new ValueError("the date is empty");
  try {
    const iso = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(text);
    if (iso) return fromParts(Number(iso[1]), Number(iso[2]), Number(iso[3]));
    const named = /^(\d{1,2})[\s\-./]+([A-Za-z]{3,9})[\s\-./,]+(\d{2,4})$/.exec(text);
    if (named) {
      const month = monthNumber(named[2] ?? "");
      if (!month) throw new ValueError(`"${raw}" has a month name that isn't recognised`);
      const year = named[3] ?? "";
      if (year.length !== 4) throw new ValueError(`"${raw}" has a two-digit year; use the full year, e.g. 2025`);
      return fromParts(Number(year), month, Number(named[1]));
    }
    const numeric = /^(\d{1,4})[/.\-](\d{1,2})[/.\-](\d{1,4})$/.exec(text);
    if (numeric) {
      const [a, b, c] = [numeric[1] ?? "", numeric[2] ?? "", numeric[3] ?? ""];
      if (order === "ymd") {
        if (a.length !== 4) throw new ValueError(`"${raw}" doesn't start with a four-digit year`);
        return fromParts(Number(a), Number(b), Number(c));
      }
      if (c.length !== 4) throw new ValueError(`"${raw}" has a two-digit year; use the full year, e.g. 2025`);
      return order === "dmy" ? fromParts(Number(c), Number(b), Number(a)) : fromParts(Number(c), Number(a), Number(b));
    }
  } catch (error) {
    if (error instanceof InvalidDateError) throw new ValueError(`"${raw}" is not a real date`);
    throw error;
  }
  throw new ValueError(`"${raw}" is not a date the app can read; use dd/mm/yyyy`);
}

/** Digits only, for account and card numbers. */
export function digitsOnly(raw: string): string {
  return raw.replace(/\D/g, "");
}
