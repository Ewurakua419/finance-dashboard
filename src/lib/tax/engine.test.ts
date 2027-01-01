/**
 * UK tax and National Insurance (PRD T09), against GOV.UK's own examples
 * where there are any and figures worked out by hand from the published
 * rates everywhere else. The working is in the comments.
 */
import { describe, expect, it } from "vitest";
import { job, p, pension, profile } from "../../../tests/support/pay";
import { must } from "../../../tests/support/ledger";
import type { TaxKey, TaxYearFigures } from "../workspace/schema";
import { newId } from "../ids";
import { allowanceCheck } from "./allowance";
import { employeeNi, incomeTax, jobPay, personYear, wholeYear, type PayStage } from "./engine";
import { BUILT_IN_YEARS, ratesFor, type TaxRates } from "./years";

const NONE = { taxYears: [] };
const r26 = must(ratesFor(NONE, 2026));
const r25 = must(ratesFor(NONE, 2025));
const year = (stages: PayStage[], over: Partial<Parameters<typeof personYear>[0]> = {}) => personYear({ rates: r26, region: "ruk", stages, otherIncome: 0, taxAdjustment: 0, ...over });
const taxOn = (r: TaxRates, income: number, region: "ruk" | "scotland" = "ruk", reliefGross = 0) => incomeTax(r, { region, income: p(income), reliefGross: p(reliefGross) }).tax;

describe("income tax", () => {
  it("follows the England, Wales and Northern Ireland bands", () => {
    expect(taxOn(r26, 12_570)).toBe(0);
    expect(taxOn(r26, 35_000)).toBe(p(4_486)); // 22,430 × 20%
    expect(taxOn(r26, 60_000)).toBe(p(11_432)); // 37,700 × 20% + 9,730 × 40%
    expect(taxOn(r26, 150_000)).toBe(p(53_703)); // 7,540 + 87,440 × 40% + 24,860 × 45%, with no allowance
  });

  it("takes the allowance away above £100,000, £1 for every full £2", () => {
    expect(taxOn(r26, 100_000)).toBe(p(27_432));
    expect(taxOn(r26, 110_000)).toBe(p(33_432)); // allowance 7,570: 7,540 + 64,730 × 40%
    expect(incomeTax(r26, { region: "ruk", income: p(100_001.99) }).allowance).toBe(p(12_570));
    expect(incomeTax(r26, { region: "ruk", income: p(100_002) }).allowance).toBe(p(12_569));
    expect(incomeTax(r26, { region: "ruk", income: p(125_139.99) }).allowance).toBe(p(1));
    expect(incomeTax(r26, { region: "ruk", income: p(125_140) }).allowance).toBe(0);
  });

  it("uses each year's Scottish bands", () => {
    expect(taxOn(r26, 50_000, "scotland")).toBe(p(8_982.05)); // 753.73 + 2,597.80 + 2,968.56 + 2,661.96
    expect(taxOn(r25, 50_000, "scotland")).toBe(p(9_013.8)); // 537.13 + 2,418.80 + 3,395.91 + 2,661.96
    const bands = incomeTax(r26, { region: "scotland", income: p(200_000) }).bands;
    expect(bands.map((b) => b.name)).toEqual(["Starter rate", "Basic rate", "Intermediate rate", "Higher rate", "Advanced rate", "Top rate"]);
    expect(bands.reduce((n, b) => n + b.amount, 0)).toBe(p(200_000));
  });

  it("matches GOV.UK's relief at source example: £60,270 pay, £12,000 paid in, extra relief on £10,000", () => {
    expect(taxOn(r26, 60_270) - taxOn(r26, 60_270, "ruk", 12_000)).toBe(p(2_000));
  });

  it("brings the allowance back when relief at source lowers adjusted net income", () => {
    // 110,000 less 10,000 paid in: full allowance, and 10,000 more at the basic rate.
    expect(taxOn(r26, 110_000) - taxOn(r26, 110_000, "ruk", 10_000)).toBe(p(4_000));
  });
});

