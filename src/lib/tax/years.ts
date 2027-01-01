/**
 * Tax years and the figures for each (PRD §11.3). 2025/26 and 2026/27 are
 * built in, checked against GOV.UK on 1 January 2027. Any other year comes
 * from a file the owner imports, which is used ahead of the built-in one.
 *
 * A year with no figures of its own uses the latest earlier year, and always
 * says so: today's rates are never quietly treated as the rates of a future
 * year (§11.3 "never bake today's rates into all future retirement years").
 * The one law already passed for a later year, the 2029 limit on salary
 * sacrifice, is added on top and named.
 */
import { addMonths, daysInMonth, fromParts, toParts, type LocalDate } from "../dates";
import { ChangeError } from "../ledger/errors";
import { TAX_KEYS, type TaxKey, type TaxYearFigures, type TaxYearStatus, type WorkspaceDocument } from "../workspace/schema";
import { parameter } from "./parameters";

/** Tax years are known by the calendar year their 6 April falls in. */
export function taxYearStart(date: LocalDate): number {
  const { year, month, day } = toParts(date);
  return month > 4 || (month === 4 && day >= 6) ? year : year - 1;
}
export const taxYearLabel = (start: number): string => `${start}/${String((start + 1) % 100).padStart(2, "0")}`;
export const startOfLabel = (label: string): number => Number(label.slice(0, 4));
export const taxYearDates = (start: number): { from: LocalDate; to: LocalDate } => ({ from: fromParts(start, 4, 6), to: fromParts(start + 1, 4, 5) });

export class MissingFigureError extends ChangeError {
  constructor(year: string, keys: readonly TaxKey[]) {
    super(`The ${year} figures don't have: ${keys.map((k) => parameter(k).label.toLowerCase()).join(", ")}. Add ${keys.length === 1 ? "it" : "them"} in Tax years.`);
    this.name = "MissingFigureError";
  }
}

export interface TaxRates {
  /** The year asked for. */
  readonly start: number;
  readonly year: string;
  /** The year the figures belong to: the same, or the latest earlier one. */
  readonly basedOn: string;
  readonly status: TaxYearStatus;
  readonly source: string;
  readonly checkedOn: LocalDate | null;
  readonly values: ReadonlyMap<TaxKey, number>;
}

export interface BuiltInYear {
  readonly year: string;
  readonly source: string;
  readonly checkedOn: LocalDate;
  readonly values: Partial<Record<TaxKey, string>>;
}

const SHARED: Partial<Record<TaxKey, string>> = {
  "personal-allowance": "12570",
  "allowance-taper-from": "100000",
  "uk-basic-rate": "20",
  "uk-basic-to": "37700",
  "uk-higher-rate": "40",
  "uk-higher-to": "125140",
  "uk-additional-rate": "45",
  "scot-starter-rate": "19",
  "scot-basic-rate": "20",
  "scot-intermediate-rate": "21",
  "scot-intermediate-to": "31092",
  "scot-higher-rate": "42",
  "scot-higher-to": "62430",
  "scot-advanced-rate": "45",
  "scot-advanced-to": "125140",
  "scot-top-rate": "48",
  "ni-primary-week": "242",
  "ni-primary-month": "1048",
  "ni-upper-week": "967",
  "ni-upper-month": "4189",
  "ni-secondary-week": "96",
  "ni-secondary-month": "417",
  "ni-main-rate": "8",
  "ni-upper-rate": "2",
  "ni-deferment-rate": "2",
  "ni-employer-rate": "15",
  "student-postgraduate": "21000",
  "student-rate": "9",
  "postgraduate-rate": "6",
  "annual-allowance": "60000",
  "flexible-access-allowance": "10000",
  "taper-threshold-income": "200000",
  "taper-adjusted-income": "260000",
  "taper-minimum": "10000",
  "relief-minimum": "3600",
  "lump-sum-allowance": "268275",
  "qualifying-from": "6240",
  "qualifying-to": "50270",
};
const CHECKED = "2027-01-01" as LocalDate;
const GOV = "GOV.UK: income tax rates and allowances; National Insurance rates and categories; rates and thresholds for employers; pension schemes rates; Scottish Income Tax; minimum wage rates; new State Pension";

