/** One person's pay, changes part-way through a year, and where more money could go (PRD §11.3, §11.4). */
import { describe, expect, it } from "vitest";
import { expectValid, freshDoc, must, T0 } from "../../../tests/support/ledger";
import { jobInput, p, pension } from "../../../tests/support/pay";
import { addDays, type LocalDate } from "../dates";
import { addAsset, addDebt, setRates } from "../holdings";
import { addPerson } from "../ledger/people";
import { addJob, compareChoices, choiceChanges, householdPay, NO_PAY_CHANGES, personPay, ratesFor, removeJob, savePensionPot, saveTaxProfile, takeHomeLines, updateJob, workingYear, addPensionIncome, updatePensionIncome, removePensionIncome, profileOf, type ChoiceInput, type JobInput, type PayChanges } from ".";
import { removePerson } from "../ledger/people";
import { removeHolding, updateAsset, type AssetInput } from "../holdings";

const d = (s: string) => s as LocalDate;
const TODAY = d("2027-01-01");

function household(over: Partial<JobInput> = {}) {
  const { doc, person } = addPerson(freshDoc(), { nickname: "SYNTHETIC Ama", role: "adult" }, T0);
  const added = addJob(doc, jobInput(person.id, { annualSalary: p(60_000), ...over }), T0);
  return { doc: expectValid(added.doc), person: person.id, job: added.job };
}
const pensionAsset: AssetInput = { type: "pension", nickname: "SYNTHETIC workplace pension", provider: "", currency: "GBP", ownerIds: [], accountId: null, inHousehold: true, access: "locked", accessNote: "", status: "active", openedOn: null, closedOn: null, allocation: [], noMortgage: false };

describe("one person's pay", () => {
  it("shows an ordinary pay day and what a bonus adds", () => {
    const { doc, person } = household({ bonus: p(10_000), bonusMonth: 3 });
    const pay = personPay(doc, person, 2026);
    const e = must(pay.jobs[0]);
    expect(e.payDay).toBe(Math.round(p(45_358) / 12));
    expect(e.bonusExtra).toBe(p(5_800)); // 10,000 less 40% and 2%
    expect(e.takeHome).toBe(p(45_358 + 5_800));
  });

  it("warns when sacrifice would take pay below the minimum wage", () => {
    const low = household({ annualSalary: p(26_000), weeklyHours: "37.5", pension: pension({ employeePercent: "10" }) });
    expect(personPay(low.doc, low.person, 2026).warnings.join(" ")).toContain("below the minimum wage of £12.71");
    const unknown = household({ weeklyHours: null, pension: pension({ employeePercent: "10" }) });
    expect(personPay(unknown.doc, unknown.person, 2026).warnings.join(" ")).toContain("add the weekly hours");
  });

  it("stops National Insurance for someone past State Pension age", () => {
    const { doc, person } = household();
    const older = saveTaxProfile(doc, { ...profileOf(doc, person), birthMonth: "1955-01" }, T0);
    expect(personPay(older, person, 2026).year.ni).toBe(0);
  });

  it("says when there are no figures for a year", () => {
    const { doc, person } = household();
    expect(() => personPay(doc, person, 2020)).toThrow("2020/21");
  });
});

