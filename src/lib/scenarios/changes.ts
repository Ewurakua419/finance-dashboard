/**
 * One scenario change (PRD §12): the owner-facing checks and the plain
 * description used in the editor, comparisons, exports and the adoption
 * review. A change may name a record that has since been removed: it is
 * described as such, and the calculation leaves it out and says so.
 */
import { formatUkDate, isLocalDate, type LocalDate } from "../dates";
import { ChangeError } from "../ledger/errors";
import { formatMoney, isCurrencyCode, money, type CurrencyCode } from "../money";
import { checkStages } from "../retirement/records";
import { MAX_CHANGE_PERCENT, MAX_INFLATION_PERIODS, MAX_SHIFT_MONTHS, MAX_UNTIL_AGE, MIN_UNTIL_AGE, PERCENT_TEXT, RETURN_TEXT, type ScenarioChange, type ScenarioChangeKind, type WorkspaceDocument } from "../workspace/schema";

export const CHANGE_LABELS: Record<ScenarioChangeKind, string> = {
  income: "Regular income goes up, down or stops",
  everyday: "Everyday spending goes up or down",
  item: "A new cost or income",
  planned: "A planned cost or income changes",
  goal: "A goal's costs, dates or saving change",
  allocation: "Money set aside goes to a goal",
  release: "Money set aside is freed up",
  overpay: "Pay more off a mortgage or loan",
  refinance: "Refinance a mortgage or loan",
  "loan-rate": "A mortgage or loan rate changes",
  invest: "Invest money",
  inflation: "Household inflation is different",
  fx: "An exchange rate moves",
  sacrifice: "More of your pay goes into a pension",
  pay: "A salary changes",
  retire: "Someone stops work at a different time",
  "later-life": "Other retirement assumptions change",
};

const LONG_NUMBER = /\d{6,}/;

const signed = (n: number) => `${n > 0 ? "+" : n < 0 ? "−" : ""}${Math.abs(n)}%`;
const between = (from: LocalDate, until: LocalDate | null) => `from ${formatUkDate(from)}${until ? ` to ${formatUkDate(until)}` : ""}`;
const returnLabel = (text: string) => `${text.replace("-", "−")}% a year`;

function percentText(value: string, what: string, pattern = PERCENT_TEXT): string {
  const v = value.trim().replace(/\s*%$/, "").replace("−", "-");
  if (!pattern.test(v) || Number(v) <= -100) throw new ChangeError(`Enter ${what} as a percentage such as 3 or 2.5.`);
  return v;
}

function percentChange(value: number, what: string, allowStop = true): number {
  if (!Number.isFinite(value) || Number(value.toFixed(2)) !== value || value < -100 || value > MAX_CHANGE_PERCENT || (!allowStop && value === -100)) {
    throw new ChangeError(`Enter ${what} as a percentage ${allowStop ? "from −100 (stops)" : "above −100"} to ${MAX_CHANGE_PERCENT}.`);
  }
  return value;
}

function date(value: LocalDate | null, what: string): LocalDate {
  if (value === null || !isLocalDate(value)) throw new ChangeError(`Enter ${what}.`);
  return value;
}

function minor(value: number, what: string, allowZero = false): number {
  if (!Number.isSafeInteger(value) || value < (allowZero ? 0 : 1)) throw new ChangeError(`Enter ${what} as a positive amount.`);
  return value;
}

function months(value: number): number {
  if (!Number.isInteger(value) || Math.abs(value) > MAX_SHIFT_MONTHS) throw new ChangeError(`Move dates by a whole number of months, up to ${MAX_SHIFT_MONTHS}.`);
  return value;
}

function range(from: LocalDate, until: LocalDate | null): void {
  date(from, "the start date");
  if (until !== null && date(until, "the end date") < from) throw new ChangeError("The end date can't be before the start.");
}

