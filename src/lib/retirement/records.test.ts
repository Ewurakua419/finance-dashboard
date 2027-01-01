/** Saving and checking the retirement plan. SYNTHETIC people and figures. */
import { describe, expect, it } from "vitest";
import { expectValid, must, T0 } from "../../../tests/support/ledger";
import { day, onePerson, planInput, stops, withPerson } from "../../../tests/support/retirement";
import { newId } from "../ids";
import { checkRetirementPlan, removeRetirementPlan, saveRetirementPlan, type RetirementInput } from "./index";

const a = onePerson("1972-05");
const b = withPerson(a.doc, "SYNTHETIC Ben", "1974-08");

describe("the retirement plan", () => {
  it("is saved with its figures tidied, and can be removed", () => {
    const doc = expectValid(saveRetirementPlan(b.doc, planInput([stops(a.id, "2035-06-01"), stops(b.id, "2037-01-01", { reducedFrom: day("2034-01-01"), reducedPercent: 60 })], { investmentReturn: " −2.5 % ", extraInflation: "1.5%" }), T0));
    expect(doc.retirement).toMatchObject({ investmentReturn: "-2.5", extraInflation: "1.5", updatedAt: T0.toISOString() });
    expect(doc.audit.at(-1)).toMatchObject({ action: "retirement.saved" });
    const gone = expectValid(removeRetirementPlan(doc, T0));
    expect(gone.retirement).toBeNull();
    expect(() => removeRetirementPlan(gone)).toThrow(/no retirement plan/);
  });

  it("doesn't keep an entered figure when it follows the plan's own spending, or a share when nobody goes part-time", () => {
    const doc = saveRetirementPlan(a.doc, planInput([stops(a.id, "2035-06-01", { reducedPercent: 40 })], { livingBasis: "plan", essentialCosts: 5 }), T0);
    expect(doc.retirement).toMatchObject({ essentialCosts: null, flexibleCosts: null });
    expect(must(doc.retirement?.people[0]).reducedPercent).toBe(100);
  });

  it.each<[string, Partial<RetirementInput>, RegExp]>([
    ["nobody in it", { people: [] }, /at least one person/],
    ["the same person twice", { people: [stops(a.id, "2035-01-01"), stops(a.id, "2036-01-01")] }, /once/],
    ["someone who was removed", { people: [stops(newId("person"), "2035-01-01")] }, /Choose who/],
    ["no stopping date", { people: [stops(a.id, "")] }, /date SYNTHETIC Ada stops work/],
    ["part-time after stopping", { people: [stops(a.id, "2035-01-01", { reducedFrom: day("2035-01-01"), reducedPercent: 50 })] }, /before they stop on 01\/01\/2035/],
    ["more than full pay part-time", { people: [stops(a.id, "2035-01-01", { reducedFrom: day("2034-01-01"), reducedPercent: 100 })] }, /1 to 99%/],
    ["a repeated source of money", { drawOrder: ["cash", "cash", "pensions"] }, /in the order/],
    ["an unknown currency", { livingCurrency: "££" as never }, /currency/],
    ["no living costs", { essentialCosts: null, flexibleCosts: 0 }, /what you expect to spend/],
    ["negative costs", { essentialCosts: -5, flexibleCosts: 100 }, /isn't negative/],
    ["an age too young", { untilAge: 59 }, /60 to 120/],
    ["a return in words", { pensionReturn: "good" }, /return on pensions as a percentage/],
    ["losing everything", { investmentReturn: "-100" }, /return on investments/],
    ["a share over 100%", { survivorCostsPercent: 101 }, /0 to 100%/],
    ["no poor years", { poorYears: 0 }, /1 to 20 poor years/],
    ["negative extra inflation", { extraInflation: "-1" }, /extra inflation/],
    ["a year before the figures", { bandsGrowFrom: 1999 }, /tax limits start to rise/],
  ])("refuses %s", (_, over, message) => {
    expect(() => checkRetirementPlan(b.doc, { ...planInput([stops(a.id, "2035-01-01")]), ...over })).toThrow(message);
  });
});
