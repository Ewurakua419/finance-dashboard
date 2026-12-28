/**
 * Payee normalisation and the built-in classifier's decision rules
 * (PRD §6.2). SYNTHETIC descriptions only.
 */
import { describe, expect, it } from "vitest";
import { BUILT_IN_CATEGORIES } from "../categories/taxonomy";
import { classifyRow, findAliases, groupOfKey } from "./classifier";
import { PAYEES, SERVICES } from "./dictionary";
import { channelOf, containsPhrase, normaliseRulePayee, payeeKey, payeeWords, rulePayeeProblem, words } from "./normalise";

const out = (description: string, typeCode: string | null = null, family: "everyday" | "card" | "loan" | "saving" = "everyday") => classifyRow({ description, typeCode, amount: -1000, family });
const into = (description: string, typeCode: string | null = null, family: "everyday" | "card" | "loan" | "saving" = "everyday") => classifyRow({ description, typeCode, amount: 1000, family });

describe("normalising descriptions", () => {
  it("makes whole upper-case words", () => {
    expect(words("Sainsbury's S/Mkts & Café")).toEqual(["SAINSBURYS", "S", "MKTS", "AND", "CAFE"]);
    expect(words("")).toEqual([]);
  });

  it("strips bank words, dates, card digits and references from the payee", () => {
    expect(payeeWords("CARD PAYMENT TO TESCO STORES 4321 ON 12 MAR 26")).toEqual(["TESCO", "STORES"]);
    expect(payeeWords("DD DIRECT DEBIT SOUTH EAST WATER REF AB12CD34")).toEqual(["SOUTH", "EAST", "WATER", "REF"]);
    expect(payeeWords("TESCO 12 MAR CD 9999")).toEqual(["TESCO"]);
    expect(payeeWords("TESCO 12MAR26")).toEqual(["TESCO"]);
    expect(payeeWords("FPO 12345")).toEqual([]);
    expect(payeeWords("FPO")).toEqual(["FPO"]);
    expect(payeeWords("12345")).toEqual([]);
    expect(payeeKey("Faster Payment To SYNTHETIC J Smith")).toBe("SYNTHETIC J SMITH");
  });

  it("finds the payment channel", () => {
    expect(channelOf("ANY", "DD")).toBe("direct-debit");
    expect(channelOf("ANY", ")))")).toBe("card");
    expect(channelOf("DIRECT DEBIT TO X", null)).toBe("direct-debit");
    expect(channelOf("STANDING ORDER X", null)).toBe("standing-order");
    expect(channelOf("CARD PAYMENT TO X", null)).toBe("card");
    expect(channelOf("ATM SYNTHETIC", null)).toBe("cash-machine");
    expect(channelOf("FASTER PAYMENT X", null)).toBe("transfer");
    expect(channelOf("BGC SYNTHETIC", null)).toBe("credit");
    expect(channelOf("SYNTHETIC", "XYZ")).toBeNull();
    expect(containsPhrase(["A", "B", "C"], ["B", "C"])).toBe(true);
    expect(containsPhrase(["A", "B"], [])).toBe(false);
    expect(containsPhrase(["A"], ["A", "B"])).toBe(false);
  });

  it("refuses rule payees that are too broad or malformed", () => {
    expect(normaliseRulePayee(" south-east  water ")).toBe("SOUTH EAST WATER");
    expect(rulePayeeProblem("SOUTH EAST WATER", false, 8)).toBeNull();
    expect(rulePayeeProblem("", false, 8)).toMatch(/at least one word/);
    expect(rulePayeeProblem("south", false, 8)).toMatch(/whole words in capitals/);
    expect(rulePayeeProblem("A B C", false, 2)).toMatch(/at most 2 words/);
    expect(rulePayeeProblem("CARD PAYMENT 123", false, 8)).toMatch(/too general/);
    expect(rulePayeeProblem("X 1", false, 8)).toMatch(/two letters/);
    expect(rulePayeeProblem("EE", false, 8)).toMatch(/short/);
    expect(rulePayeeProblem("EE", true, 8)).toBeNull();
  });
});