/** The change with its text tidied, or a ChangeError in plain words. */
export function checkChange(doc: WorkspaceDocument, change: ScenarioChange): ScenarioChange {
  switch (change.kind) {
    case "inflation": {
      const rate = percentText(change.rate, "the inflation rate");
      const periods = change.periods.map((p) => ({ from: date(p.from, "the date each later rate starts"), rate: percentText(p.rate, "each later rate") })).sort((a, b) => (a.from < b.from ? -1 : 1));
      if (periods.length > MAX_INFLATION_PERIODS) throw new ChangeError(`Up to ${MAX_INFLATION_PERIODS} later rates.`);
      if (new Set(periods.map((p) => p.from)).size !== periods.length) throw new ChangeError("Two later rates start on the same date.");
      return { ...change, rate, periods };
    }
    case "fx":
      if (!isCurrencyCode(change.currency)) throw new ChangeError("Choose the currency.");
      if (change.currency === doc.household.reportingCurrency) throw new ChangeError(`Choose the other currency: everything is already shown in ${change.currency}.`);
      return { ...change, percent: percentChange(change.percent, "how far the rate moves", false) };
    case "income":
    case "everyday":
      range(change.from, change.until);
      percentChange(change.percent, "the change");
      if (change.percent === 0) throw new ChangeError("Enter a change other than 0%.");
      return change;
    case "item": {
      const name = change.name.normalize("NFC").replace(/\s+/g, " ").trim();
      if (name === "") throw new ChangeError("Enter what it is.");
      if ([...name].length > 80) throw new ChangeError("Keep the name to 80 characters.");
      if (LONG_NUMBER.test(name)) throw new ChangeError("Don't put account or phone numbers in the name.");
      if (!isCurrencyCode(change.currency)) throw new ChangeError("Choose the currency.");
      minor(change.amount, "the amount");
      const end = change.frequency === "once" ? null : change.end;
      range(change.start, end);
      return { ...change, name, end };
    }
    case "planned":
      if (!change.itemId) throw new ChangeError("Choose the planned item.");
      if (change.amount !== null) minor(change.amount, "the new amount");
      months(change.shiftMonths);
      if (!change.skip && change.amount === null && change.shiftMonths === 0) throw new ChangeError("Leave it out, or change its amount or date.");
      return change;
    case "goal": {
      if (!change.goalId) throw new ChangeError("Choose the goal.");
      percentChange(change.costPercent, "the change in cost", false);
      months(change.shiftMonths);
      if (change.monthlySaving !== null) minor(change.monthlySaving, "the monthly saving", true);
      const assumedReturn = change.assumedReturn === null ? null : percentText(change.assumedReturn, "the assumed return", RETURN_TEXT);
      const inflationRate = change.inflationRate === null ? null : percentText(change.inflationRate, "the goal's own inflation rate");
      if (change.costPercent === 0 && change.shiftMonths === 0 && change.monthlySaving === null && assumedReturn === null && inflationRate === null) throw new ChangeError("Change at least one thing about the goal.");
      return { ...change, assumedReturn, inflationRate };
    }
    case "allocation":
      if (!change.earmarkId || !change.goalId) throw new ChangeError("Choose the money set aside and the goal.");
      minor(change.amount, "the amount", true);
      return change;
    case "release":
      if (!change.earmarkId) throw new ChangeError("Choose the money set aside.");
      minor(change.amount, "the amount to free up");
      return change;
    case "overpay": {
      if (!change.debtId) throw new ChangeError("Choose the mortgage or loan.");
      minor(change.monthly, "the extra each month", true);
      minor(change.lump, "the lump sum", true);
      if (change.monthly === 0 && change.lump === 0) throw new ChangeError("Enter an extra amount each month, a lump sum, or both.");
      date(change.from, "the date the extra payments start");
      return { ...change, lumpDate: change.lump === 0 ? null : date(change.lumpDate, "the date of the lump sum") };
    }
    case "refinance":
      if (!change.debtId) throw new ChangeError("Choose the mortgage or loan.");
      date(change.from, "the date the new deal starts");
      minor(change.fee, "the fee", true);
      if (change.termMonths !== null && (!Number.isInteger(change.termMonths) || change.termMonths < 1 || change.termMonths > 600)) throw new ChangeError("Enter the new term in years, up to 50, or leave it blank to keep the end date.");
      return { ...change, rate: percentText(change.rate, "the new rate") };
    case "loan-rate":
      if (!change.debtId) throw new ChangeError("Choose the mortgage or loan.");
      date(change.from, "the date the rate changes");
      return { ...change, rate: percentText(change.rate, "the new rate") };
    case "invest":
      minor(change.monthly, "the amount each month", true);
      minor(change.lump, "the lump sum", true);
      if (change.monthly === 0 && change.lump === 0) throw new ChangeError("Enter an amount each month, a lump sum, or both.");
      date(change.from, "the date you start investing");
      return { ...change, annualReturn: percentText(change.annualReturn, "the assumed return", RETURN_TEXT) };
    case "sacrifice":
      if (!change.jobId) throw new ChangeError("Choose the job. Add it in Pay & retirement first.");
      minor(change.monthly, "the pay given up each month", true);
      minor(change.bonus, "the bonus given up", true);
      if (change.monthly === 0 && change.bonus === 0) throw new ChangeError("Enter an amount of pay each month, part of a bonus, or both.");
      range(change.from, change.until);
      return change;
    case "pay":
      if (!change.jobId) throw new ChangeError("Choose the job. Add it in Pay & retirement first.");
      date(change.from, "the date the salary changes");
      minor(change.annualSalary, "the new salary before tax", true);
      return change;
    case "retire": {
      if (!change.personId) throw new ChangeError("Choose the person. Set up your plan in Pay & retirement first.");
      return { kind: "retire", ...checkStages(doc, { personId: change.personId, workEnds: change.workEnds, reducedFrom: change.reducedFrom, reducedPercent: change.reducedPercent }) };
    }
    case "later-life": {
      if (change.livingCosts !== null) minor(change.livingCosts, "the living costs");
      const investmentReturn = change.investmentReturn === null ? null : percentText(change.investmentReturn, "the return on investments", RETURN_TEXT);
      const pensionReturn = change.pensionReturn === null ? null : percentText(change.pensionReturn, "the return on pensions", RETURN_TEXT);
      if (change.untilAge !== null && (!Number.isInteger(change.untilAge) || change.untilAge < MIN_UNTIL_AGE || change.untilAge > MAX_UNTIL_AGE)) throw new ChangeError(`Follow the plan to an age from ${MIN_UNTIL_AGE} to ${MAX_UNTIL_AGE}.`);
      if (change.livingCosts === null && investmentReturn === null && pensionReturn === null && change.untilAge === null) throw new ChangeError("Change at least one thing.");
      return { ...change, investmentReturn, pensionReturn };
    }
  }
}

