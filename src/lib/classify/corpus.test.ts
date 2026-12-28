/**
 * Classifier metrics against the labelled SYNTHETIC corpus (PRD §6.2):
 * coverage by count and by value, precision of automatic categories,
 * accuracy of the first suggestion, and the share left needing attention,
 * broken down by category and direction. The report is printed with
 * `npx vitest run src/lib/classify/corpus.test.ts --silent=false`.
 *
 * The hard line: an automatic category must never be wrong (precision 100%).
 */
import { describe, expect, it } from "vitest";
import { HELD_OUT, TRAINING, type CorpusCase } from "../../../tests/synthetic/classification-corpus";
import { classifyRow } from "./classifier";

interface Metrics {
  readonly cases: number;
  readonly automatic: number;
  readonly automaticCorrect: number;
  readonly suggested: number;
  readonly suggestedCorrect: number;
  readonly needsAttention: number;
  /** Automatic share of all money (by absolute value). */
  readonly valueCoverage: number;
  /** Labelled cases (truth not null) where the first answer (automatic or suggestion) is right. */
  readonly labelled: number;
  readonly firstAnswerCorrect: number;
  readonly wrongAutomatic: readonly string[];
  readonly byKey: ReadonlyMap<string, { cases: number; automatic: number; correct: number }>;
  readonly byDirection: Readonly<Record<"in" | "out", { cases: number; automatic: number }>>;
}

function measure(corpus: readonly CorpusCase[]): Metrics {
  let automatic = 0;
  let automaticCorrect = 0;
  let suggested = 0;
  let suggestedCorrect = 0;
  let needsAttention = 0;
  let value = 0;
  let autoValue = 0;
  let labelled = 0;
  let firstAnswerCorrect = 0;
  const wrongAutomatic: string[] = [];
  const byKey = new Map<string, { cases: number; automatic: number; correct: number }>();
  const byDirection = { in: { cases: 0, automatic: 0 }, out: { cases: 0, automatic: 0 } };
  for (const c of corpus) {
    const r = classifyRow(c);
    const key = r.kind === "category" ? r.key : null;
    const auto = r.kind === "category" && r.confidence === "high";
    const direction = c.amount > 0 ? "in" : "out";
    byDirection[direction].cases += 1;
    value += Math.abs(c.amount);
    const k = byKey.get(c.truth ?? "(unknowable)") ?? { cases: 0, automatic: 0, correct: 0 };
    k.cases += 1;
    if (auto) {
      automatic += 1;
      autoValue += Math.abs(c.amount);
      byDirection[direction].automatic += 1;
      k.automatic += 1;
      if (key === c.truth) automaticCorrect += 1;
      else wrongAutomatic.push(`${c.description} → ${key} (truth ${c.truth})`);
    } else {
      needsAttention += 1;
      if (key !== null) {
        suggested += 1;
        if (key === c.truth) suggestedCorrect += 1;
      }
    }
    if (c.truth !== null) {
      labelled += 1;
      if (key === c.truth) {
        firstAnswerCorrect += 1;
        k.correct += 1;
      }
    }
    byKey.set(c.truth ?? "(unknowable)", k);
  }
  return { cases: corpus.length, automatic, automaticCorrect, suggested, suggestedCorrect, needsAttention, valueCoverage: autoValue / value, labelled, firstAnswerCorrect, wrongAutomatic, byKey, byDirection };
}

const pct = (n: number) => `${(n * 100).toFixed(1)}%`;

function report(name: string, m: Metrics): string {
  const lines = [
    `${name}: ${m.cases} cases`,
    `  automatic: ${m.automatic} (${pct(m.automatic / m.cases)} of rows, ${pct(m.valueCoverage)} of money), precision ${pct(m.automatic ? m.automaticCorrect / m.automatic : 1)}`,
    `  suggestions: ${m.suggested}, right ${m.suggestedCorrect}`,
    `  first answer right (labelled rows): ${m.firstAnswerCorrect}/${m.labelled} = ${pct(m.firstAnswerCorrect / m.labelled)}`,
    `  needs attention: ${m.needsAttention} (${pct(m.needsAttention / m.cases)})`,
    `  by direction: out ${m.byDirection.out.automatic}/${m.byDirection.out.cases} automatic, in ${m.byDirection.in.automatic}/${m.byDirection.in.cases} automatic`,
    "  by category (cases / automatic / first answer right):",
    ...[...m.byKey.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([k, v]) => `    ${k.padEnd(26)} ${String(v.cases).padStart(3)} ${String(v.automatic).padStart(3)} ${String(v.correct).padStart(3)}`),
  ];
  return lines.join("\n");
}

describe("built-in classifier on the labelled corpus", () => {
  const training = measure(TRAINING);
  const heldOut = measure(HELD_OUT);

  it("has a corpus of at least 100 labelled training rows and 50 held-out variants", () => {
    expect(TRAINING.length).toBeGreaterThanOrEqual(100);
    expect(HELD_OUT.length).toBeGreaterThanOrEqual(50);
    // Every case is synthetic-looking and uses only 9999-style numbers.
    for (const c of [...TRAINING, ...HELD_OUT]) expect(c.description).not.toMatch(/\d{6,}/);
  });

  it("never applies a wrong category automatically (precision 100%), on either set", () => {
    console.log(`${report("TRAINING", training)}\n${report("HELD OUT", heldOut)}`);
    expect(training.wrongAutomatic).toEqual([]);
    expect(heldOut.wrongAutomatic).toEqual([]);
  });

  it("categorises most rows automatically and gets the first answer right on most labelled rows", () => {
    expect(training.automatic / training.cases).toBeGreaterThanOrEqual(0.7);
    expect(heldOut.automatic / heldOut.cases).toBeGreaterThanOrEqual(0.65);
    expect(training.firstAnswerCorrect / training.labelled).toBeGreaterThanOrEqual(0.85);
    expect(heldOut.firstAnswerCorrect / heldOut.labelled).toBeGreaterThanOrEqual(0.75);
  });

  it("never gives a purpose to remittance, mobile money, bank or unknown-person rows", () => {
    for (const c of [...TRAINING, ...HELD_OUT].filter((x) => /WORLDREMIT|REMITLY|WISE|LEMFI|MOMO|TAPTAP|WESTERN UNION|SENDWAVE|VODAFONE CASH|TESCO BANK|BARCLAYCARD/.test(x.description))) {
      const r = classifyRow(c);
      expect(r.kind, c.description).toBe("channel-only");
    }
    for (const c of [...TRAINING, ...HELD_OUT].filter((x) => x.truth === null)) {
      const r = classifyRow(c);
      expect(r.kind === "category" && r.confidence === "high", c.description).toBe(false);
    }
  });
});
