/** What the pay, pension and tax-year records refuse, in plain words. SYNTHETIC people and figures. */
import { describe, expect, it } from "vitest";
import { expectValid, freshDoc, must, T0 } from "../../../tests/support/ledger";
import { jobInput, p, pension } from "../../../tests/support/pay";
import { textCell, writeCsv } from "../csv";
import type { LocalDate } from "../dates";
import { writeXlsx } from "../export/xlsx";
import { addAsset, addDebt, setRates, type AssetInput, type DebtInput } from "../holdings";
import { newId } from "../ids";
import { addPerson } from "../ledger/people";
import { MAX_JOBS, MAX_PENSION_INCOMES, MAX_TAX_YEARS, type PensionPot, type TaxProfile, type WorkspaceDocument } from "../workspace/schema";
import {
  addJob, addPensionIncome, choiceChanges, compareChoices, exportTaxYearCsv, importTaxYear, MAX_TAX_FILE_BYTES, profileOf, readTaxYear, removeJob, removePensionIncome, savePensionPot, saveTaxProfile, updateJob, updatePensionIncome,
  type ChoiceInput, type JobInput, type PensionIncomeInput,
} from ".";

const d = (s: string) => s as LocalDate;
const TODAY = d("2027-01-01");
const added = addPerson(freshDoc(), { nickname: "SYNTHETIC Ama", role: "adult" }, T0);
const person = added.person.id;
const asset: AssetInput = { type: "pension", nickname: "SYNTHETIC pension", provider: "", currency: "GBP", ownerIds: [], accountId: null, inHousehold: true, access: "locked", accessNote: "", status: "active", openedOn: null, closedOn: null, allocation: [], noMortgage: false };
const pot = addAsset(added.doc, asset, { date: d("2026-12-01"), amount: p(50_000), source: "provider", note: "" }, T0);
const base = pot.doc;

describe("jobs", () => {
  it.each<[string, Partial<JobInput>, RegExp]>([
    ["no name", { name: "  " }, /Enter a name for the job/],
    ["a very long name", { name: "a".repeat(81) }, /to 80 characters/],
    ["a negative salary", { annualSalary: -1 }, /yearly salary as an amount/],
    ["a person who isn't there", { personId: newId("person") }, /Choose whose it is/],
    ["a bonus month out of range", { bonus: 100, bonusMonth: 13 }, /month the bonus/],
    ["no hours", { weeklyHours: "0" }, /hours you work/],
    ["an income that isn't confirmed", { seriesId: newId("recurring") }, /no longer confirmed/],
    ["a deadline that isn't a date", { deadline: d("soon") }, /deadline as a date/],
    ["a share in words", { pension: pension({ employeePercent: "lots" }) }, /from 0 to 100/],
    ["a pension that isn't there", { pension: pension({ assetId: newId("asset") }) }, /no longer in Assets/],
    ["a long note", { note: "a".repeat(201) }, /to 200 characters/],
  ])("refuses %s", (_, over, message) => {
    expect(() => addJob(base, jobInput(person, over), T0)).toThrow(message);
  });

  it("tidies what's left blank, and keeps no bonus month without a bonus", () => {
    const { doc, job } = addJob(base, jobInput(person, { weeklyHours: " ", bonusMonth: 3, ownTakeHome: p(2_000), pension: pension({ employeePercent: "", employerPercent: "3%", matchUpTo: " " }) }), T0);
    expectValid(doc);
    expect(job).toMatchObject({ weeklyHours: null, bonusMonth: null, ownTakeHome: p(2_000), pension: { employeePercent: "0", employerPercent: "3", matchUpTo: null } });
  });

  it("stops at the most it can keep, and says when a job has gone", () => {
    const { doc, job } = addJob(base, jobInput(person), T0);
    const full: WorkspaceDocument = { ...doc, jobs: Array.from({ length: MAX_JOBS }, () => job) };
    expect(() => addJob(full, jobInput(person, { name: "Another" }), T0)).toThrow(/Up to \d+ jobs/);
    expect(() => updateJob(base, job.id, jobInput(person))).toThrow("has been removed");
    expect(() => removeJob(base, job.id)).toThrow("has been removed");
  });
});

