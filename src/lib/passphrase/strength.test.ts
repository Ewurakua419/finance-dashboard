import { describe, expect, it } from "vitest";
import { MIN_LENGTH, assessPassphrase, passphraseLength } from "./strength";

describe("passphrase rules (owner decision: 12+ characters, weak refused)", () => {
  it("refuses anything shorter than 12 characters, however random", () => {
    const result = assessPassphrase("Xk9#mQ2$vL7");
    expect(MIN_LENGTH).toBe(12);
    expect(result.acceptable).toBe(false);
    expect(result.label).toBe("Too weak");
    expect(result.problems.join(" ")).toMatch(/at least 12 characters/);
  });

  it("refuses common passwords even when padded with digits or symbols", () => {
    for (const p of ["password1234", "Password123!!", "!!!liverpool2026", "qwertyuiop12", "correct horse battery staple", "Household-Finance"]) {
      const result = assessPassphrase(p);
      expect(result.acceptable, p).toBe(false);
    }
  });

  it("refuses repeats, sequences and keyboard runs", () => {
    for (const p of ["aaaaaaaaaaaa", "abcabcabcabc", "dogdogdogdog", "123456789012", "abcdefghijklm", "zyxwvutsrqpo", "qwertyuiopas", "098765432109"]) {
      expect(assessPassphrase(p).acceptable, p).toBe(false);
    }
  });

  it("accepts a random mixed-character passphrase and rates it highly", () => {
    const result = assessPassphrase("v7#Qm2!pZx9&Lw4");
    expect(result.acceptable).toBe(true);
    expect(result.score).toBeGreaterThanOrEqual(2);
    expect(result.problems).toEqual([]);
  });

  it("rates word passphrases conservatively by number of distinct words", () => {
    const four = assessPassphrase("tulip canyon mortar velvet");
    const six = assessPassphrase("tulip canyon mortar velvet gravel oyster");
    const eight = assessPassphrase("tulip canyon mortar velvet gravel oyster lunar fable");
    expect(four.acceptable).toBe(true);
    expect(four.label).toBe("Fair");
    expect(six.label).toBe("Good");
    expect(eight.label).toBe("Strong");
    expect(four.estimatedBits).toBeLessThan(six.estimatedBits);
  });

  it("does not over-credit a long but predictable passphrase", () => {
    const repeatedWords = assessPassphrase("summer summer summer summer");
    expect(repeatedWords.acceptable).toBe(false);
    const lowEntropy = assessPassphrase("aaaabbbbcccc");
    expect(lowEntropy.acceptable).toBe(false);
  });

  it("accepts 12 random lower-case letters as Fair", () => {
    const result = assessPassphrase("gvkqzmwtrhpj");
    expect(result.acceptable).toBe(true);
    expect(result.label).toBe("Fair");
  });

  it("counts characters as people see them (Unicode, NFC)", () => {
    expect(passphraseLength("é".normalize("NFD").repeat(3))).toBe(3);
    expect(passphraseLength("👍🏽".repeat(2))).toBe(4); // emoji + skin-tone modifier are separate code points
    expect(assessPassphrase("mañana ŵyn çà ø").acceptable).toBe(true);
  });

  it("warns about leading or trailing spaces and always reminds about recovery", () => {
    const result = assessPassphrase(" tulip canyon mortar velvet ");
    expect(result.suggestions.join(" ")).toMatch(/start or end/);
    expect(result.suggestions.join(" ")).toMatch(/cannot be recovered/);
  });

  it("handles an empty passphrase without crashing", () => {
    const result = assessPassphrase("");
    expect(result.acceptable).toBe(false);
    expect(result.estimatedBits).toBe(0);
  });
});
