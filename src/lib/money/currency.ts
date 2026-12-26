/**
 * ISO 4217 currency codes and their minor-unit exponents.
 *
 * PRD §2.1: "Financial data must be recorded in native currency using exact
 * minor units." Every amount in the system is an integer count of the
 * currency's minor unit (pence for GBP, pesewas for GHS, yen for JPY).
 *
 * Exponents follow the ISO 4217 list. Most currencies use 2; the exceptions
 * are listed explicitly so they can be reviewed.
 */

const ZERO_DECIMAL = [
  "BIF", "CLP", "DJF", "GNF", "ISK", "JPY", "KMF", "KRW", "PYG", "RWF",
  "UGX", "UYI", "VND", "VUV", "XAF", "XOF", "XPF",
] as const;

const THREE_DECIMAL = ["BHD", "IQD", "JOD", "KWD", "LYD", "OMR", "TND"] as const;

const FOUR_DECIMAL = ["CLF", "UYW"] as const;

const TWO_DECIMAL = [
  "AED", "AFN", "ALL", "AMD", "AOA", "ARS", "AUD", "AWG", "AZN", "BAM",
  "BBD", "BDT", "BGN", "BMD", "BND", "BOB", "BRL", "BSD", "BTN", "BWP",
  "BYN", "BZD", "CAD", "CDF", "CHF", "CNY", "COP", "CRC", "CUP", "CVE",
  "CZK", "DKK", "DOP", "DZD", "EGP", "ERN", "ETB", "EUR", "FJD", "FKP",
  "GBP", "GEL", "GHS", "GIP", "GMD", "GTQ", "GYD", "HKD", "HNL", "HTG",
  "HUF", "IDR", "ILS", "INR", "IRR", "JMD", "KES", "KGS", "KHR", "KPW",
  "KYD", "KZT", "LAK", "LBP", "LKR", "LRD", "LSL", "MAD", "MDL", "MGA",
  "MKD", "MMK", "MNT", "MOP", "MRU", "MUR", "MVR", "MWK", "MXN", "MYR",
  "MZN", "NAD", "NGN", "NIO", "NOK", "NPR", "NZD", "PAB", "PEN", "PGK",
  "PHP", "PKR", "PLN", "QAR", "RON", "RSD", "RUB", "SAR", "SBD", "SCR",
  "SDG", "SEK", "SGD", "SHP", "SLE", "SOS", "SRD", "SSP", "STN", "SVC",
  "SYP", "SZL", "THB", "TJS", "TMT", "TOP", "TRY", "TTD", "TWD", "TZS",
  "UAH", "USD", "UYU", "UZS", "VES", "WST", "XCD", "YER", "ZAR", "ZMW",
  "ZWG",
] as const;

export type CurrencyCode =
  | (typeof ZERO_DECIMAL)[number]
  | (typeof TWO_DECIMAL)[number]
  | (typeof THREE_DECIMAL)[number]
  | (typeof FOUR_DECIMAL)[number];

const EXPONENTS: ReadonlyMap<string, number> = new Map<string, number>([
  ...ZERO_DECIMAL.map((c) => [c, 0] as const),
  ...TWO_DECIMAL.map((c) => [c, 2] as const),
  ...THREE_DECIMAL.map((c) => [c, 3] as const),
  ...FOUR_DECIMAL.map((c) => [c, 4] as const),
]);

/** The household's principal reporting currency (PRD §2.2). */
export const REPORTING_CURRENCY: CurrencyCode = "GBP";

export class UnknownCurrencyError extends Error {
  constructor(code: string) {
    super(`Unknown currency code "${code}". Use a three-letter ISO 4217 code such as GBP or GHS.`);
    this.name = "UnknownCurrencyError";
  }
}

export function isCurrencyCode(value: string): value is CurrencyCode {
  return EXPONENTS.has(value);
}

/** Validate and normalise a currency code (case-insensitive input). */
export function toCurrencyCode(value: string): CurrencyCode {
  const upper = value.trim().toUpperCase();
  if (!isCurrencyCode(upper)) throw new UnknownCurrencyError(value);
  return upper;
}

/** Number of decimal places of the currency's minor unit. */
export function minorUnitExponent(code: CurrencyCode): number {
  const exponent = EXPONENTS.get(code);
  if (exponent === undefined) throw new UnknownCurrencyError(code);
  return exponent;
}

export function allCurrencyCodes(): CurrencyCode[] {
  return [...EXPONENTS.keys()].sort() as CurrencyCode[];
}
