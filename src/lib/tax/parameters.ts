/**
 * What each tax-year figure is (PRD §11.3 "date-stamp each parameter").
 * One list drives the built-in years, the template, exports, the format
 * guide and the reader, so they can't drift apart.
 */
import type { TaxKey, TaxYearStatus } from "../workspace/schema";

export interface TaxParameter {
  readonly key: TaxKey;
  readonly group: string;
  readonly label: string;
  /** Pounds, or a percentage. */
  readonly unit: "£" | "%";
  readonly help: string;
  /** Rules that don't exist in every tax year: blank is normal. */
  readonly optional: boolean;
}

const INCOME = "Income tax";
const SCOTLAND = "Income tax in Scotland";
const NI = "National Insurance";
const LOANS = "Student loans";
const PENSIONS = "Pensions";
const OTHER = "Other";

const row = (key: TaxKey, group: string, label: string, unit: "£" | "%", help: string, optional = false): TaxParameter => ({ key, group, label, unit, help, optional });
const AFTER = "Income after the Personal Allowance.";

export const TAX_PARAMETERS: readonly TaxParameter[] = [
  row("personal-allowance", INCOME, "Personal Allowance", "£", "Income a year with no tax."),
  row("allowance-taper-from", INCOME, "Allowance starts to fall at", "£", "Adjusted net income above this lowers the allowance by £1 for every £2."),
  row("uk-basic-rate", INCOME, "Basic rate", "%", "England, Wales and Northern Ireland. Also the tax relief pension providers claim."),
  row("uk-basic-to", INCOME, "Basic rate up to", "£", AFTER),
  row("uk-higher-rate", INCOME, "Higher rate", "%", ""),
  row("uk-higher-to", INCOME, "Higher rate up to", "£", AFTER),
  row("uk-additional-rate", INCOME, "Additional rate", "%", "Above the higher rate limit."),
  row("scot-starter-rate", SCOTLAND, "Starter rate", "%", ""),
  row("scot-starter-to", SCOTLAND, "Starter rate up to", "£", AFTER),
  row("scot-basic-rate", SCOTLAND, "Basic rate", "%", ""),
  row("scot-basic-to", SCOTLAND, "Basic rate up to", "£", AFTER),
  row("scot-intermediate-rate", SCOTLAND, "Intermediate rate", "%", ""),
  row("scot-intermediate-to", SCOTLAND, "Intermediate rate up to", "£", AFTER),
  row("scot-higher-rate", SCOTLAND, "Higher rate", "%", ""),
  row("scot-higher-to", SCOTLAND, "Higher rate up to", "£", AFTER),
  row("scot-advanced-rate", SCOTLAND, "Advanced rate", "%", ""),
  row("scot-advanced-to", SCOTLAND, "Advanced rate up to", "£", AFTER),
  row("scot-top-rate", SCOTLAND, "Top rate", "%", "Above the advanced rate limit."),
  row("ni-primary-week", NI, "Employees pay from, a week", "£", "Primary threshold."),
  row("ni-primary-month", NI, "Employees pay from, a month", "£", "Primary threshold."),
  row("ni-upper-week", NI, "Upper earnings limit, a week", "£", "Also where employers start paying for people under 21 and apprentices under 25."),
  row("ni-upper-month", NI, "Upper earnings limit, a month", "£", ""),
  row("ni-secondary-week", NI, "Employers pay from, a week", "£", "Secondary threshold."),
  row("ni-secondary-month", NI, "Employers pay from, a month", "£", "Secondary threshold."),
  row("ni-main-rate", NI, "Employee main rate", "%", "Between the two limits."),
  row("ni-upper-rate", NI, "Employee rate above the upper limit", "%", ""),
  row("ni-deferment-rate", NI, "Employee rate for category J", "%", "Between the two limits, when National Insurance is deferred."),
  row("ni-employer-rate", NI, "Employer rate", "%", ""),
  row("student-1", LOANS, "Plan 1 threshold", "£", "A year."),
  row("student-2", LOANS, "Plan 2 threshold", "£", "A year."),
  row("student-4", LOANS, "Plan 4 threshold", "£", "A year."),
  row("student-5", LOANS, "Plan 5 threshold", "£", "A year. Repayments started in April 2026.", true),
  row("student-postgraduate", LOANS, "Postgraduate loan threshold", "£", "A year."),
  row("student-rate", LOANS, "Student loan rate", "%", "Of pay above the threshold."),
  row("postgraduate-rate", LOANS, "Postgraduate loan rate", "%", "Of pay above the threshold."),
  row("annual-allowance", PENSIONS, "Annual allowance", "£", "The most that can go into pensions in a tax year before a tax charge."),
  row("flexible-access-allowance", PENSIONS, "Allowance after flexible access", "£", "The money purchase annual allowance."),
  row("taper-threshold-income", PENSIONS, "Taper: threshold income", "£", "The allowance can only be tapered above this."),
  row("taper-adjusted-income", PENSIONS, "Taper: adjusted income", "£", "The allowance falls by £1 for every £2 above this."),
  row("taper-minimum", PENSIONS, "Taper: lowest allowance", "£", ""),
  row("relief-minimum", PENSIONS, "Tax relief without earnings, up to", "£", "Your own contributions get relief up to your earnings, or this if it's more."),
  row("lump-sum-allowance", PENSIONS, "Lump sum allowance", "£", "The most you can take tax-free from pensions over your life."),
  row("qualifying-from", PENSIONS, "Qualifying earnings from", "£", "A year."),
  row("qualifying-to", PENSIONS, "Qualifying earnings to", "£", "A year."),
  row("minimum-wage", OTHER, "Minimum wage, 21 and over", "£", "An hour. Salary sacrifice can't take pay below it."),
  row("state-pension-week", OTHER, "Full new State Pension", "£", "A week."),
  row("sacrifice-ni-limit", OTHER, "Salary sacrifice free of National Insurance, up to", "£", "A year, for pension contributions. The limit starts on 6 April 2029.", true),
  row("pensions-tax-allowance", OTHER, "Pensions Tax Allowance", "£", "Tax taken off for people over State Pension age on low incomes, from April 2027.", true),
  row("pensions-tax-allowance-income", OTHER, "Pensions Tax Allowance falls above", "£", "By £1 for every £3 of income above this.", true),
];

export const TAX_STATUS_LABELS: Record<TaxYearStatus, string> = {
  official: "Official",
  announced: "Announced, not final",
  assumed: "Your assumption",
};

const BY_KEY = new Map(TAX_PARAMETERS.map((p) => [p.key, p]));
export const parameter = (key: TaxKey): TaxParameter => BY_KEY.get(key) as TaxParameter;
