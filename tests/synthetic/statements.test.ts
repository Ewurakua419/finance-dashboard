import { describe, expect, it } from "vitest";
import { add, subtract, sum } from "../../src/lib/money";
import { SeededRandom } from "./prng";
import { SYNTHETIC_MARKER, generateStatement } from "./statements";

const base = { seed: 42, periodStart: "2026-01-15", periodEnd: "2026-02-14" };

describe("seeded random", () => {
  it("is deterministic and bounded", () => {
    const a = new SeededRandom(7);
    const b = new SeededRandom(7);
    const seqA = Array.from({ length: 100 }, () => a.int(1, 6));
    const seqB = Array.from({ length: 100 }, () => b.int(1, 6));
    expect(seqA).toEqual(seqB);
    expect(seqA.every((n) => n >= 1 && n <= 6)).toBe(true);
    expect(new Set(seqA).size).toBe(6);
  });

  it("rejects bad seeds and empty picks", () => {
    expect(() => new SeededRandom(1.5)).toThrow(RangeError);
    expect(() => new SeededRandom(1).pick([])).toThrow(RangeError);
  });
});

describe("synthetic statement generator", () => {
  it("is reproducible from its seed and varies with the seed", () => {
    expect(generateStatement(base)).toEqual(generateStatement(base));
    expect(generateStatement(base)).not.toEqual(generateStatement({ ...base, seed: 43 }));
  });

  it("satisfies closing = opening + money in − money out", () => {
    for (let seed = 1; seed <= 50; seed++) {
      const s = generateStatement({ ...base, seed, transactionCount: 40 });
      expect(s.closingBalance).toEqual(subtract(add(s.openingBalance, s.totalIn), s.totalOut));
      expect(s.totalIn).toEqual(sum(s.transactions.flatMap((t) => (t.moneyIn ? [t.moneyIn] : [])), "GBP"));
    }
  });

  it("produces a running-balance chain with dates inside the period in order", () => {
    const s = generateStatement({ ...base, transactionCount: 60 });
    let previous = s.openingBalance;
    let previousDate = s.periodStart;
    for (const t of s.transactions) {
      const movement = t.moneyIn ?? t.moneyOut;
      expect(movement, "exactly one of money in / money out").not.toBeNull();
      expect(t.moneyIn !== null && t.moneyOut !== null).toBe(false);
      const expected = t.moneyIn ? add(previous, t.moneyIn) : subtract(previous, t.moneyOut ?? previous);
      expect(t.balance).toEqual(expected);
      expect(t.date >= previousDate).toBe(true);
      expect(t.date <= s.periodEnd).toBe(true);
      previous = t.balance;
      previousDate = t.date;
    }
  });

  it("is unmistakably synthetic and contains no realistic identifiers", () => {
    const s = generateStatement({ ...base, transactionCount: 100 });
    expect(s.synthetic).toBe(true);
    expect(s.institution.startsWith(SYNTHETIC_MARKER)).toBe(true);
    expect(s.accountLabel.startsWith(SYNTHETIC_MARKER)).toBe(true);
    for (const t of s.transactions) {
      expect(t.description.startsWith(SYNTHETIC_MARKER)).toBe(true);
      // No 8-digit account numbers or nn-nn-nn sort codes.
      expect(t.description).not.toMatch(/\d{8}|\d{2}-\d{2}-\d{2}/);
    }
  });

  it("supports other currencies and validates the period", () => {
    const s = generateStatement({ ...base, currency: "ghs" });
    expect(s.currency).toBe("GHS");
    expect(s.transactions.every((t) => t.balance.currency === "GHS")).toBe(true);
    expect(() => generateStatement({ ...base, periodStart: "2026-03-01", periodEnd: "2026-02-01" })).toThrow(RangeError);
  });
});
