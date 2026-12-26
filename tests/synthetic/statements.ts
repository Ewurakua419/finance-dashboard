/**
 * Synthetic deposit-account statement generator.
 *
 * PRD §1.2: tests use separately stored synthetic data; nothing here is
 * shipped in the app. Every generated institution, merchant and account
 * label starts with "SYNTHETIC" so a fixture can never be mistaken for a
 * real record, and no realistic account numbers or sort codes are produced.
 *
 * Generated statements are internally consistent: running balances chain,
 * and closing = opening + money in − money out (PRD §4.2 deposit equation).
 */
import { type LocalDate, addDays, daysBetween, parseIsoDate } from "../../src/lib/dates";
import { type CurrencyCode, type Money, add, money, subtract, sum, toCurrencyCode } from "../../src/lib/money";
import { SeededRandom } from "./prng";

export const SYNTHETIC_MARKER = "SYNTHETIC";

const MERCHANTS_OUT = [
  "SYNTHETIC GROCER 01",
  "SYNTHETIC WATER CO",
  "SYNTHETIC ENERGY LTD",
  "SYNTHETIC TRANSIT",
  "SYNTHETIC CAFE",
  "SYNTHETIC BOOKSHOP",
  "SYNTHETIC COUNCIL TAX",
  "SYNTHETIC MOBILE",
] as const;

const PAYORS_IN = ["SYNTHETIC EMPLOYER PAYROLL", "SYNTHETIC REFUND", "SYNTHETIC INTEREST"] as const;

const TYPE_CODES_OUT = ["DD", "DEB", "SO", "CARD"] as const;

export interface SyntheticTransaction {
  date: LocalDate;
  description: string;
  typeCode: string;
  moneyIn: Money | null;
  moneyOut: Money | null;
  balance: Money;
}

export interface SyntheticStatement {
  synthetic: true;
  seed: number;
  institution: string;
  accountLabel: string;
  currency: CurrencyCode;
  periodStart: LocalDate;
  periodEnd: LocalDate;
  openingBalance: Money;
  closingBalance: Money;
  totalIn: Money;
  totalOut: Money;
  transactions: SyntheticTransaction[];
}

export interface StatementOptions {
  seed: number;
  periodStart: string;
  periodEnd: string;
  currency?: string;
  openingMinor?: number;
  transactionCount?: number;
  institution?: string;
  accountLabel?: string;
}

export function generateStatement(options: StatementOptions): SyntheticStatement {
  const rng = new SeededRandom(options.seed);
  const currency = toCurrencyCode(options.currency ?? "GBP");
  const periodStart = parseIsoDate(options.periodStart);
  const periodEnd = parseIsoDate(options.periodEnd);
  const span = daysBetween(periodStart, periodEnd);
  if (span < 0) throw new RangeError("periodEnd must be on or after periodStart");

  const count = options.transactionCount ?? 20;
  const offsets = Array.from({ length: count }, () => rng.int(0, span)).sort((a, b) => a - b);

  const openingBalance = money(options.openingMinor ?? 250_000, currency);
  let balance = openingBalance;
  const transactions: SyntheticTransaction[] = offsets.map((offset) => {
    const incoming = rng.chance(0.2);
    const amount = money(incoming ? rng.int(1_000, 300_000) : rng.int(99, 25_000), currency);
    balance = incoming ? add(balance, amount) : subtract(balance, amount);
    return {
      date: addDays(periodStart, offset),
      description: incoming ? rng.pick(PAYORS_IN) : rng.pick(MERCHANTS_OUT),
      typeCode: incoming ? "CR" : rng.pick(TYPE_CODES_OUT),
      moneyIn: incoming ? amount : null,
      moneyOut: incoming ? null : amount,
      balance,
    };
  });

  const totalIn = sum(transactions.flatMap((t) => (t.moneyIn ? [t.moneyIn] : [])), currency);
  const totalOut = sum(transactions.flatMap((t) => (t.moneyOut ? [t.moneyOut] : [])), currency);

  return {
    synthetic: true,
    seed: options.seed,
    institution: options.institution ?? `${SYNTHETIC_MARKER} BANK A`,
    accountLabel: options.accountLabel ?? `${SYNTHETIC_MARKER} CURRENT ACCOUNT`,
    currency,
    periodStart,
    periodEnd,
    openingBalance,
    closingBalance: balance,
    totalIn,
    totalOut,
    transactions,
  };
}
