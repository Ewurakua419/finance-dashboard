import { describe, expect, it } from "vitest";
import { ValueError } from "../ledger/values";
import { toCurrencyCode } from "../money";
import type { LocalDate } from "../dates";
import { datesInText, detectDecimalSeparator, isAmountText, NO_DATE_CONTEXT, readPartialDate, readPrintedAmount, resolveDate, signedBalance, spanDays, type DateContext } from "./tokens";
import { headerRole, isBoilerplate, leadingTypeCode, monthFromName, normaliseLabel, REPORT_VOCABULARY, typeCodeLabel, BALANCE_ROW, TOTAL_ROW } from "./vocabulary";

const GBP = toCurrencyCode("GBP");
const d = (s: string) => s as LocalDate;

describe("printed dates", () => {
  it.each([
    ["05 Mar 26", { day: 5, month: 3, year: 2026, shortYear: true }],
    ["5 March 2026", { day: 5, month: 3, year: 2026, shortYear: false }],
    ["05Mar26", { day: 5, month: 3, year: 2026, shortYear: true }],
    ["05 Mar", { day: 5, month: 3, year: null, shortYear: false }],
    ["1st Sept 2026", { day: 1, month: 9, year: 2026, shortYear: false }],
    ["March 5, 2026", { day: 5, month: 3, year: 2026, shortYear: false }],
    ["05/03/2026", { day: 5, month: 3, year: 2026, shortYear: false }],
    ["05.03.26", { day: 5, month: 3, year: 2026, shortYear: true }],
    ["2026-03-05", { day: 5, month: 3, year: 2026, shortYear: false }],
    ["2026/03/05", { day: 5, month: 3, year: 2026, shortYear: false }],
  ])("reads %s", (text, expected) => {
    expect(readPartialDate(text)).toEqual(expected);
  });

  it("honours month-first order only when asked", () => {
    expect(readPartialDate("03/05/2026", "mdy")).toMatchObject({ day: 5, month: 3 });
    expect(readPartialDate("03/05/2026")).toMatchObject({ day: 3, month: 5 });
  });

  it.each(["31 Feb 2026", "32/01/2026", "00/01/2026", "13/13/2026", "123/01/2026", "5 Smarch 2026", "1,234.56", "SYNTHETIC", "", "30 Feb"])("rejects %s", (text) => {
    expect(readPartialDate(text)).toBeNull();
  });

  it("finds dates inside running text with their positions", () => {
    const found = datesInText("Statement period 1 March 2026 to 31 March 2026, issued 01/04/2026");
    expect(found.map((f) => f.raw)).toEqual(["1 March 2026", "31 March 2026", "01/04/2026"]);
    expect(found[0]?.index).toBe(17);
  });
});

describe("resolving years from the statement's own cycle (PRD §4.1, §5)", () => {
  const march: DateContext = { periodStart: d("2026-03-01"), periodEnd: d("2026-03-31"), statementDate: null };
  const january: DateContext = { periodStart: null, periodEnd: null, statementDate: d("2026-01-15") };

  it("keeps a printed four-digit year as it is", () => {
    expect(resolveDate({ day: 5, month: 3, year: 2011, shortYear: false }, march)).toBe("2011-03-05");
  });

  it("places a yearless date inside the period", () => {
    expect(resolveDate({ day: 5, month: 3, year: null, shortYear: false }, march)).toBe("2026-03-05");
  });

  it("crosses December into January using the statement date", () => {
    expect(resolveDate({ day: 15, month: 12, year: null, shortYear: false }, january)).toBe("2025-12-15");
    expect(resolveDate({ day: 4, month: 1, year: null, shortYear: false }, january)).toBe("2026-01-04");
  });

  it("never guesses a year without cycle evidence (the 'Member since 2011' trap)", () => {
    expect(resolveDate({ day: 5, month: 3, year: null, shortYear: false }, NO_DATE_CONTEXT)).toBeNull();
  });

  it("returns null for a yearless date far outside the cycle", () => {
    expect(resolveDate({ day: 5, month: 8, year: null, shortYear: false }, march)).toBeNull();
  });

  it("reads a two-digit year as 20yy, inside or outside the cycle", () => {
    expect(resolveDate({ day: 5, month: 3, year: 2026, shortYear: true }, NO_DATE_CONTEXT)).toBe("2026-03-05");
    expect(resolveDate({ day: 5, month: 3, year: 2026, shortYear: true }, march)).toBe("2026-03-05");
    expect(resolveDate({ day: 5, month: 3, year: 2011, shortYear: true }, march)).toBe("2011-03-05");
  });

  it("skips 29 February in years without it", () => {
    const leap: DateContext = { periodStart: d("2028-02-01"), periodEnd: d("2028-02-29"), statementDate: null };
    expect(resolveDate({ day: 29, month: 2, year: null, shortYear: false }, leap)).toBe("2028-02-29");
  });

  it("counts days between dates", () => {
    expect(spanDays(d("2026-01-31"), d("2026-03-01"))).toBe(29);
  });
});