describe("the Pensions Tax Allowance, from April 2027 (GOV.UK's examples)", () => {
  const values: [TaxKey, string][] = [...(Object.entries(must(BUILT_IN_YEARS[1]).values) as [TaxKey, string][]), ["pensions-tax-allowance", "94"], ["pensions-tax-allowance-income", "13037"]];
  const figures: TaxYearFigures = { id: newId("taxYear"), year: "2027/28", status: "announced", source: "SYNTHETIC", checkedOn: null, fileName: "t.csv", importedAt: "2027-01-01T00:00:00.000Z", values: values.map(([key, value]) => ({ key, value })) };
  const r27 = must(ratesFor({ taxYears: [figures] }, 2027));
  const bill = (income: number, older = true) => incomeTax(r27, { region: "ruk", income: p(income), overStatePensionAge: older }).tax;

  it("removes, shrinks and then ends", () => {
    expect(bill(12_970)).toBe(0);
    expect(bill(13_036.4)).toBe(0);
    expect(bill(13_186.4)).toBe(p(123.28 - 44));
    expect(bill(13_400)).toBe(p(166));
    expect(bill(13_036.4, false)).toBe(p(93.28));
  });
});

describe("National Insurance", () => {
  it("is worked out pay day by pay day on the published thresholds", () => {
    expect(employeeNi(r26, "A", "monthly", p(1_048))).toBe(0);
    expect(employeeNi(r26, "A", "monthly", p(5_000))).toBe(p(267.5)); // 3,141 × 8% + 811 × 2%
    expect(employeeNi(r26, "A", "weekly", p(1_000))).toBe(p(58.66)); // 725 × 8% + 33 × 2%
    expect(employeeNi(r26, "A", "four-weekly", p(4_000))).toBe(p(234.64)); // four times the week's limits: 2,900 × 8% + 132 × 2%
    expect(employeeNi(r26, "C", "monthly", p(5_000))).toBe(0);
    expect(employeeNi(r26, "J", "monthly", p(5_000))).toBe(p(79.04)); // 3,952 × 2%
  });

  it("charges a bonus in the month it's paid", () => {
    const pay = jobPay(r26, wholeYear(job({ annualSalary: p(30_000), bonus: p(12_000), bonusMonth: 3 })));
    expect(pay.ni).toBe(p(11 * 116.16 + 457.5)); // ordinary months 1,452 × 8%; bonus month 251.28 + 10,311 × 2%
  });

  it("charges employers from their own threshold, and from the upper limit for under-21s and apprentices", () => {
    const at = (niCategory: "A" | "M" | "H") => jobPay(r26, wholeYear(job({ annualSalary: p(60_000), niCategory }))).employerNi;
    expect(at("A")).toBe(p(8_249.4)); // 12 × (5,000 − 417) × 15%
    expect(at("M")).toBe(p(1_459.8)); // 12 × 811 × 15%
    expect(at("H")).toBe(at("M"));
  });

  it("adds up to the exact salary when it doesn't divide evenly", () => {
    for (const frequency of ["monthly", "four-weekly", "fortnightly", "weekly"] as const) {
      expect(jobPay(r26, wholeYear(job({ annualSalary: 3_500_001, frequency }))).gross).toBe(3_500_001);
      expect(jobPay(r26, wholeYear(job({ annualSalary: 3_500_001, frequency, bonus: 77, bonusMonth: 5 }))).gross).toBe(3_500_078);
    }
  });
});