const FREQUENCY_WORDS = { once: "once", monthly: "every month", quarterly: "every 3 months", yearly: "every year" } as const;

/** A change in plain words, with the names the records have now. */
export function describeChange(doc: WorkspaceDocument, change: ScenarioChange): string {
  const fmt = (n: number, c: CurrencyCode) => formatMoney(money(n, c));
  const home = doc.household.reportingCurrency;
  const shift = (n: number) => `${Math.abs(n)} month${Math.abs(n) === 1 ? "" : "s"} ${n > 0 ? "later" : "earlier"}`;
  const goal = (id: string) => doc.goals.find((g) => g.id === id);
  const debt = (id: string) => doc.liabilities.find((l) => l.id === id);
  const earmark = (id: string) => doc.earmarks.find((e) => e.id === id);
  switch (change.kind) {
    case "inflation":
      return `Household inflation ${change.rate}% a year${change.periods.map((p) => `, then ${p.rate}% from ${formatUkDate(p.from)}`).join("")}`;
    case "fx":
      return `1 ${change.currency} ${change.percent === 0 ? "is worth the same" : `is worth ${Math.abs(change.percent)}% ${change.percent > 0 ? "more" : "less"}`} in ${home}`;
    case "income": {
      const name = change.seriesId === null ? "All regular income" : `"${doc.recurring.find((r) => r.id === change.seriesId)?.name ?? "a removed regular income"}"`;
      return `${name} ${change.percent === -100 ? "stops" : signed(change.percent)} ${between(change.from, change.until)}`;
    }
    case "everyday":
      return `Everyday spending ${change.percent === -100 ? "stops" : signed(change.percent)} ${between(change.from, change.until)}`;
    case "item":
      return `New ${change.direction === "in" ? "income" : "cost"}: ${change.name}, ${fmt(change.amount, change.currency)} ${FREQUENCY_WORDS[change.frequency]} ${change.frequency === "once" ? `on ${formatUkDate(change.start)}` : between(change.start, change.end)}${change.inflated ? ", growing with inflation" : ""}`;
    case "planned": {
      const p = doc.plannedItems.find((x) => x.id === change.itemId);
      const name = `"${p?.name ?? "a removed planned item"}"`;
      if (change.skip) return `${name} left out`;
      return `${name}: ${[change.amount === null ? null : fmt(change.amount, p?.currency ?? home), change.shiftMonths === 0 ? null : shift(change.shiftMonths)].filter(Boolean).join(", ")}`;
    }
    case "goal": {
      const g = goal(change.goalId);
      const parts = [
        change.costPercent === 0 ? null : `costs ${signed(change.costPercent)}`,
        change.shiftMonths === 0 ? null : `payments ${shift(change.shiftMonths)}`,
        change.monthlySaving === null ? null : change.monthlySaving === 0 ? "no monthly saving" : `saving ${fmt(change.monthlySaving, g?.currency ?? home)} a month`,
        change.assumedReturn === null ? null : `assumed return ${returnLabel(change.assumedReturn)}`,
        change.inflationRate === null ? null : `its own inflation ${change.inflationRate}% a year`,
      ].filter(Boolean);
      return `Goal "${g?.name ?? "a removed goal"}": ${parts.join(", ")}`;
    }
    case "allocation": {
      const e = earmark(change.earmarkId);
      return `"${e?.purpose ?? "removed money set aside"}": ${fmt(change.amount, e?.currency ?? home)} for goal "${goal(change.goalId)?.name ?? "a removed goal"}"`;
    }
    case "release": {
      const e = earmark(change.earmarkId);
      return `Free up ${fmt(change.amount, e?.currency ?? home)} of "${e?.purpose ?? "removed money set aside"}"`;
    }
    case "overpay": {
      const l = debt(change.debtId);
      const c = l?.currency ?? home;
      return `"${l?.nickname ?? "a removed loan"}": pay ${[change.monthly > 0 ? `${fmt(change.monthly, c)} more a month from ${formatUkDate(change.from)}` : null, change.lump > 0 ? `a lump sum of ${fmt(change.lump, c)} on ${formatUkDate(change.lumpDate as LocalDate)}` : null].filter(Boolean).join(" and ")}`;
    }
    case "refinance": {
      const l = debt(change.debtId);
      const term = change.termMonths === null ? "keeping its end date" : `over ${change.termMonths % 12 === 0 ? `${change.termMonths / 12} year${change.termMonths === 12 ? "" : "s"}` : `${change.termMonths} months`}`;
      return `"${l?.nickname ?? "a removed loan"}": new deal at ${change.rate}% from ${formatUkDate(change.from)}, ${term}${change.fee > 0 ? `, ${fmt(change.fee, l?.currency ?? home)} fee ${change.feeAdded ? "added to the loan" : "paid up front"}` : ""}`;
    }
    case "loan-rate":
      return `"${debt(change.debtId)?.nickname ?? "a removed loan"}": rate ${change.rate}% from ${formatUkDate(change.from)}`;
    case "invest":
      return `Invest ${[change.monthly > 0 ? `${fmt(change.monthly, home)} a month` : null, change.lump > 0 ? `a lump sum of ${fmt(change.lump, home)}` : null].filter(Boolean).join(" and ")} from ${formatUkDate(change.from)}, assuming ${returnLabel(change.annualReturn)}`;
    case "sacrifice": {
      const j = doc.jobs.find((x) => x.id === change.jobId);
      const what = [change.monthly > 0 ? `${fmt(change.monthly, "GBP")} a month` : null, change.bonus > 0 ? `${fmt(change.bonus, "GBP")} of each bonus` : null].filter(Boolean).join(" and ");
      return `"${j?.name ?? "a removed job"}": ${what} of pay before tax goes into ${change.method === "sacrifice" ? "the workplace pension by salary sacrifice" : "another pension, paid from take-home pay"}, ${between(change.from, change.until)}`;
    }
    case "pay":
      return `"${doc.jobs.find((x) => x.id === change.jobId)?.name ?? "a removed job"}": salary ${fmt(change.annualSalary, "GBP")} a year before tax, from ${formatUkDate(change.from)}`;
    case "retire": {
      const who = doc.persons.find((x) => x.id === change.personId)?.nickname ?? "Someone who was removed";
      return `${who} stops work on ${formatUkDate(change.workEnds)}${change.reducedFrom ? `, after working part-time at ${change.reducedPercent}% of full pay from ${formatUkDate(change.reducedFrom)}` : ""}`;
    }
    case "later-life": {
      const currency = doc.retirement?.livingCurrency ?? home;
      const parts = [
        change.livingCosts === null ? null : `living costs ${fmt(change.livingCosts, currency)} a year in today's money`,
        change.investmentReturn === null ? null : `investments return ${returnLabel(change.investmentReturn)}`,
        change.pensionReturn === null ? null : `pensions return ${returnLabel(change.pensionReturn)}`,
        change.untilAge === null ? null : `followed to age ${change.untilAge}`,
      ].filter(Boolean);
      return `Retirement: ${parts.join(", ")}`;
    }
  }
}