export const BUILT_IN_YEARS: readonly BuiltInYear[] = [
  {
    year: "2025/26",
    source: GOV,
    checkedOn: CHECKED,
    values: { ...SHARED, "scot-starter-to": "2827", "scot-basic-to": "14921", "student-1": "26065", "student-2": "28470", "student-4": "32745", "minimum-wage": "12.21", "state-pension-week": "230.25" },
  },
  {
    year: "2026/27",
    source: GOV,
    checkedOn: CHECKED,
    values: { ...SHARED, "scot-starter-to": "3967", "scot-basic-to": "16956", "student-1": "26900", "student-2": "29385", "student-4": "33795", "student-5": "25000", "minimum-wage": "12.71", "state-pension-week": "241.3" },
  },
];

/** Law already passed that starts in a later tax year. */
export const FUTURE_RULES: readonly { readonly from: number; readonly key: TaxKey; readonly value: string; readonly note: string }[] = [
  { from: 2029, key: "sacrifice-ni-limit", value: "2000", note: "From 6 April 2029, pension salary sacrifice above £2,000 a year has National Insurance to pay (law since 29 April 2026)." },
];

/** Money as pence, rates as millionths: both exact whole numbers. */
function parse(key: TaxKey, value: string): number {
  return Math.round(Number(value) * (parameter(key).unit === "£" ? 100 : 10_000));
}

function toRates(start: number, basedOn: string, from: { status: TaxYearStatus; source: string; checkedOn: LocalDate | null }, values: Iterable<readonly [TaxKey, string]>): TaxRates {
  const map = new Map<TaxKey, number>();
  for (const [key, value] of values) map.set(key, parse(key, value));
  if (startOfLabel(basedOn) < start) {
    for (const rule of FUTURE_RULES) if (rule.from <= start && rule.from > startOfLabel(basedOn) && !map.has(rule.key)) map.set(rule.key, parse(rule.key, rule.value));
  }
  return { start, year: taxYearLabel(start), basedOn, ...from, values: map };
}

const entries = (v: BuiltInYear["values"]) => TAX_KEYS.flatMap((k): [TaxKey, string][] => (v[k] === undefined ? [] : [[k, v[k] as string]]));

/** The figures for a tax year, or null when there are none for it or any year before it. */
export function ratesFor(doc: Pick<WorkspaceDocument, "taxYears">, start: number): TaxRates | null {
  const label = taxYearLabel(start);
  const years = [...new Set([...doc.taxYears.map((t) => t.year), ...BUILT_IN_YEARS.map((b) => b.year)])].filter((y) => y <= label).sort();
  const year = years.at(-1);
  if (year === undefined) return null;
  const own = doc.taxYears.find((t) => t.year === year);
  if (own) return toRates(start, year, own, own.values.map((v) => [v.key, v.value] as const));
  const built = BUILT_IN_YEARS.find((b) => b.year === year) as BuiltInYear;
  return toRates(start, year, { status: "official", source: built.source, checkedOn: built.checkedOn }, entries(built.values));
}

/** Owner-imported and built-in years, newest first, for the Tax years tab. */
export function knownYears(doc: Pick<WorkspaceDocument, "taxYears">): { year: string; own: TaxYearFigures | null; builtIn: BuiltInYear | null }[] {
  return [...new Set([...doc.taxYears.map((t) => t.year), ...BUILT_IN_YEARS.map((b) => b.year)])]
    .sort()
    .reverse()
    .map((year) => ({ year, own: doc.taxYears.find((t) => t.year === year) ?? null, builtIn: BUILT_IN_YEARS.find((b) => b.year === year) ?? null }));
}