describe("printed amounts", () => {
  it.each([
    ["1,234.56", 123456, null],
    ["£1,234.56", 123456, null],
    ["-12.00", 1200, "minus"],
    ["(12.00)", 1200, "minus"],
    ["12.00-", 1200, "minus"],
    ["12.00CR", 1200, "CR"],
    ["12.00 C", 1200, "CR"],
    ["12.00 DR", 1200, "DR"],
    ["12.00 D", 1200, "DR"],
    ["12.00 OD", 1200, "DR"],
    ["0.99.", 99, null],
  ])("reads %s", (text, magnitude, marker) => {
    expect(readPrintedAmount(text, GBP)).toEqual({ magnitude, marker });
  });

  it("reads decimal-comma amounts with point or space thousands", () => {
    expect(readPrintedAmount("1.234,56", GBP, ",")).toEqual({ magnitude: 123456, marker: null });
    expect(readPrintedAmount("€ 1 234,56", GBP, ",")).toEqual({ magnitude: 123456, marker: null });
  });

  it.each(["1234", "12.3", "99990001", "05/03/2026", "4999 99** **** 0042", "29.9%", "1,23.45"])("does not treat %s as money", (text) => {
    expect(isAmountText(text)).toBe(false);
    expect(() => readPrintedAmount(text, GBP)).toThrow(ValueError);
  });

  it("detects the separator by counting both forms", () => {
    expect(detectDecimalSeparator(["1.234,56", "12,00", "3,50", "1.00"])).toBe(",");
    expect(detectDecimalSeparator(["1,234.56", "12.00", "text"])).toBe(".");
    expect(detectDecimalSeparator([])).toBe(".");
  });

  it("signs balances by account convention: overdrawn bank negative, card credit negative", () => {
    expect(signedBalance({ magnitude: 500, marker: "DR" }, false)).toBe(-500);
    expect(signedBalance({ magnitude: 500, marker: "minus" }, false)).toBe(-500);
    expect(signedBalance({ magnitude: 500, marker: "CR" }, false)).toBe(500);
    expect(signedBalance({ magnitude: 500, marker: null }, true)).toBe(500);
    expect(signedBalance({ magnitude: 500, marker: "CR" }, true)).toBe(-500);
    expect(signedBalance({ magnitude: 500, marker: "DR" }, true)).toBe(500);
  });
});

describe("statement vocabulary", () => {
  it("normalises labels, including text recognition misreading (£) as (8)", () => {
    expect(normaliseLabel("Money In (£)")).toBe("money in");
    expect(normaliseLabel("Money Out (8)")).toBe("money out");
    expect(normaliseLabel("Balance GBP")).toBe("balance");
    expect(normaliseLabel("  Paid   out: ")).toBe("paid out");
  });

  it("maps column headings by meaning, not by bank", () => {
    expect(headerRole("Money In (£)")).toBe("moneyIn");
    expect(headerRole("Withdrawals")).toBe("moneyOut");
    expect(headerRole("Received by us")).toBe("postedDate");
    expect(headerRole("Payment type and details")).toBe("description");
    expect(headerRole("Buchungstag")).toBeNull();
  });

  it("labels type codes and finds a leading one, never CR/DR", () => {
    expect(typeCodeLabel("dd")).toMatch(/Direct Debit/i);
    expect(typeCodeLabel("ZZZ")).toBeNull();
    expect(typeCodeLabel(null)).toBeNull();
    expect(leadingTypeCode("DD SYNTHETIC ENERGY")).toEqual({ code: "DD", rest: "SYNTHETIC ENERGY" });
    expect(leadingTypeCode("CR SYNTHETIC")).toBeNull();
    expect(leadingTypeCode("CR SYNTHETIC", -100)).toBeNull();
    expect(leadingTypeCode("CR SYNTHETIC INTEREST", 100)).toEqual({ code: "CR", rest: "SYNTHETIC INTEREST" });
    expect(leadingTypeCode("DR SYNTHETIC", 100)).toBeNull();
    expect(leadingTypeCode("DR SYNTHETIC FEE", -100)).toEqual({ code: "DR", rest: "SYNTHETIC FEE" });
    expect(leadingTypeCode("SYNTHETIC SHOP")).toBeNull();
  });

  it("recognises boilerplate, balance rows and total rows", () => {
    expect(isBoilerplate("Page 2 of 3")).toBe(true);
    expect(isBoilerplate("Member since 2011")).toBe(true);
    expect(isBoilerplate("SYNTHETIC GROCER")).toBe(false);
    expect(BALANCE_ROW.test("BALANCE BROUGHT FORWARD")).toBe(true);
    expect(BALANCE_ROW.test("Balance c/f")).toBe(true);
    expect(TOTAL_ROW.test("Totals")).toBe(true);
  });

  it("reads month names and keeps a vocabulary free of digits", () => {
    expect(monthFromName("Sept")).toBe(9);
    expect(monthFromName("dec.")).toBe(12);
    expect(monthFromName("Smarch")).toBeNull();
    expect(REPORT_VOCABULARY.has("balance")).toBe(true);
    expect([...REPORT_VOCABULARY].every((w) => !/\d/.test(w))).toBe(true);
  });
});