describe("pay that changes during a year", () => {
  const rates = must(ratesFor({ taxYears: [] }, 2026));
  const yearOf = (x: ReturnType<typeof household>, changes: PayChanges = NO_PAY_CHANGES, share?: (m: LocalDate) => number) => workingYear(x.doc, x.person, { rates, changes, ...(share ? { share: (_, m) => share(m) } : {}) });

  it("spreads take-home evenly, with the bonus in its own month, and adds up to the year", () => {
    const x = household({ bonus: p(10_000), bonusMonth: 3 });
    const y = yearOf(x);
    expect(y.months.reduce((n, m) => n + m.takeHome, 0)).toBe(y.year.takeHome);
    expect(must(y.months[11]).middle).toBe("2027-03-15");
    expect(must(y.months[11]).takeHome - must(y.months[0]).takeHome).toBeGreaterThan(p(5_790));
  });

  it("taxes a part-year job on what was actually earned", () => {
    const x = household();
    const y = yearOf(x, NO_PAY_CHANGES, (m) => (m < "2026-10-01" ? 1 : 0)); // April to September
    expect(must(y.year.jobs[0]).gross).toBe(p(30_000));
    expect(y.year.incomeTax.tax).toBe(p(3_486)); // (30,000 − 12,570) × 20%
    expect(y.months.map((m) => m.takeHome > 0)).toEqual([...Array(6).fill(true), ...Array(6).fill(false)]);
  });

  it("starts a change in the month it begins by the 15th", () => {
    const x = household();
    const from = (date: string) => yearOf(x, { extra: [], salary: [{ jobId: x.job.id, annualSalary: p(72_000), from: d(date) }] });
    const gross = (date: string) => from(date).year.jobs.reduce((n, j) => n + j.gross, 0);
    expect(gross("2026-07-15")).toBe(p(3 * 5_000 + 9 * 6_000));
    expect(gross("2026-07-16")).toBe(p(4 * 5_000 + 8 * 6_000));
  });

  it("puts more into the pension and takes the right amount from take-home", () => {
    const x = household({ pension: pension({ niSharePercent: "100" }) });
    const extra = { jobId: x.job.id, monthly: p(1_000), bonus: 0, from: d("2026-04-01"), until: null };
    const before = yearOf(x);
    const sacrifice = yearOf(x, { salary: [], extra: [{ ...extra, method: "sacrifice" }] });
    expect(before.year.takeHome - sacrifice.year.takeHome).toBe(p(7_277.92));
    expect(sacrifice.year.pensionAdded).toBe(p(13_800)); // with all of the employer's 1,800
    // The same gross pay as a top-up: 7,277.92 from take-home becomes 9,097.40 in the pension, less tax on 9,097.40 × 20% of higher-rate relief.
    const topUp = yearOf(x, { salary: [], extra: [{ ...extra, method: "top-up" }] });
    expect(topUp.year.pensionAdded).toBe(p(9_097.4));
    expect(before.year.takeHome - topUp.year.takeHome).toBe(p(7_277.92 - 1_819.48));
    expect(topUp.months.reduce((n, m) => n + m.takeHome, 0)).toBe(topUp.year.takeHome);
  });

  it("keeps the owner's own take-home figure, and moves it by the worked-out difference", () => {
    const own = household({ ownTakeHome: p(4_000) });
    const plain = household();
    expect(yearOf(own).months.every((m) => Math.abs(m.takeHome - p(4_000)) <= 1)).toBe(true);
    const cut = (x: ReturnType<typeof household>) => yearOf(x, { salary: [], extra: [{ jobId: x.job.id, method: "sacrifice", monthly: p(500), bonus: 0, from: d("2026-04-01"), until: null }] });
    expect(Math.abs(must(yearOf(own).months[0]).takeHome - must(cut(own).months[0]).takeHome - (must(yearOf(plain).months[0]).takeHome - must(cut(plain).months[0]).takeHome))).toBeLessThanOrEqual(2);
  });

  it("gives one cash line for each month that changes, from today on", () => {
    // All in the higher-rate band, so later months aren't affected.
    const x = household({ annualSalary: p(90_000) });
    const lines = takeHomeLines(x.doc, { salary: [], extra: [{ jobId: x.job.id, method: "sacrifice", monthly: p(1_000), bonus: 0, from: d("2027-01-02"), until: d("2027-06-30") }] }, () => 1, TODAY, d("2027-12-31"));
    expect(lines.map((l) => l.date)).toEqual(["2027-01-15", "2027-02-15", "2027-03-15", "2027-04-15", "2027-05-15", "2027-06-15"].map((m) => expect.stringContaining(m.slice(0, 7))));
    expect(lines.every((l) => l.amount < 0)).toBe(true);
  });

  it("adds people up only after their own tax", () => {
    const one = household();
    const partner = addPerson(one.doc, { nickname: "SYNTHETIC Kofi", role: "adult" }, T0);
    const both = addJob(partner.doc, jobInput(partner.person.id, { annualSalary: p(60_000) }), T0).doc;
    expect(must(householdPay(both, TODAY)).takeHome).toBe(2 * must(householdPay(one.doc, TODAY)).takeHome);
    expect(householdPay(freshDoc(), TODAY)).toBeNull();
  });
});