describe("take-home pay", () => {
  it("matches a hand calculation at £35,000", () => {
    const y = year([wholeYear(job())]);
    expect(y.incomeTax.tax).toBe(p(4_486));
    expect(y.ni).toBe(p(1_793.88)); // 12 × 149.49
    expect(y.takeHome).toBe(p(28_720.12));
  });

  it("takes student loans on each pay day, rounded down to whole pounds", () => {
    const pay = jobPay(r26, wholeYear(job({ annualSalary: p(36_000), studentPlan: "2", postgraduateLoan: true })));
    // Plan 2: 3,000 − 2,448.75 = 551.25 × 9% = 49.61 → £49. Postgraduate: 3,000 − 1,750 = 1,250 × 6% = £75.
    expect(pay.studentLoan).toBe(p(12 * (49 + 75)));
  });

  it("says when a year's figures don't have a threshold that's needed", () => {
    expect(() => jobPay(r25, wholeYear(job({ studentPlan: "5" })))).toThrow("The 2025/26 figures don't have: plan 5 threshold. Add it in Tax years.");
  });

  it("keeps each job's National Insurance separate but taxes them together", () => {
    const both = year([wholeYear(job({ annualSalary: p(12_000) })), wholeYear(job({ annualSalary: p(12_000) }))]);
    expect(both.ni).toBe(0); // each is under the threshold on its own
    expect(both.incomeTax.tax).toBe(p(2_286)); // (24,000 − 12,570) × 20%
  });

  it("charges other income after pay, without lowering take-home", () => {
    const y = year([wholeYear(job({ annualSalary: p(50_270) }))], { otherIncome: p(1_000) });
    expect(y.payTax).toBe(p(7_540));
    expect(y.otherTax).toBe(p(400));
  });
});

describe("pension contributions", () => {
  const at60 = { annualSalary: p(60_000) };
  const takeHome = (stage: PayStage) => year([stage]).takeHome;

  it("salary sacrifice saves tax and National Insurance, and the employer saves too", () => {
    const base = wholeYear(job(at60));
    const given = wholeYear(job({ ...at60, pension: pension({ niSharePercent: "50" }) }), { extraSacrifice: p(12_000) });
    expect(takeHome(base)).toBe(p(45_358)); // 60,000 − 11,432 − 3,210
    expect(takeHome(given)).toBe(p(38_080.08)); // 48,000 − 7,086 − 2,833.92
    const pay = jobPay(r26, given);
    expect(pay.niShare).toBe(p(900)); // half of 12 × 1,000 × 15%
    expect(pay.pensionAdded).toBe(p(12_900));
  });

  it("net pay saves tax but not National Insurance", () => {
    const y = year([wholeYear(job({ annualSalary: p(48_000), pension: pension({ method: "net-pay", employeePercent: "5", employerPercent: "3" }) }))]);
    expect(y.incomeTax.tax).toBe(p(6_606)); // (48,000 − 2,400 − 12,570) × 20%
    expect(y.ni).toBe(year([wholeYear(job({ annualSalary: p(48_000) }))]).ni);
    expect(y.pensionAdded).toBe(p(3_840));
  });

  it("relief at source costs 80p for each £1 that reaches the pension", () => {
    const y = year([wholeYear(job({ annualSalary: p(48_000), pension: pension({ method: "relief-at-source", employeePercent: "5" }) }))]);
    const pay = must(y.jobs[0]);
    expect([pay.reliefNet, pay.reliefGross]).toEqual([p(1_920), p(2_400)]);
    expect(y.incomeTax.tax).toBe(p(7_086));
  });

  it("counts only the qualifying band when the scheme does", () => {
    const pay = jobPay(r26, wholeYear(job({ annualSalary: p(60_000), pension: pension({ method: "net-pay", employeePercent: "5", employerPercent: "3", pensionable: "qualifying" }) })));
    // Each month: 4,189.17 − 520 = 3,669.17; 5% = 183.46 and 3% = 110.08
    expect([pay.netPayContribution, pay.employer]).toEqual([p(12 * 183.46), p(12 * 110.08)]);
  });

  it("matches extra contributions until the employer's limit", () => {
    const terms = pension({ employeePercent: "5", employerPercent: "5", matchUpTo: "8" });
    const employer = (extra: number) => jobPay(r26, wholeYear(job({ ...at60, pension: terms }), { extraSacrifice: p(extra) })).employer;
    expect(employer(0)).toBe(p(3_000));
    expect(employer(1_200)).toBe(p(4_200));
    expect(employer(6_000)).toBe(p(4_800)); // 8% of 60,000
  });

  it("charges National Insurance on sacrifice above £2,000 a year from April 2029, and not before", () => {
    const stage = wholeYear(job(at60), { extraSacrifice: p(6_000) });
    const r28 = must(ratesFor(NONE, 2028));
    const r29 = must(ratesFor(NONE, 2029));
    const saved = (r: TaxRates) => jobPay(r, wholeYear(job(at60))).ni - jobPay(r, stage).ni;
    // 5,000 a month down to 4,500: all above the upper limit, so 2%.
    expect(saved(r28)).toBe(p(120));
    expect(saved(r29)).toBe(p(39.96)); // charged on 4,833.33 a month: 267.50 − (251.28 + 12.89) = 3.33
  });

  it("refuses to give up more than a pay day pays", () => {
    expect(() => jobPay(r26, wholeYear(job({ annualSalary: p(12_000) }), { extraSacrifice: p(13_000) }))).toThrow("more than");
  });
});