describe("tax details", () => {
  const empty = profileOf(base, person);
  it.each<[string, Partial<TaxProfile>, RegExp]>([
    ["a month of birth that isn't one", { birthMonth: "1980-13" }, /month and year of birth/],
    ["a correction that isn't an amount", { taxAdjustment: 1.5 }, /tax correction/],
    ["unused allowance from too many years", { unusedAllowance: ["2022/23", "2023/24", "2024/25", "2025/26"].map((year) => ({ year, amount: 100 })) }, /last 3 tax years/],
    ["a State Pension date in words", { statePensionFrom: d("later") }, /State Pension date as a date/],
    ["a negative State Pension", { statePensionWeekly: -1 }, /State Pension as an amount/],
  ])("refuses %s", (_, over, message) => {
    expect(() => saveTaxProfile(base, { ...empty, ...over }, T0)).toThrow(message);
  });

  it("puts unused allowance in order and drops empty years", () => {
    const doc = expectValid(saveTaxProfile(base, { ...empty, unusedAllowance: [{ year: "2025/26", amount: 200 }, { year: "2023/24", amount: 100 }, { year: "2024/25", amount: 0 }] }, T0));
    expect(profileOf(doc, person).unusedAllowance.map((u) => u.year)).toEqual(["2023/24", "2025/26"]);
  });
});