describe("where more money could go", () => {
  const input = (jobId: ChoiceInput["jobId"], over: Partial<ChoiceInput> = {}): ChoiceInput => ({ jobId, monthly: p(1_000), bonus: 0, everyYear: true, years: 10, cashReturn: "0", investmentReturn: "0", pensionReturn: "0", laterTax: "20", debtId: null, taxYear: 2026, ...over });
  const pick = (c: ReturnType<typeof compareChoices>, key: string) => must(c.choices.find((x) => x.key === key), key);

  it("starts every option from the same gross pay", () => {
    const { doc, job } = household({ pension: pension({ niSharePercent: "50" }) });
    const c = compareChoices(doc, input(job.id), TODAY);
    expect([c.gross, c.net]).toEqual([p(12_000), p(7_277.92)]);
    expect(pick(c, "cash").accessible).toBe(p(72_779.2));
    const s = pick(c, "sacrifice");
    expect([s.takeHomeChange, s.taxSaved, s.pensionAdded, s.employerAdded]).toEqual([-p(7_277.92), p(4_722.08), p(12_900), p(900)]);
    expect(s.pension).toBe(p(129_000));
    expect(s.pensionAfterTax).toBe(p(109_650)); // a quarter tax-free, the rest at 20%
    const t = pick(c, "top-up");
    expect(t.pensionAdded).toBe(p(9_097.4));
    expect(t.accessible).toBe(p(18_194.8)); // ten years of higher-rate relief
    expect(c.leftOut).toEqual(["Choose a mortgage or loan to compare paying it off."]);
  });

  it("shows how the result moves when returns are 2 points lower or higher", () => {
    const { doc, job } = household();
    const s = pick(compareChoices(doc, input(job.id, { pensionReturn: "5" }), TODAY), "invest");
    expect(s.low).toBeLessThan(s.total);
    expect(s.high).toBeGreaterThan(s.total);
  });

  it("follows a mortgage to the end of the period, counting payments it no longer needs", () => {
    const { doc, job } = household();
    const debt = addDebt(doc, { type: "mortgage", nickname: "SYNTHETIC mortgage", provider: "", currency: "GBP", ownerIds: [], accountId: null, inHousehold: true, status: "active", openedOn: null, closedOn: null, propertyId: null, terms: { repayment: "repayment", interestOnlyPart: null, instalment: 50_000, paymentDay: 1, firstPaymentDate: null, maturityDate: d("2040-12-01"), interestMethod: "monthly", overpaymentAllowance: null, earlyRepaymentCharge: null, earlyRepaymentUntil: null, paymentSeriesId: null } }, { date: d("2026-12-31"), amount: p(20_000), source: "lender", note: "" }, T0);
    const at = (rate: string) => setRates(debt.doc, debt.liability.id, [{ from: d("2020-01-01"), until: null, kind: "fixed", annualRate: rate, source: "supplied", note: "" }], T0);
    const free = pick(compareChoices(at("0"), input(job.id, { debtId: debt.liability.id, years: 5 }), TODAY), "debt");
    // With no interest to save, paying early gains nothing and loses nothing.
    expect(free.total).toBe(pick(compareChoices(at("0"), input(job.id, { years: 5 }), TODAY), "cash").total);
    const paid = pick(compareChoices(at("6"), input(job.id, { debtId: debt.liability.id, years: 5 }), TODAY), "debt");
    expect(paid.total).toBeGreaterThan(free.total);
    expect(paid.notes.join(" ")).toContain("paid off within this time");
  });

  it("uses part of a bonus, and refuses more than there is", () => {
    const { doc, job } = household({ bonus: p(10_000), bonusMonth: 3 });
    const c = compareChoices(doc, input(job.id, { monthly: 0, bonus: p(10_000), everyYear: false }), TODAY);
    expect(c.net).toBe(p(5_800));
    expect(pick(c, "cash").accessible).toBe(p(5_800));
    expect(() => compareChoices(doc, input(job.id, { bonus: p(10_001) }), TODAY)).toThrow("has a bonus of £10,000.00");
    expect(() => compareChoices(doc, input(job.id, { monthly: 0 }), TODAY)).toThrow("Enter an amount");
    expect(() => compareChoices(doc, input(job.id, { laterTax: "120" }), TODAY)).toThrow("tax on your pension later");
  });

  it("warns about the allowance and about money locked away", () => {
    const { doc, person, job } = household({ annualSalary: p(120_000) });
    const born = saveTaxProfile(doc, { ...profileOf(doc, person), birthMonth: "1990-06", otherPensionInput: p(55_000) }, T0);
    const c = compareChoices(born, input(job.id), TODAY);
    expect(c.accessFrom).toBe("2047-07-01");
    expect(pick(c, "sacrifice").notes.join(" ")).toContain("over the allowance");
    expect(pick(c, "sacrifice").notes).toContain("You can't use the pension within this time.");
    expect(pick(c, "top-up").notes.join(" ")).toContain("over your allowance");
  });

  it("turns a choice into scenario changes", () => {
    const { doc, job } = household({ bonus: p(10_000), bonusMonth: 3 });
    const i = input(job.id, { bonus: p(2_000), investmentReturn: "4" });
    const c = compareChoices(doc, i, TODAY);
    const from = addDays(TODAY, 1);
    expect(choiceChanges(doc, i, "sacrifice", c, TODAY)).toEqual([{ kind: "sacrifice", jobId: job.id, method: "sacrifice", monthly: p(1_000), bonus: p(2_000), from, until: null }]);
    const [monthly, lump] = choiceChanges(doc, i, "invest", c, TODAY);
    expect(monthly).toMatchObject({ kind: "invest", lump: 0, from, annualReturn: "4" });
    expect(lump).toMatchObject({ kind: "invest", monthly: 0, from: "2027-03-28" });
    expect(() => choiceChanges(doc, i, "cash", c, TODAY)).toThrow("already does");
    expect(() => choiceChanges(doc, i, "debt", c, TODAY)).toThrow("Choose a mortgage");
  });
});