describe("the dictionary", () => {
  it("uses only built-in keys, and every alias normalises to words", () => {
    const keys = new Set(BUILT_IN_CATEGORIES.map((c) => c.key));
    for (const p of PAYEES) {
      expect(keys.has(p.key), p.key).toBe(true);
      for (const a of p.aliases) expect(words(a).length, a).toBeGreaterThan(0);
    }
    for (const s of SERVICES) for (const a of s.aliases) expect(words(a).length, a).toBeGreaterThan(0);
    expect(() => groupOfKey("nonsense")).toThrow(/unknown/);
  });

  it("never lists the same alias for two different categories", () => {
    const seen = new Map<string, string>();
    for (const p of PAYEES) {
      for (const a of p.aliases) {
        const w = words(a).join(" ");
        const before = seen.get(w);
        if (before !== undefined) expect(before, `"${w}"`).toBe(p.key);
        seen.set(w, p.key);
      }
    }
    for (const s of SERVICES) for (const a of s.aliases) expect(seen.has(words(a).join(" ")), a).toBe(false);
  });

  it("drops a match inside a longer one", () => {
    expect(findAliases(words("TESCO MOBILE")).map((f) => f.alias.text)).toEqual(["TESCO MOBILE"]);
    expect(findAliases(words("SAINSBURYS PETROL")).map((f) => f.alias.text)).toEqual(["SAINSBURYS PETROL"]);
  });
});

describe("classifying one row", () => {
  it("is sure about well-known payees, and says why", () => {
    expect(out("SOUTH EAST WATER", "DD")).toEqual({ kind: "category", key: "water", confidence: "high", evidence: 'Matched "SOUTH EAST WATER", paid by direct debit' });
    expect(out("TESCO MOBILE")).toMatchObject({ key: "telecoms", confidence: "high" });
    expect(out("UBER EATS")).toMatchObject({ key: "eating-out" });
    expect(out("PAYPAL *NETFLIX")).toMatchObject({ key: "tv-streaming", confidence: "high", evidence: 'Matched "NETFLIX" through PayPal' });
  });

  it("only suggests broad payees, conflicting matches and money back from a payee", () => {
    expect(out("AMAZON MARKETPLACE")).toMatchObject({ key: "shopping", confidence: "suggest" });
    expect(out("COSTA COFFEE AT TESCO EXTRA")).toMatchObject({ confidence: "suggest", evidence: expect.stringContaining("also fits") });
    expect(into("TESCO STORES 9999")).toMatchObject({ key: "groceries", confidence: "suggest", evidence: expect.stringContaining("the money came in") });
    expect(into("CASH WITHDRAWAL SYNTHETIC")).toEqual({ kind: "none" });
    expect(out("SYNTHETIC SALARY")).toEqual({ kind: "none" });
    expect(into("SYNTHETIC LTD SALARY", "BGC")).toMatchObject({ key: "salary", confidence: "suggest", evidence: 'Matched "SALARY", received as a bank credit' });
  });

  it("never gives a purpose to money-transfer, mobile-money or bank payments", () => {
    expect(out("WORLDREMIT SYNTHETIC CHURCH")).toMatchObject({ kind: "channel-only", service: { name: "WorldRemit", kind: "money-transfer" } });
    expect(out("MTN MOMO")).toMatchObject({ kind: "channel-only", evidence: expect.stringContaining("mobile money") });
    expect(out("TESCO BANK")).toMatchObject({ kind: "channel-only", evidence: expect.stringContaining("Tesco Bank") });
  });

  it("recognises cash, the bank's own fees and interest, and council direct debits without the dictionary", () => {
    expect(out("SYNTHETIC HIGH ST", "CPT")).toMatchObject({ key: "cash-withdrawal", confidence: "high", evidence: "A cash machine withdrawal" });
    expect(out("SYNTHETIC HIGH ST", "ATM", "card")).toMatchObject({ evidence: "Cash taken on the card at a cash machine" });
    expect(out("OVERDRAFT USAGE FEE")).toMatchObject({ key: "interest-charges", confidence: "high" });
    expect(out("SYNTHETIC ESTATE AGENT FEE")).toMatchObject({ key: "interest-charges", confidence: "suggest" });
    expect(out("TRANSFER FEE TO SYNTHETIC")).toEqual({ kind: "none" });
    expect(out("SYNTHETIC FEE", null, "card")).toMatchObject({ confidence: "high" });
    expect(into("INTEREST", null, "saving")).toMatchObject({ key: "interest-dividends", confidence: "high" });
    expect(into("SYNTHETIC INTEREST REBATE")).toMatchObject({ key: "interest-dividends", confidence: "suggest" });
    expect(into("INTEREST", null, "card")).toEqual({ kind: "none" });
    expect(out("SYNTHETIC COUNCIL", "DD")).toMatchObject({ key: "council-tax", confidence: "suggest", evidence: "A council, paid by direct debit" });
    expect(out("SYNTHETIC COUNCIL", "DEB")).toEqual({ kind: "none" });
    expect(classifyRow({ description: "TESCO", typeCode: null, amount: 0, family: "everyday" })).toEqual({ kind: "none" });
  });
});