describe("pensions", () => {
  const income: PensionIncomeInput = { personId: person, kind: "annuity", name: "SYNTHETIC annuity", currency: "GBP", annualAmount: p(3_000), lumpSum: 0, priceBasis: "today", priceDate: TODAY, inflation: { mode: "own", rate: "2.5 %" }, from: d("2040-01-01"), until: null, taxable: true, survivorPercent: "", assetId: null, note: "" };
  it.each<[string, Partial<PensionIncomeInput>, RegExp]>([
    ["an unknown currency", { currency: "££" as never }, /Choose the currency/],
    ["no start", { from: d("") }, /date it starts/],
    ["no date for the figure", { priceDate: d("") }, /date of the figure/],
    ["an end before the start", { until: d("2039-01-01") }, /can't be before the start/],
    ["nothing paid", { annualAmount: 0 }, /a lump sum, or both/],
    ["a rise in words", { inflation: { mode: "own", rate: "some" } }, /how much it rises/],
    ["no rate for its own rise", { inflation: { mode: "own", rate: null } }, /how much it rises/],
  ])("refuses an income with %s", (_, over, message) => {
    expect(() => addPensionIncome(base, { ...income, ...over }, T0)).toThrow(message);
  });

  it("keeps its own yearly rise, and none when the figure is what will really be paid", () => {
    const a = addPensionIncome(base, income, T0);
    expectValid(a.doc);
    expect(a.income).toMatchObject({ inflation: { mode: "own", rate: "2.5" }, survivorPercent: "0" });
    const two = addPensionIncome(a.doc, { ...income, name: "SYNTHETIC second", priceBasis: "quoted" }, T0);
    expect(two.income.inflation).toEqual({ mode: "none", rate: null });
    const changed = updatePensionIncome(two.doc, a.income.id, { ...income, annualAmount: p(4_000) }, T0);
    expect(changed.pensionIncomes.map((x) => x.annualAmount)).toEqual([p(4_000), p(3_000)]);
    expect(() => updatePensionIncome(base, a.income.id, income)).toThrow("has been removed");
    expect(() => removePensionIncome(base, a.income.id)).toThrow("has been removed");
    expect(() => addPensionIncome({ ...a.doc, pensionIncomes: Array.from({ length: MAX_PENSION_INCOMES }, () => a.income) }, income, T0)).toThrow(/Up to \d+ pension incomes/);
  });

  it("refuses details for a pot that isn't a pension, or a date that isn't one", () => {
    const input: PensionPot = { assetId: pot.asset.id, personId: person, accessDate: null, taxFreePercent: "25" };
    expect(() => savePensionPot(base, { ...input, assetId: newId("asset") }, T0)).toThrow("no longer in Assets");
    expect(() => savePensionPot(base, { ...input, accessDate: d("soon") }, T0)).toThrow("as a date");
  });
});

describe("comparing pension choices", () => {
  const debtInput = (over: Partial<DebtInput> = {}): DebtInput => ({ type: "mortgage", nickname: "SYNTHETIC mortgage", provider: "", currency: "GBP", ownerIds: [], accountId: null, inHousehold: true, status: "active", openedOn: null, closedOn: null, propertyId: null, terms: { repayment: "repayment", interestOnlyPart: null, instalment: 90_000, paymentDay: 1, firstPaymentDate: null, maturityDate: d("2045-12-01"), interestMethod: "monthly", overpaymentAllowance: null, earlyRepaymentCharge: null, earlyRepaymentUntil: null, paymentSeriesId: null }, ...over });
  const withDebt = (doc: WorkspaceDocument, over: Partial<DebtInput> = {}) => addDebt(doc, debtInput(over), { date: d("2026-12-31"), amount: p(120_000), source: "lender", note: "" }, T0);
  const made = addJob(base, jobInput(person, { annualSalary: p(60_000), bonus: p(5_000), bonusMonth: 1, deadline: d("2026-11-30") }), T0);
  const input = (over: Partial<ChoiceInput> = {}): ChoiceInput => ({ jobId: made.job.id, monthly: p(500), bonus: 0, everyYear: true, years: 10, cashReturn: "0", investmentReturn: "4", pensionReturn: "4", laterTax: "20", debtId: null, taxYear: 2026, ...over });
  const compare = (d0: WorkspaceDocument, over: Partial<ChoiceInput> = {}) => compareChoices(d0, input(over), TODAY);

  it.each<[string, Partial<ChoiceInput>, RegExp]>([
    ["a job that isn't there", { jobId: newId("job") }, /Choose the job/],
    ["a return in words", { cashReturn: "good" }, /interest on cash/],
    ["no years", { years: 0 }, /1 and 50 years/],
    ["more than the salary", { monthly: p(6_000) }, /more than "SYNTHETIC job" pays/],
  ])("refuses %s", (_, over, message) => {
    expect(() => compare(made.doc, over)).toThrow(message);
  });

  it("says when the month of birth is missing and when the employer's date has passed", () => {
    const notes = must(compare(made.doc).choices.find((c) => c.key === "sacrifice")).notes;
    expect(notes).toContain("Add your month of birth to see when the pension can be used.");
    expect(notes).toContain("Your employer's date for changing contributions has passed. Ask when the next one is.");
  });

  it("leaves out a loan it can't follow, and says why", () => {
    const closed = withDebt(made.doc, { status: "closed", closedOn: d("2026-12-31") });
    expect(compare(closed.doc, { debtId: closed.liability.id }).leftOut.join()).toContain("is closed, or its terms aren't entered");
    const euro = withDebt(made.doc, { currency: "EUR" as never });
    expect(compare(euro.doc, { debtId: euro.liability.id }).leftOut.join()).toContain("isn't in pounds");
    const noRate = withDebt(made.doc);
    expect(compare(noRate.doc, { debtId: noRate.liability.id }).leftOut.join()).toContain("can't be followed for 10 years");
  });

  it("pays a loan for one year only when asked, and turns that into an overpayment", () => {
    const debt = withDebt(made.doc);
    const rated = setRates(debt.doc, debt.liability.id, [{ from: d("2020-01-01"), until: null, kind: "fixed", annualRate: "5", source: "supplied", note: "" }], T0);
    const over = { debtId: debt.liability.id, everyYear: false, bonus: p(2_000) };
    const c = compare(rated, over);
    const paid = must(c.choices.find((x) => x.key === "debt"));
    // A year of payments, and nine years of interest not charged on them.
    expect(paid.debtCleared).toBeGreaterThan(c.net);
    expect(paid.debtCleared).toBeLessThan(c.net * 1.7);
    expect(choiceChanges(rated, input(over), "debt", c, TODAY)).toEqual([expect.objectContaining({ kind: "overpay", debtId: debt.liability.id, lump: c.net - Math.round(c.netMonthly) * 12, lumpDate: "2027-01-28" })]);
    expect(choiceChanges(rated, input(over), "sacrifice", c, TODAY)[0]).toMatchObject({ until: "2028-01-01" });
    const monthlyOnly = input({ debtId: debt.liability.id });
    expect(choiceChanges(rated, monthlyOnly, "debt", compareChoices(rated, monthlyOnly, TODAY), TODAY)[0]).toMatchObject({ lump: 0, lumpDate: null });
  });

  it("won't put pound amounts into a household that reports in another currency", () => {
    const other: WorkspaceDocument = { ...made.doc, household: { ...made.doc.household, reportingCurrency: "GHS" as never } };
    expect(() => choiceChanges(other, input(), "invest", compare(other), TODAY)).toThrow("aren't in pounds");
  });
});

describe("tax-year files that need a closer look", () => {
  const HEAD = ["Section", "Figure", "Value", "Unit", "What it is", "Key"];
  const file = (facts: [string, string][], rows: [string, string][]) => new TextEncoder().encode(writeCsv([...facts.map(([a, b]) => [textCell(a), textCell(""), textCell(b)]), HEAD.map(textCell), ...rows.map(([key, value]) => ["", "", value, "", "", key].map(textCell))]));
  const FACTS: [string, string][] = [["Tax year", "2027-28"], ["Status", "assumed"], ["Source", "SYNTHETIC"], ["Checked on", "31/12/2026"]];
  const read = (bytes: Uint8Array, name = "x.csv") => readTaxYear(freshDoc(), bytes, name, TODAY);

  it("reads UK dates, other ways to write the year, and amounts with £, commas and %", async () => {
    const r = await read(file(FACTS, [["personal-allowance", "£12,570.00"], ["uk-basic-rate", "20 %"]]));
    expect(r.refused).toBeNull();
    expect(r.facts).toMatchObject({ year: "2027/28", status: "assumed", checkedOn: "2026-12-31" });
    expect(r.rows.filter((x) => x.value !== null).map((x) => x.value)).toEqual(["12570", "20"]);
  });

  it("warns about a missing source, a date in the future and figures it doesn't know", async () => {
    const r = await read(file([["Tax year", "2027/28"], ["Status", "Official"], ["Source", ""], ["Checked on", "2030-01-01"]], [["uk-basic-rate", "20"], ["window-tax", "3"]]));
    expect(r.warnings).toEqual(["The date checked, 01/01/2030, is in the future.", "No source is given, so the figures can't be checked later.", "\"window-tax\" isn't a figure the app uses, so it was ignored."]);
  });

  it("refuses a date that doesn't exist, a long source, a repeated figure, and a file with none", async () => {
    const reason = async (facts: Record<string, string>, rows: [string, string][]) => (await read(file(FACTS.map(([k, v]) => [k, facts[k] ?? v]), rows))).refused;
    const one: [string, string][] = [["uk-basic-rate", "20"]];
    expect(await reason({ "Checked on": "31/02/2026" }, one)).toContain("isn't a date");
    expect(await reason({ "Checked on": "yesterday" }, one)).toContain("isn't a date");
    expect(await reason({ Source: "a".repeat(5_000) }, one)).toContain("Keep the source to");
    expect(await reason({}, [...one, ...one])).toBe('"Basic rate" is in the file twice.');
    expect(await reason({}, [["uk-basic-rate", ""]])).toContain("no figures yet");
  });

  it("refuses files that are too large or damaged", async () => {
    expect((await read(new Uint8Array(MAX_TAX_FILE_BYTES + 1))).refused).toContain("larger than");
    expect((await read(new Uint8Array([0x50, 0x4b, 1, 2, 3, 4]), "x.xlsx")).refused).not.toBeNull();
  });

  it("reads numbers, percentages and dates as Excel keeps them", async () => {
    const sheet = writeXlsx([{ name: "Tax year", columns: HEAD.map((header) => ({ header, width: 10 })), rows: [
      [{ text: "Tax year" }, null, { text: "2027/28" }, null, null, null],
      [{ text: "Status" }, null, { text: "Official" }, null, null, null],
      [{ text: "Checked on" }, null, { date: d("2026-12-30") }, null, null, null],
      [null, null, { number: "12570" }, null, null, { text: "personal-allowance" }],
      [null, null, { date: d("2027-04-06") }, null, null, { text: "uk-basic-rate" }],
    ] }], { title: "t", createdAt: T0 });
    const r = await read(sheet, "x.xlsx");
    expect(r.facts?.checkedOn).toBe("2026-12-30");
    expect(must(r.rows.find((x) => x.key === "personal-allowance")).value).toBe("12570");
    expect(must(r.rows.find((x) => x.key === "uk-basic-rate")).problem).toBe("is a date, not a number.");
  });

  it("keeps at most the years it allows, and won't export a year it doesn't have", async () => {
    const preview = await read(file(FACTS, [["uk-basic-rate", "20"]]));
    const one = importTaxYear(freshDoc(), preview, T0);
    const years = Array.from({ length: MAX_TAX_YEARS }, (_, i) => ({ ...one.year, id: newId("taxYear"), year: `${2100 + i}/${String((i + 1) % 100).padStart(2, "0")}` }));
    expect(() => importTaxYear({ ...freshDoc(), taxYears: years }, preview, T0)).toThrow(/Up to \d+ tax years/);
    expect(() => importTaxYear(freshDoc(), { ...preview, facts: null })).toThrow("can't be imported");
    expect(() => exportTaxYearCsv(freshDoc(), "1999/00")).toThrow("no figures for 1999/00");
  });
});
