/**
 * Exact money arithmetic in integer minor units.
 *
 * Rules (PRD §2.1, §7.1, Appendix A):
 *  - An amount is an integer number of minor units plus an ISO currency code.
 *  - Floating-point arithmetic is never used for money. Multiplication and
 *    division go through BigInt with an explicit, named rounding mode.
 *  - Amounts in different currencies are never combined implicitly; that is
 *    an error, not a silent conversion (PRD §2.2 "never invent conversions").
 *  - Values outside the JavaScript safe-integer range are rejected rather
 *    than losing precision.
 */
import { type CurrencyCode, minorUnitExponent, toCurrencyCode } from "./currency";

export interface Money {
  /** Signed integer count of minor units (e.g. pence). */
  readonly minor: number;
  readonly currency: CurrencyCode;
}

export type RoundingMode =
  /** Round half away from zero (common commercial rounding). */
  | "half-up"
  /** Round half to even (banker's rounding). */
  | "half-even"
  /** Toward negative infinity. */
  | "floor"
  /** Toward positive infinity. */
  | "ceil"
  /** Toward zero (truncate). */
  | "down";

export class CurrencyMismatchError extends Error {
  constructor(a: CurrencyCode, b: CurrencyCode) {
    super(`Cannot combine ${a} and ${b} amounts without an explicit, dated exchange rate.`);
    this.name = "CurrencyMismatchError";
  }
}

export class MoneyRangeError extends Error {
  constructor(detail: string) {
    super(`Amount is outside the supported range: ${detail}`);
    this.name = "MoneyRangeError";
  }
}

export class AmountFormatError extends Error {
  constructor(input: string, reason: string) {
    super(`"${input}" is not a valid amount: ${reason}`);
    this.name = "AmountFormatError";
  }
}

export class PrecisionError extends Error {
  constructor(input: string, currency: CurrencyCode, exponent: number) {
    super(
      `"${input}" has more decimal places than ${currency} allows (${exponent}). ` +
        `Supply a rounding mode if rounding is intended.`,
    );
    this.name = "PrecisionError";
  }
}

const MAX_SAFE = BigInt(Number.MAX_SAFE_INTEGER);
const MIN_SAFE = BigInt(Number.MIN_SAFE_INTEGER);

function checkedNumber(value: bigint, context: string): number {
  if (value > MAX_SAFE || value < MIN_SAFE) throw new MoneyRangeError(context);
  return Number(value);
}

function make(minor: number, currency: CurrencyCode): Money {
  if (!Number.isSafeInteger(minor)) {
    throw new MoneyRangeError(`${minor} is not a safe integer number of minor units`);
  }
  // Normalise -0 so equality and serialisation are stable.
  return Object.freeze({ minor: minor === 0 ? 0 : minor, currency });
}

/** Create an amount from an integer number of minor units. */
export function money(minor: number, currency: CurrencyCode | string): Money {
  return make(minor, toCurrencyCode(currency));
}

export function zero(currency: CurrencyCode | string): Money {
  return make(0, toCurrencyCode(currency));
}

function assertSameCurrency(a: Money, b: Money): void {
  if (a.currency !== b.currency) throw new CurrencyMismatchError(a.currency, b.currency);
}

export function add(a: Money, b: Money): Money {
  assertSameCurrency(a, b);
  return make(checkedNumber(BigInt(a.minor) + BigInt(b.minor), "sum"), a.currency);
}

export function subtract(a: Money, b: Money): Money {
  assertSameCurrency(a, b);
  return make(checkedNumber(BigInt(a.minor) - BigInt(b.minor), "difference"), a.currency);
}

export function negate(a: Money): Money {
  return make(-a.minor, a.currency);
}

export function abs(a: Money): Money {
  return make(Math.abs(a.minor), a.currency);
}

/**
 * Sum a list of amounts in one currency. An empty list needs the currency
 * stated explicitly so that "no amounts" is never confused across currencies.
 */
export function sum(amounts: readonly Money[], currency: CurrencyCode | string): Money {
  const code = toCurrencyCode(currency);
  let total = 0n;
  for (const amount of amounts) {
    if (amount.currency !== code) throw new CurrencyMismatchError(code, amount.currency);
    total += BigInt(amount.minor);
  }
  return make(checkedNumber(total, "sum"), code);
}

export function compare(a: Money, b: Money): -1 | 0 | 1 {
  assertSameCurrency(a, b);
  return a.minor < b.minor ? -1 : a.minor > b.minor ? 1 : 0;
}

export function equals(a: Money, b: Money): boolean {
  return a.currency === b.currency && a.minor === b.minor;
}

export const isZero = (a: Money): boolean => a.minor === 0;
export const isNegative = (a: Money): boolean => a.minor < 0;
export const isPositive = (a: Money): boolean => a.minor > 0;

