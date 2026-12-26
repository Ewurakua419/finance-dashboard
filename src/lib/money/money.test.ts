import { describe, expect, it } from "vitest";
import {
  AmountFormatError,
  CurrencyMismatchError,
  MoneyRangeError,
  PrecisionError,
  UnknownCurrencyError,
  abs,
  add,
  allCurrencyCodes,
  allocate,
  compare,
  convert,
  decimalToFraction,
  divideRounded,
  equals,
  formatMoney,
  fromRecord,
  isNegative,
  isPositive,
  isZero,
  minorUnitExponent,
  money,
  multiplyDecimal,
  multiplyFraction,
  negate,
  parseAmount,
  subtract,
  sum,
  toCurrencyCode,
  toDecimalString,
  toRecord,
  zero,
  type RoundingMode,
} from "./index";

const gbp = (minor: number) => money(minor, "GBP");

describe("currency codes", () => {
  it("knows minor-unit exponents including the non-2 exceptions", () => {
    expect(minorUnitExponent("GBP")).toBe(2);
    expect(minorUnitExponent("GHS")).toBe(2);
    expect(minorUnitExponent("JPY")).toBe(0);
    expect(minorUnitExponent("KWD")).toBe(3);
    expect(minorUnitExponent("CLF")).toBe(4);
  });

  it("normalises case and whitespace, rejects unknown codes", () => {
    expect(toCurrencyCode(" gbp ")).toBe("GBP");
    expect(() => toCurrencyCode("XYZ")).toThrow(UnknownCurrencyError);
    expect(() => toCurrencyCode("")).toThrow(UnknownCurrencyError);
  });

  it("has no duplicate codes and every code is three upper-case letters", () => {
    const codes = allCurrencyCodes();
    expect(new Set(codes).size).toBe(codes.length);
    for (const code of codes) expect(code).toMatch(/^[A-Z]{3}$/);
    expect(codes.length).toBeGreaterThan(150);
  });
});

describe("construction and basic arithmetic", () => {
  it("creates immutable values and normalises negative zero", () => {
    const m = gbp(-0);
    expect(Object.is(m.minor, 0)).toBe(true);
    expect(Object.isFrozen(m)).toBe(true);
  });

  it("rejects non-integer and unsafe minor units", () => {
    expect(() => gbp(1.5)).toThrow(MoneyRangeError);
    expect(() => gbp(Number.MAX_SAFE_INTEGER + 1)).toThrow(MoneyRangeError);
    expect(() => gbp(Number.NaN)).toThrow(MoneyRangeError);
  });

  it("adds, subtracts, negates and takes absolute values exactly", () => {
    // 0.1 + 0.2 is the classic float failure; in pence it is exact.
    expect(add(gbp(10), gbp(20))).toEqual(gbp(30));
    expect(subtract(gbp(500), gbp(750))).toEqual(gbp(-250));
    expect(negate(gbp(250))).toEqual(gbp(-250));
    expect(abs(gbp(-250))).toEqual(gbp(250));
  });

  it("never combines different currencies implicitly", () => {
    expect(() => add(gbp(1), money(1, "GHS"))).toThrow(CurrencyMismatchError);
    expect(() => subtract(gbp(1), money(1, "USD"))).toThrow(CurrencyMismatchError);
    expect(() => compare(gbp(1), money(1, "EUR"))).toThrow(CurrencyMismatchError);
    expect(() => sum([gbp(1), money(1, "GHS")], "GBP")).toThrow(CurrencyMismatchError);
  });

  it("detects overflow instead of losing precision", () => {
    const big = gbp(Number.MAX_SAFE_INTEGER);
    expect(() => add(big, gbp(1))).toThrow(MoneyRangeError);
    expect(() => subtract(gbp(Number.MIN_SAFE_INTEGER), gbp(1))).toThrow(MoneyRangeError);
  });

  it("sums lists, including an empty list with an explicit currency", () => {
    expect(sum([gbp(100), gbp(-30), gbp(5)], "GBP")).toEqual(gbp(75));
    expect(sum([], "GBP")).toEqual(zero("GBP"));
  });

  it("compares and classifies", () => {
    expect(compare(gbp(1), gbp(2))).toBe(-1);
    expect(compare(gbp(2), gbp(2))).toBe(0);
    expect(compare(gbp(3), gbp(2))).toBe(1);
    expect(equals(gbp(2), gbp(2))).toBe(true);
    expect(equals(gbp(2), money(2, "USD"))).toBe(false);
    expect(isZero(zero("GBP"))).toBe(true);
    expect(isNegative(gbp(-1))).toBe(true);
    expect(isPositive(gbp(1))).toBe(true);
  });
});