describe("keeping records joined up", () => {
  it("won't lose someone's pay or pension by removing them, or a job's income link", () => {
    const { doc, person, job } = household();
    expect(() => removePerson(doc, person, T0)).toThrow("has pay details in Pay & retirement");
    expect(removePerson(removeJob(saveTaxProfile(doc, profileOf(doc, person), T0), job.id, T0), person, T0).taxProfiles).toEqual([]);
  });

  it("never counts one pension as both a pot and an income", () => {
    const x = household();
    const { doc, asset } = addAsset(x.doc, pensionAsset, { date: d("2026-12-01"), amount: p(100_000), source: "provider", note: "" }, T0);
    const withPot = savePensionPot(doc, { assetId: asset.id, personId: x.person, accessDate: null, taxFreePercent: "25" }, T0);
    const income = { personId: x.person, kind: "defined-benefit" as const, name: "SYNTHETIC final salary", currency: "GBP" as const, annualAmount: p(8_000), lumpSum: 0, priceBasis: "today" as const, priceDate: TODAY, inflation: { mode: "household" as const, rate: null }, from: d("2050-01-01"), until: null, taxable: true, survivorPercent: "50", assetId: asset.id, note: "" };
    const both = addPensionIncome(withPot, income, T0);
    expect(both.doc.pensionPots).toEqual([]);
    expectValid(both.doc);
    expect(() => savePensionPot(both.doc, { assetId: asset.id, personId: x.person, accessDate: null, taxFreePercent: "25" }, T0)).toThrow("is counted as the income");
    expect(() => addPensionIncome(both.doc, { ...income, name: "Again" }, T0)).toThrow("already linked");
    expect(() => updateAsset(both.doc, asset.id, { ...pensionAsset, type: "stocks-isa" }, T0)).toThrow("must stay a pension");
    const gone = removeHolding(both.doc, asset.id, T0);
    expect(must(gone.pensionIncomes[0]).assetId).toBeNull();
    expectValid(gone);
    expect(removePensionIncome(updatePensionIncome(both.doc, both.income.id, { ...income, annualAmount: p(9_000) }, T0), both.income.id, T0).pensionIncomes).toEqual([]);
  });

  it("checks what's entered in plain words", () => {
    const { doc, person, job } = household();
    const bad = (over: Partial<JobInput>) => () => updateJob(doc, job.id, jobInput(person, over), T0);
    expect(bad({ bonus: 100 })).toThrow("month the bonus is paid");
    expect(bad({ weeklyHours: "200" })).toThrow("hours you work");
    expect(bad({ pension: pension({ employeePercent: "101" }) })).toThrow("from 0 to 100");
    expect(bad({ pension: pension({ employerPercent: "6", matchUpTo: "5" }) })).toThrow("can't be less");
    expect(bad({ name: "Job 12345678" })).toThrow("National Insurance");
    expect(() => addJob(doc, jobInput(person), T0)).toThrow("already a job");
    expect(() => saveTaxProfile(doc, { ...profileOf(doc, person), birthMonth: "2090-01" }, T0)).toThrow("in the future");
  });
});