/** Divide two BigInts (denominator > 0) with an explicit rounding mode. */
export function divideRounded(numerator: bigint, denominator: bigint, mode: RoundingMode): bigint {
  if (denominator === 0n) throw new RangeError("Division by zero");
  if (denominator < 0n) {
    numerator = -numerator;
    denominator = -denominator;
  }
  const quotient = numerator / denominator; // truncates toward zero
  const remainder = numerator % denominator;
  if (remainder === 0n) return quotient;
  const sign = numerator < 0n ? -1n : 1n;
  const twiceRemainder = (remainder < 0n ? -remainder : remainder) * 2n;
  switch (mode) {
    case "down":
      return quotient;
    case "floor":
      return numerator < 0n ? quotient - 1n : quotient;
    case "ceil":
      return numerator > 0n ? quotient + 1n : quotient;
    case "half-up":
      return twiceRemainder >= denominator ? quotient + sign : quotient;
    case "half-even":
      if (twiceRemainder > denominator) return quotient + sign;
      if (twiceRemainder < denominator) return quotient;
      return quotient % 2n === 0n ? quotient : quotient + sign;
  }
}

interface ParsedDecimal {
  negative: boolean;
  integerDigits: string;
  fractionDigits: string;
}

const PLAIN_DECIMAL = /^([+-])?(\d+)(?:\.(\d+))?$/;

/** Parse a plain decimal string ("-12.345") into its parts. */
export function parseDecimalParts(text: string): ParsedDecimal {
  const match = PLAIN_DECIMAL.exec(text.trim());
  if (!match) throw new AmountFormatError(text, "expected digits with an optional sign and decimal point");
  return {
    negative: match[1] === "-",
    integerDigits: match[2] ?? "0",
    fractionDigits: match[3] ?? "",
  };
}

/** Represent a decimal string exactly as numerator / 10^scale. */
export function decimalToFraction(text: string): { numerator: bigint; denominator: bigint } {
  const { negative, integerDigits, fractionDigits } = parseDecimalParts(text);
  const magnitude = BigInt(integerDigits + fractionDigits);
  return {
    numerator: negative ? -magnitude : magnitude,
    denominator: 10n ** BigInt(fractionDigits.length),
  };
}

export interface ParseAmountOptions {
  /** Decimal separator used in the source text. Default ".". */
  decimalSeparator?: "." | ",";
  /**
   * Rounding to apply when the text has more decimal places than the
   * currency allows. Omit to reject such input (the safe default for
   * statement amounts, which must reconcile to the penny — PRD §7.1).
   */
  rounding?: RoundingMode;
}

/**
 * Parse a human-written amount such as "1,234.56", "-0.05" or "1.234,56"
 * (with decimalSeparator ","). Thousands separators must be correctly
 * grouped. Currency symbols, "CR"/"DR" markers and brackets are handled by
 * the statement parsers, not here.
 */
export function parseAmount(
  text: string,
  currency: CurrencyCode | string,
  options: ParseAmountOptions = {},
): Money {
  const code = toCurrencyCode(currency);
  const decimalSeparator = options.decimalSeparator ?? ".";
  const trimmed = text.trim();
  if (trimmed === "") throw new AmountFormatError(text, "it is empty");

  const groupSeparators = decimalSeparator === "." ? "[, '\u00A0]" : "[. '\u00A0]";
  const decimalPattern = decimalSeparator === "." ? "\\." : ",";
  const grouped = new RegExp(
    `^([+-])?(\\d{1,3}(?:(${groupSeparators})\\d{3})(?:\\3\\d{3})*|\\d+)(?:${decimalPattern}(\\d+))?$`,
  );
  const match = grouped.exec(trimmed);
  if (!match) {
    throw new AmountFormatError(text, "use digits, an optional sign, correct thousands grouping and one decimal separator");
  }
  const negative = match[1] === "-";
  const integerDigits = (match[2] ?? "0").replace(/[^\d]/g, "");
  const fractionDigits = match[4] ?? "";

  const exponent = minorUnitExponent(code);
  let minor: bigint;
  if (fractionDigits.length <= exponent) {
    minor = BigInt(integerDigits + fractionDigits.padEnd(exponent, "0"));
  } else if (options.rounding) {
    const scaled = BigInt(integerDigits + fractionDigits);
    minor = divideRounded(scaled, 10n ** BigInt(fractionDigits.length - exponent), options.rounding);
  } else {
    throw new PrecisionError(text, code, exponent);
  }
  return make(checkedNumber(negative ? -minor : minor, text), code);
}

/** Multiply by an exact fraction (e.g. an annual rate / 12) with explicit rounding. */
export function multiplyFraction(
  amount: Money,
  numerator: bigint,
  denominator: bigint,
  rounding: RoundingMode,
): Money {
  const result = divideRounded(BigInt(amount.minor) * numerator, denominator, rounding);
  return make(checkedNumber(result, "product"), amount.currency);
}

/** Multiply by an exact decimal factor written as a string, e.g. "0.04". */
export function multiplyDecimal(amount: Money, factor: string, rounding: RoundingMode): Money {
  const { numerator, denominator } = decimalToFraction(factor);
  return multiplyFraction(amount, numerator, denominator, rounding);
}