/** One figure, or an error naming what's missing. */
export function figure(r: TaxRates, key: TaxKey): number {
  const v = r.values.get(key);
  if (v === undefined) throw new MissingFigureError(r.basedOn, [key]);
  return v;
}

/** A plain sentence about where a year's figures come from, or null when they're its own official ones. */
export function ratesNote(r: TaxRates): string | null {
  if (r.basedOn !== r.year) {
    const rules = FUTURE_RULES.filter((f) => f.from <= r.start && f.from > startOfLabel(r.basedOn)).map((f) => ` ${f.note}`).join("");
    return `There are no figures for ${r.year} yet, so ${r.basedOn} ones are used.${rules} Import the ${r.year} figures in Tax years when they're published.`;
  }
  if (r.status === "announced") return `The ${r.year} figures were announced but may change.`;
  if (r.status === "assumed") return `The ${r.year} figures are your own assumption.`;
  return null;
}

const GROWING = /^(personal-allowance|uk-.*-to|scot-.*-to|ni-(primary|upper|secondary)-(week|month)|student-(1|2|4|5|postgraduate)|pensions-tax-allowance-income)$/;

/** The same rates with thresholds raised by a factor, for years far ahead. Percentages and pension limits don't move. */
export function raiseThresholds(r: TaxRates, factor: number): TaxRates {
  if (factor === 1) return r;
  return { ...r, values: new Map([...r.values].map(([k, v]) => [k, GROWING.test(k) ? Math.round((v * factor) / 100) * 100 : v])) };
}

// ── Ages ────────────────────────────────────────────────────────────────────

const monthsFrom = (a: string, b: string) => (Number(b.slice(0, 4)) - Number(a.slice(0, 4))) * 12 + Number(b.slice(5)) - Number(a.slice(5));
/** The first day of the month after someone born in `birthMonth` reaches an age: the day itself isn't known. */
export function reaches(birthMonth: string, years: number, months = 0): LocalDate {
  return addMonths(`${birthMonth}-01` as LocalDate, years * 12 + months + 1);
}

/**
 * State Pension age from the official timetable (GOV.UK, checked 1 January
 * 2027): 66, rising to 67 for births from April 1960, and to 68 for births
 * from April 1977. Steps fall on the 6th, so a month on a step uses the later
 * age: only the month is recorded.
 */
export function statePensionAge(birthMonth: string): { readonly years: number; readonly months: number } {
  for (const [from, years] of [["1977-04", 67], ["1960-04", 66]] as const) {
    const k = monthsFrom(from, birthMonth);
    if (k >= 11) return { years: years + 1, months: 0 };
    if (k >= 0) return { years, months: k + 1 };
  }
  return { years: 66, months: 0 };
}
export function statePensionDate(birthMonth: string): LocalDate {
  const { years, months } = statePensionAge(birthMonth);
  return reaches(birthMonth, years, months);
}

/** The normal minimum pension age is 55, and 57 from 6 April 2028. */
export const ACCESS_AGE_CHANGE = "2028-04-06" as LocalDate;
/**
 * When a pension can first be used. Someone who reaches 55 before the change
 * but not 57 can only start before it; the later date is used so money is
 * never counted too early, and the owner can enter their scheme's own date.
 */
export function normalAccessDate(birthMonth: string): LocalDate {
  const at57 = reaches(birthMonth, 57);
  return at57 <= ACCESS_AGE_CHANGE ? reaches(birthMonth, 55) : at57;
}

/** Whole years of age on a date, from the birth month. */
export function ageOn(birthMonth: string, date: LocalDate): number {
  return Math.floor(monthsFrom(birthMonth, date.slice(0, 7)) / 12);
}

/** The last day of the month someone reaches an age. */
export function endOfAge(birthMonth: string, years: number): LocalDate {
  const { year, month } = toParts(addMonths(`${birthMonth}-01` as LocalDate, years * 12));
  return fromParts(year, month, daysInMonth(year, month));
}
