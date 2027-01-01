/** The retirement plan (PRD §11.7): one for the household, checked in plain words. */
import { formatUkDate, isLocalDate, type LocalDate } from "../dates";
import { ChangeError } from "../ledger/errors";
import { isCurrencyCode } from "../money";
import { appendAudit } from "../workspace/document";
import {
  DRAW_SOURCES,
  MAX_POOR_YEARS,
  MAX_UNTIL_AGE,
  MIN_UNTIL_AGE,
  PERCENT_TEXT,
  RETURN_TEXT,
  type DrawSource,
  type RetirementPerson,
  type RetirementPlan,
  type TaxFreeChoice,
  type WorkspaceDocument,
} from "../workspace/schema";

export const DRAW_LABELS: Record<DrawSource, string> = { cash: "Cash", investments: "Investments", pensions: "Pensions" };
export const TAX_FREE_LABELS: Record<TaxFreeChoice, string> = {
  each: "A little with each withdrawal",
  upfront: "As one lump sum when work stops or the pension opens, kept in cash",
};

/** The tests start from these illustrative figures, which the owner can change. */
export const TEST_DEFAULTS = { poorReturn: "-10", poorYears: 3, extraInflation: "2", survivorCostsPercent: 70 } as const;

export type RetirementInput = Omit<RetirementPlan, "updatedAt">;

function percent(value: string, what: string, pattern = RETURN_TEXT): string {
  const v = value.trim().replace(/\s*%$/, "").replace("−", "-");
  if (!pattern.test(v) || Number(v) <= -100) throw new ChangeError(`Enter ${what} as a percentage a year, like 4 or 2.5.`);
  return v;
}

function whole(value: number, min: number, max: number, message: string): number {
  if (!Number.isInteger(value) || value < min || value > max) throw new ChangeError(message);
  return value;
}

const amount = (value: number | null, what: string): number => {
  if (value === null || !Number.isSafeInteger(value) || value < 0) throw new ChangeError(`Enter ${what} as an amount that isn't negative.`);
  return value;
};

/** When someone stops, and any part-time stage first. */
export function checkStages(doc: WorkspaceDocument, p: RetirementPerson): RetirementPerson {
  const name = doc.persons.find((x) => x.id === p.personId)?.nickname;
  if (!name) throw new ChangeError("Choose who the plan is for.");
  if (!isLocalDate(p.workEnds)) throw new ChangeError(`Enter the date ${name} stops work.`);
  if (p.reducedFrom === null) return { ...p, reducedPercent: 100 };
  if (!isLocalDate(p.reducedFrom) || p.reducedFrom >= p.workEnds) throw new ChangeError(`${name}'s part-time work has to start before they stop on ${formatUkDate(p.workEnds as LocalDate)}.`);
  return { ...p, reducedPercent: whole(p.reducedPercent, 1, 99, `Enter ${name}'s part-time pay as 1 to 99% of full pay.`) };
}

export function checkRetirementPlan(doc: WorkspaceDocument, input: RetirementInput): RetirementInput {
  if (input.people.length === 0) throw new ChangeError("Choose at least one person for the plan.");
  if (new Set(input.people.map((p) => p.personId)).size !== input.people.length) throw new ChangeError("Each person can be in the plan once.");
  if (new Set(input.drawOrder).size !== DRAW_SOURCES.length || input.drawOrder.length !== DRAW_SOURCES.length) throw new ChangeError("Put cash, investments and pensions in the order you'd use them.");
  if (!isCurrencyCode(input.livingCurrency)) throw new ChangeError("Choose the currency for living costs.");
  const entered = input.livingBasis === "entered";
  if (entered && (input.essentialCosts ?? 0) + (input.flexibleCosts ?? 0) === 0) throw new ChangeError("Enter what you expect to spend each year, or use your plan's spending.");
  return {
    people: input.people.map((p) => checkStages(doc, p)),
    untilAge: whole(input.untilAge, MIN_UNTIL_AGE, MAX_UNTIL_AGE, `Follow the plan to an age from ${MIN_UNTIL_AGE} to ${MAX_UNTIL_AGE}.`),
    livingBasis: input.livingBasis,
    essentialCosts: entered ? amount(input.essentialCosts ?? 0, "the essential costs") : null,
    flexibleCosts: entered ? amount(input.flexibleCosts ?? 0, "the flexible costs") : null,
    livingCurrency: input.livingCurrency,
    cashReturn: percent(input.cashReturn, "the interest on cash"),
    investmentReturn: percent(input.investmentReturn, "the return on investments"),
    pensionReturn: percent(input.pensionReturn, "the return on pensions"),
    payGrowth: percent(input.payGrowth, "how fast pay rises"),
    drawOrder: [...input.drawOrder],
    cashBuffer: amount(input.cashBuffer, "the cash to keep back"),
    taxFree: input.taxFree,
    bandsGrowFrom: whole(input.bandsGrowFrom, 2025, 2200, "Enter the year tax limits start to rise, like 2031."),
    survivorCostsPercent: whole(input.survivorCostsPercent, 0, 100, "Enter one person's share of costs from 0 to 100%."),
    poorReturn: percent(input.poorReturn, "the return in a poor year"),
    poorYears: whole(input.poorYears, 1, MAX_POOR_YEARS, `Test from 1 to ${MAX_POOR_YEARS} poor years.`),
    extraInflation: percent(input.extraInflation, "the extra inflation", PERCENT_TEXT),
  };
}

export function saveRetirementPlan(doc: WorkspaceDocument, input: RetirementInput, now: Date = new Date()): WorkspaceDocument {
  const retirement: RetirementPlan = { ...checkRetirementPlan(doc, input), updatedAt: now.toISOString() };
  return appendAudit({ ...doc, retirement }, "retirement.saved", "The retirement plan changed.", now);
}

export function removeRetirementPlan(doc: WorkspaceDocument, now: Date = new Date()): WorkspaceDocument {
  if (!doc.retirement) throw new ChangeError("There's no retirement plan to remove.");
  return appendAudit({ ...doc, retirement: null }, "retirement.removed", "The retirement plan removed.", now);
}