describe("rounding", () => {
  // value = numerator / 10, so 25 → 2.5 etc.
  const cases: Array<[number, Record<RoundingMode, number>]> = [
    [25, { "half-up": 3, "half-even": 2, floor: 2, ceil: 3, down: 2 }],
    [35, { "half-up": 4, "half-even": 4, floor: 3, ceil: 4, down: 3 }],
    [-25, { "half-up": -3, "half-even": -2, floor: -3, ceil: -2, down: -2 }],
    [24, { "half-up": 2, "half-even": 2, floor: 2, ceil: 3, down: 2 }],
    [26, { "half-up": 3, "half-even": 3, floor: 2, ceil: 3, down: 2 }],
    [-26, { "half-up": -3, "half-even": -3, floor: -3, ceil: -2, down: -2 }],
    [20, { "half-up": 2, "half-even": 2, floor: 2, ceil: 2, down: 2 }],
  ];
  for (const [numerator, expected] of cases) {
    for (const [mode, result] of Object.entries(expected) as Array<[RoundingMode, number]>) {
      it(`${numerator}/10 with ${mode} → ${result}`, () => {
        expect(divideRounded(BigInt(numerator), 10n, mode)).toBe(BigInt(result));
      });
    }
  }

  it("handles negative denominators and rejects division by zero", () => {
    expect(divideRounded(25n, -10n, "half-up")).toBe(-3n);
    expect(() => divideRounded(1n, 0n, "half-up")).toThrow(RangeError);
  });
});

describe("parsing amounts", () => {
  it("parses plain, signed and grouped amounts", () => {
    expect(parseAmount("1234.56", "GBP")).toEqual(gbp(123456));
    expect(parseAmount("1,234.56", "GBP")).toEqual(gbp(123456));
    expect(parseAmount("-0.05", "GBP")).toEqual(gbp(-5));
    expect(parseAmount("+12", "GBP")).toEqual(gbp(1200));
    expect(parseAmount("12.5", "GBP")).toEqual(gbp(1250));
    expect(parseAmount("1 234 567.00", "GBP")).toEqual(gbp(123456700));
    expect(parseAmount("  7.10  ", "GBP")).toEqual(gbp(710));
  });

  it("supports comma decimal separators", () => {
    expect(parseAmount("1.234,56", "EUR", { decimalSeparator: "," })).toEqual(money(123456, "EUR"));
    expect(parseAmount("0,5", "EUR", { decimalSeparator: "," })).toEqual(money(50, "EUR"));
  });

  it("respects currency exponents", () => {
    expect(parseAmount("1500", "JPY")).toEqual(money(1500, "JPY"));
    expect(parseAmount("1.234", "KWD")).toEqual(money(1234, "KWD"));
    expect(() => parseAmount("1.5", "JPY")).toThrow(PrecisionError);
  });

  it("rejects extra precision unless a rounding mode is given", () => {
    expect(() => parseAmount("1.005", "GBP")).toThrow(PrecisionError);
    expect(parseAmount("1.005", "GBP", { rounding: "half-up" })).toEqual(gbp(101));
    expect(parseAmount("1.005", "GBP", { rounding: "half-even" })).toEqual(gbp(100));
    expect(parseAmount("-1.005", "GBP", { rounding: "half-up" })).toEqual(gbp(-101));
  });

  it("rejects malformed input with a plain-English error", () => {
    for (const bad of ["", "abc", "1,23.00", "12,34", "1.2.3", "£12", "12-", "(12.00)", "1,234,56", "1,234 567"]) {
      expect(() => parseAmount(bad, "GBP"), bad).toThrow(AmountFormatError);
    }
  });

  it("rejects amounts beyond the safe range", () => {
    expect(() => parseAmount("999999999999999999.99", "GBP")).toThrow(MoneyRangeError);
  });

  it("parses decimal fractions exactly", () => {
    expect(decimalToFraction("0.04")).toEqual({ numerator: 4n, denominator: 100n });
    expect(decimalToFraction("-1.5")).toEqual({ numerator: -15n, denominator: 10n });
    expect(() => decimalToFraction("4%")).toThrow(AmountFormatError);
  });
});

describe("multiplication and PRD reference fixtures", () => {
  it("reproduces the R9-D mortgage fixture to the penny (4% p.a., monthly approximation)", () => {
    // £250,000 loan, £1,500 end-of-month instalment, interest = balance × 0.04 / 12, half-up to the penny.
    const instalment = gbp(150_000);
    let balance = gbp(25_000_000);
    const expected = [
      { interest: 83_333, balance: 24_933_333 },
      { interest: 83_111, balance: 24_866_444 },
      { interest: 82_888, balance: 24_799_332 },
    ];
    for (const month of expected) {
      const interest = multiplyFraction(balance, 4n, 1200n, "half-up");
      expect(interest.minor).toBe(month.interest);
      balance = subtract(balance, subtract(instalment, interest));
      expect(balance.minor).toBe(month.balance);
    }
    // Equity against an unchanged £450,000 property after month 3 = £202,006.68.
    expect(subtract(gbp(45_000_000), balance)).toEqual(gbp(20_200_668));
  });

  it("reproduces the R9-E inflation fixture (£10,000 at 3% for 2 years = £10,609)", () => {
    const year1 = multiplyDecimal(gbp(1_000_000), "1.03", "half-up");
    expect(multiplyDecimal(year1, "1.03", "half-up")).toEqual(gbp(1_060_900));
  });

  it("multiplies by decimals with explicit rounding", () => {
    expect(multiplyDecimal(gbp(1000), "0.333", "half-up")).toEqual(gbp(333));
    expect(multiplyDecimal(gbp(-1000), "0.3335", "half-up")).toEqual(gbp(-334));
    expect(multiplyDecimal(gbp(1000), "0.3335", "half-even")).toEqual(gbp(334));
  });
});