/**
 * Convert using an explicit exchange rate expressed as units of the target
 * currency per one unit of the source currency (e.g. GBP per 1 GHS).
 * Callers must store the rate's date and source alongside the result
 * (PRD §2.2); this function only does the exact arithmetic.
 */
export function convert(
  amount: Money,
  ratePerSourceUnit: string,
  target: CurrencyCode | string,
  rounding: RoundingMode,
): Money {
  const targetCode = toCurrencyCode(target);
  const { numerator, denominator } = decimalToFraction(ratePerSourceUnit);
  if (numerator <= 0n) throw new RangeError("Exchange rate must be positive");
  const sourceScale = 10n ** BigInt(minorUnitExponent(amount.currency));
  const targetScale = 10n ** BigInt(minorUnitExponent(targetCode));
  const result = divideRounded(
    BigInt(amount.minor) * numerator * targetScale,
    denominator * sourceScale,
    rounding,
  );
  return make(checkedNumber(result, "converted amount"), targetCode);
}

/**
 * Split an amount into parts proportional to integer weights so that the
 * parts always sum exactly to the original (largest-remainder method; ties go
 * to the earliest part). Used for transaction splits (PRD Appendix A:
 * "Transaction parts sum to the source amount").
 */
export function allocate(amount: Money, weights: readonly number[]): Money[] {
  if (weights.length === 0) throw new RangeError("At least one weight is required");
  if (weights.some((w) => !Number.isSafeInteger(w) || w < 0)) {
    throw new RangeError("Weights must be non-negative integers");
  }
  const totalWeight = weights.reduce((acc, w) => acc + BigInt(w), 0n);
  if (totalWeight === 0n) throw new RangeError("Weights must not all be zero");

  const sign = amount.minor < 0 ? -1n : 1n;
  const magnitude = BigInt(Math.abs(amount.minor));
  const shares = weights.map((w, index) => {
    const exact = magnitude * BigInt(w);
    return { index, base: exact / totalWeight, remainder: exact % totalWeight };
  });
  let leftover = magnitude - shares.reduce((acc, s) => acc + s.base, 0n);
  const order = [...shares].sort((a, b) =>
    a.remainder === b.remainder ? a.index - b.index : a.remainder > b.remainder ? -1 : 1,
  );
  const extra = new Set<number>();
  for (const share of order) {
    if (leftover === 0n) break;
    extra.add(share.index);
    leftover -= 1n;
  }
  return shares.map((s) =>
    make(Number(sign * (s.base + (extra.has(s.index) ? 1n : 0n))), amount.currency),
  );
}

/** Exact decimal string such as "-1234.56" (no grouping, no symbol). */
export function toDecimalString(amount: Money): string {
  const exponent = minorUnitExponent(amount.currency);
  const negative = amount.minor < 0;
  const digits = Math.abs(amount.minor).toString();
  if (exponent === 0) return (negative ? "-" : "") + digits;
  const padded = digits.padStart(exponent + 1, "0");
  const integerPart = padded.slice(0, -exponent);
  const fractionPart = padded.slice(-exponent);
  return `${negative ? "-" : ""}${integerPart}.${fractionPart}`;
}

export interface FormatMoneyOptions {
  locale?: string;
  /** "symbol" → £1,234.56, "code" → GBP 1,234.56 */
  currencyDisplay?: "symbol" | "code" | "narrowSymbol";
  signDisplay?: "auto" | "always" | "exceptZero" | "never";
}

/**
 * Format for display. Uses the exact decimal string (not a float) so very
 * large amounts are never rounded by binary floating point.
 */
export function formatMoney(amount: Money, options: FormatMoneyOptions = {}): string {
  const exponent = minorUnitExponent(amount.currency);
  const formatter = new Intl.NumberFormat(options.locale ?? "en-GB", {
    style: "currency",
    currency: amount.currency,
    currencyDisplay: options.currencyDisplay ?? "symbol",
    signDisplay: options.signDisplay ?? "auto",
    minimumFractionDigits: exponent,
    maximumFractionDigits: exponent,
  });
  return formatter.format(toDecimalString(amount) as Intl.StringNumericLiteral);
}

/** JSON-safe plain form for storage and export. */
export interface MoneyRecord {
  minor: number;
  currency: string;
}

export function toRecord(amount: Money): MoneyRecord {
  return { minor: amount.minor, currency: amount.currency };
}

/** Validate untrusted stored data back into a Money value. */
export function fromRecord(record: unknown): Money {
  if (typeof record !== "object" || record === null) {
    throw new AmountFormatError(String(record), "expected an object with minor and currency");
  }
  const { minor, currency } = record as Record<string, unknown>;
  if (typeof minor !== "number" || typeof currency !== "string") {
    throw new AmountFormatError(JSON.stringify(record), "expected numeric minor and string currency");
  }
  return money(minor, currency);
}
