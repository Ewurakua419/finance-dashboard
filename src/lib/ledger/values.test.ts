import { describe, expect, it } from "vitest";
import { accountIdentity, maskedNumber, normaliseAccountNumber } from "./identity";
import { normaliseHeader } from "./headers";
import { cleanText, digitsOnly, readAmount, readDate, readPositiveAmount, readSignedAmount, ValueError } from "./values";

const KEY_A = "11".repeat(32);
const KEY_B = "22".repeat(32);

describe("cleanText", () => {
  it("collapses whitespace, removes control characters and limits length", () => {
    expect(cleanText("  SYNTHETIC\t\u0000CAFE \n 01 ")).toBe("SYNTHETIC CAFE 01");
    expect(cleanText("abcdef", 3)).toBe("abc");
    expect(cleanText("🙂🙂🙂", 2)).toBe("🙂🙂");
  });
});

describe("readAmount", () => {
  const read = (raw: string, sep: "." | "," = ".") => readAmount(raw, "GBP", sep);
  it("reads plain, grouped and symbol amounts", () => {
    expect(read("1,234.56")).toEqual({ magnitude: 123456, minus: false, marker: null });
    expect(read("£12.30")).toEqual({ magnitude: 1230, minus: false, marker: null });
    expect(read("GBP 5")).toEqual({ magnitude: 500, minus: false, marker: null });
    expect(read("+5.00")).toEqual({ magnitude: 500, minus: false, marker: null });
    expect(read("1.234,56", ",")).toEqual({ magnitude: 123456, minus: false, marker: null });
  });

  it("reads minus signs, brackets and trailing minus", () => {
    expect(read("-12.30").minus).toBe(true);
    expect(read("(12.30)").minus).toBe(true);
    expect(read("12.30-").minus).toBe(true);
    expect(read("-£12.30")).toEqual({ magnitude: 1230, minus: true, marker: null });
    expect(read("£-12.30").minus).toBe(true);
    expect(read("(-12.30)").minus).toBe(false);
  });

  it("reports CR and DR markers before or after the amount", () => {
    expect(read("12.30 CR")).toEqual({ magnitude: 1230, minus: false, marker: "CR" });
    expect(read("12.30dr").marker).toBe("DR");
    expect(read("CR 12.30").marker).toBe("CR");
  });

  it("refuses empty, malformed and over-precise amounts", () => {
    expect(() => read("")).toThrow("the amount is empty");
    expect(() => read("12.3.4")).toThrow(/not a valid amount/);
    expect(() => read("1,23.00")).toThrow(/not a valid amount/);
    expect(() => read("12.345")).toThrow(/more decimal places than GBP allows/);
    expect(() => read("--5")).toThrow(ValueError);
  });

  it("signed amounts refuse CR/DR; positive amounts refuse minus and markers", () => {
    expect(readSignedAmount("-1.00", "GBP")).toBe(-100);
    expect(readSignedAmount("1.00", "GBP")).toBe(100);
    expect(() => readSignedAmount("1.00 CR", "GBP")).toThrow(/uses CR/);
    expect(readPositiveAmount("0.00", "GBP")).toBe(0);
    expect(() => readPositiveAmount("-1", "GBP")).toThrow(/is negative/);
    expect(() => readPositiveAmount("1 DR", "GBP")).toThrow(/uses DR/);
  });
});

describe("readDate", () => {
  it("reads ISO, UK numeric and named-month dates", () => {
    expect(readDate("2026-03-05")).toBe("2026-03-05");
    expect(readDate("05/03/2026")).toBe("2026-03-05");
    expect(readDate("5.3.2026")).toBe("2026-03-05");
    expect(readDate("05-Mar-2026")).toBe("2026-03-05");
    expect(readDate("5 March 2026")).toBe("2026-03-05");
    expect(readDate("30 Sept 2026")).toBe("2026-09-30");
    expect(readDate("1 sep, 2026")).toBe("2026-09-01");
  });

  it("follows the chosen numeric order", () => {
    expect(readDate("03/05/2026", "mdy")).toBe("2026-03-05");
    expect(readDate("2026/03/05", "ymd")).toBe("2026-03-05");
    expect(() => readDate("05/03/2026", "ymd")).toThrow(/four-digit year/);
  });

  it("refuses two-digit years, impossible dates and unknown text instead of guessing", () => {
    expect(() => readDate("05/03/26")).toThrow(/two-digit year/);
    expect(() => readDate("5 Mar 26")).toThrow(/two-digit year/);
    expect(() => readDate("31/02/2026")).toThrow(/not a real date/);
    expect(() => readDate("5 Smarch 2026")).toThrow(/month name/);
    expect(() => readDate("yesterday")).toThrow(/use dd\/mm\/yyyy/);
    expect(() => readDate(" ")).toThrow("the date is empty");
  });
});

describe("account identity", () => {
  it("normalises digits and enforces 4–19 digits", () => {
    expect(digitsOnly("9999-0001 ")).toBe("99990001");
    expect(normaliseAccountNumber("**** 0001")).toBe("0001");
    expect(() => normaliseAccountNumber("123")).toThrow(ValueError);
    expect(() => normaliseAccountNumber("1".repeat(20))).toThrow(ValueError);
  });

  it("gives a keyed fingerprint and last four digits, never the number itself", async () => {
    const a = await accountIdentity(KEY_A, "9999 0001");
    expect(a.last4).toBe("0001");
    expect(a.fingerprint).toMatch(/^[0-9a-f]{64}$/);
    expect(JSON.stringify(a)).not.toContain("99990001");
    expect(await accountIdentity(KEY_A, "99990001")).toEqual(a);
    expect((await accountIdentity(KEY_B, "99990001")).fingerprint).not.toBe(a.fingerprint);
    expect((await accountIdentity(KEY_A, "99990002")).fingerprint).not.toBe(a.fingerprint);
  });

  it("masks for display", () => {
    expect(maskedNumber({ fingerprint: "f".repeat(64), last4: "0001" })).toBe("••0001");
    expect(maskedNumber(null)).toBeNull();
  });
});

describe("normaliseHeader", () => {
  it("ignores case, quotes, spacing and a byte-order mark", () => {
    expect(normaliseHeader('\uFEFF "Transaction  Date" ')).toBe("transaction date");
  });
});