describe("currency conversion", () => {
  it("converts with an explicit target-per-source rate", () => {
    // 1,000.00 GHS at 0.0625 GBP per GHS = £62.50
    expect(convert(money(100_000, "GHS"), "0.0625", "GBP", "half-up")).toEqual(gbp(6250));
  });

  it("handles differing minor-unit exponents", () => {
    // ¥10,000 at 0.0052 GBP per JPY = £52.00
    expect(convert(money(10_000, "JPY"), "0.0052", "GBP", "half-up")).toEqual(gbp(5200));
    // £52.00 at 192.31 JPY per GBP = ¥10,000.12 → ¥10,000
    expect(convert(gbp(5200), "192.31", "JPY", "half-up")).toEqual(money(10_000, "JPY"));
  });

  it("rejects zero or negative rates", () => {
    expect(() => convert(gbp(100), "0", "USD", "half-up")).toThrow(RangeError);
    expect(() => convert(gbp(100), "-1.2", "USD", "half-up")).toThrow(RangeError);
  });
});

describe("allocation (exact splits)", () => {
  it("splits so parts always sum to the source amount", () => {
    expect(allocate(gbp(100), [1, 1, 1]).map((m) => m.minor)).toEqual([34, 33, 33]);
    expect(allocate(gbp(-100), [1, 1, 1]).map((m) => m.minor)).toEqual([-34, -33, -33]);
    expect(allocate(gbp(5), [3, 7]).map((m) => m.minor)).toEqual([2, 3]);
    expect(allocate(gbp(0), [1, 2]).map((m) => m.minor)).toEqual([0, 0]);
    expect(allocate(gbp(100), [0, 1]).map((m) => m.minor)).toEqual([0, 100]);
  });

  it("holds the sum invariant across many deterministic random cases", () => {
    let seed = 12345;
    const next = () => {
      seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648;
      return seed;
    };
    for (let i = 0; i < 500; i++) {
      const amount = gbp((next() % 2_000_000) - 1_000_000);
      const weights = Array.from({ length: (next() % 6) + 1 }, () => next() % 50);
      if (weights.reduce((acc, w) => acc + w, 0) === 0) weights[0] = 1;
      const parts = allocate(amount, weights);
      expect(sum(parts, "GBP")).toEqual(amount);
      weights.forEach((w, idx) => {
        if (w === 0) expect(parts[idx]?.minor).toBe(0);
      });
    }
  });

  it("rejects invalid weights", () => {
    expect(() => allocate(gbp(1), [])).toThrow(RangeError);
    expect(() => allocate(gbp(1), [0, 0])).toThrow(RangeError);
    expect(() => allocate(gbp(1), [-1, 2])).toThrow(RangeError);
    expect(() => allocate(gbp(1), [1.5])).toThrow(RangeError);
  });
});

describe("display and serialisation", () => {
  it("produces exact decimal strings", () => {
    expect(toDecimalString(gbp(123456))).toBe("1234.56");
    expect(toDecimalString(gbp(-5))).toBe("-0.05");
    expect(toDecimalString(gbp(0))).toBe("0.00");
    expect(toDecimalString(money(1500, "JPY"))).toBe("1500");
    expect(toDecimalString(money(1, "KWD"))).toBe("0.001");
  });

  it("formats for UK display without float rounding", () => {
    expect(formatMoney(gbp(123456))).toBe("£1,234.56");
    expect(formatMoney(gbp(-5))).toBe("-£0.05");
    expect(formatMoney(gbp(Number.MAX_SAFE_INTEGER))).toBe("£90,071,992,547,409.91");
    expect(formatMoney(money(100_000, "GHS"), { currencyDisplay: "code" })).toMatch(/GHS\s?1,000\.00/);
    expect(formatMoney(gbp(500), { signDisplay: "always" })).toBe("+£5.00");
  });

  it("round-trips through a JSON-safe record and validates untrusted input", () => {
    const original = money(-98765, "GHS");
    expect(fromRecord(JSON.parse(JSON.stringify(toRecord(original))))).toEqual(original);
    expect(() => fromRecord(null)).toThrow(AmountFormatError);
    expect(() => fromRecord({ minor: "1", currency: "GBP" })).toThrow(AmountFormatError);
    expect(() => fromRecord({ minor: 1.5, currency: "GBP" })).toThrow(MoneyRangeError);
    expect(() => fromRecord({ minor: 1, currency: "ZZZ" })).toThrow(UnknownCurrencyError);
  });
});