describe("the annual allowance", () => {
  const check = (stage: PayStage, over = {}) => allowanceCheck(r26, "ruk", profile(over), year([stage]));
  const high = (salary: number, sacrifice: number, employerPercent = "0") => wholeYear(job({ annualSalary: p(salary), pension: pension({ employerPercent }) }), { extraSacrifice: p(sacrifice) });

  it("isn't tapered when threshold income is £200,000 or less, whatever is paid in", () => {
    const c = check(high(200_000, 0, "40"));
    expect([c.thresholdIncome, c.adjustedIncome, c.allowance]).toEqual([p(200_000), p(280_000), p(60_000)]);
    expect(c.status).toBe("over");
  });

  it("falls by £1 for every £2 above £260,000, and no lower than £10,000", () => {
    expect(check(high(300_000, 0)).allowance).toBe(p(40_000));
    expect(check(high(360_000, 0)).allowance).toBe(p(10_000));
    expect(check(high(500_000, 0)).allowance).toBe(p(10_000));
  });

  it("adds pay given up back in, so sacrifice can't avoid the taper", () => {
    const c = check(high(300_000, 20_000));
    expect([c.thresholdIncome, c.adjustedIncome, c.allowance]).toEqual([p(300_000), p(300_000), p(40_000)]);
  });

  it("uses only the last three years' unused allowance", () => {
    const unusedAllowance = [{ year: "2022/23", amount: p(50_000) }, { year: "2023/24", amount: p(5_000) }, { year: "2025/26", amount: p(3_000) }];
    const c = check(high(150_000, 67_000), { unusedAllowance });
    expect([c.broughtForward, c.broughtForwardUsed, c.excess, c.left]).toEqual([p(8_000), p(7_000), 0, p(1_000)]);
    expect(c.status).toBe("uses-brought-forward");
  });

  it("charges the excess at the person's own highest rates", () => {
    const c = check(high(150_000, 70_000));
    expect(c.excess).toBe(p(10_000));
    expect(c.charge).toBe(p(4_000)); // income 80,000, so all at 40%
  });

  it("limits money purchase saving to £10,000 after flexible access, and brings nothing forward for it", () => {
    const c = check(high(60_000, 15_000), { flexibleAccess: true, unusedAllowance: [{ year: "2025/26", amount: p(40_000) }] });
    expect([c.flexibleLimit, c.excess, c.left]).toEqual([p(10_000), p(5_000), 0]);
  });

  it("counts other pensions and a final salary pension's input", () => {
    const c = check(high(60_000, 10_000), { otherPensionInput: p(5_000), dbInput: p(20_000) });
    expect([c.input, c.left]).toEqual([p(35_000), p(25_000)]);
  });
});
