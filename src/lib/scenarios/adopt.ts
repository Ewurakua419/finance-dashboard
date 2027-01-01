/**
 * Adopt a scenario (PRD §12 "promoted only by explicit review, preserving
 * prior baseline"). The review lists every change with what it would do to
 * the plan, or why it can't. Adopting keeps a dated copy of the plan, then
 * updates goals, planned items, money set aside and assumptions in one
 * undoable step. Statements, balances, regular payments and loan terms are
 * never changed: a loan change becomes a planned payment, or is left for the
 * owner to record when the lender confirms it.
 */
import { addDays, addMonths, formatUkDate, type LocalDate } from "../dates";
import { effectiveValuations, schedule } from "../holdings";
import { newId, type Id } from "../ids";
import { ChangeError } from "../ledger/errors";
import { formatMoney, money } from "../money";
import { addPlannedItem, datesFrom, removePlannedItem, setAllocation, setPlanningSettings, updateGoal, updateMilestone, updatePlannedItem, type PlannedItemInput } from "../planning";
import { saveRetirementPlan } from "../retirement";
import { appendAudit } from "../workspace/document";
import { MAX_PLAN_SNAPSHOTS, type PlanFrequency, type PlanSnapshot, type ScenarioChange, type WorkspaceDocument } from "../workspace/schema";
import type { SeriesView } from "../cashflow";
import { changedGoal, changedPlanned, nextPlannedDate, releaseEarmark } from "./apply";
import { describeChange } from "./changes";
import { currentVersion } from "./records";

export interface AdoptionRow {
  readonly index: number;
  /** The change in plain words. */
  readonly change: string;
  readonly applies: boolean;
  /** What happens to the plan, or why nothing does. */
  readonly detail: string;
}

export interface AdoptionReview {
  readonly rows: readonly AdoptionRow[];
  /** The plan after the changes that apply. */
  readonly doc: WorkspaceDocument;
}

const PLAN_STEP: Partial<Record<string, PlanFrequency>> = { monthly: "monthly", quarterly: "quarterly", yearly: "yearly" };
const short = (name: string) => [...name].slice(0, 80).join("").trim();
const plannedInput = (over: Partial<PlannedItemInput> & Pick<PlannedItemInput, "name" | "direction" | "amount" | "currency" | "frequency" | "start" | "priceDate">): PlannedItemInput => ({
  end: null,
  priceBasis: "quoted",
  inflation: { mode: "none", rate: null },
  flexibility: "flexible",
  personId: null,
  replacesSeriesId: null,
  note: "",
  ...over,
});

const ratePath = (rate: string | null, periods: readonly { readonly from: LocalDate; readonly rate: string }[]) =>
  `${rate === null ? "not set" : `${rate}%`}${periods.map((p) => `, then ${p.rate}% from ${formatUkDate(p.from)}`).join("")}`;

/** One change made to the plan, with what it did; a ChangeError says why it can't be. */
function adoptChange(doc: WorkspaceDocument, change: ScenarioChange, series: readonly SeriesView[], today: LocalDate, now: Date): { doc: WorkspaceDocument; detail: string } {
  const tomorrow = addDays(today, 1);
  const soonest = (d: LocalDate) => (d > today ? d : tomorrow);
  const fmt = (n: number, c: string) => formatMoney(money(n, c as never));
  switch (change.kind) {
    case "inflation":
      return {
        doc: setPlanningSettings(doc, { ...doc.planning, inflationRate: change.rate, inflationPeriods: change.periods, inflationBaseDate: today }, now),
        detail: `Household inflation is ${ratePath(doc.planning.inflationRate, doc.planning.inflationPeriods)} now. It becomes ${ratePath(change.rate, change.periods)}.`,
      };
    case "fx":
      throw new ChangeError("Exchange rates are recorded as they are, not as they might be. Add a new rate in Reconciliation → Exchange rates when it really changes.");
    case "everyday":
      throw new ChangeError("Everyday spending comes from your statements, so the plan follows it as it changes. To plan a specific change, add a planned cost.");
    case "loan-rate":
      throw new ChangeError("Your loan's recorded terms aren't changed. Add the new rate in Assets & debts when it's confirmed, or as an assumed rate.");
    case "refinance":
      throw new ChangeError("Your loan's recorded terms aren't changed. Update them in Assets & debts once the new deal is agreed.");
    case "income": {
      if (change.seriesId === null) throw new ChangeError("This changes all your income at once, as a test. To plan it, add a planned income for each payment that will change.");
      if (change.until !== null) throw new ChangeError("This is a temporary change. Only a lasting change to one income can go into the plan.");
      const s = series.find((x) => x.seriesId === change.seriesId && x.status === "confirmed");
      if (!s || !s.latest || !s.frequency) throw new ChangeError("That regular income is no longer confirmed.");
      if (doc.plannedItems.some((p) => p.replacesSeriesId === change.seriesId)) throw new ChangeError(`Your plan already replaces "${s.name}". Change that planned item instead.`);
      const frequency = PLAN_STEP[s.frequency];
      if (!frequency) throw new ChangeError(`"${s.name}" isn't paid monthly, quarterly or yearly, which planned items need. Add it yourself as a monthly amount.`);
      const from = soonest(change.from);
      const start = datesFrom(s.latest.date, s.frequency, addDays(from, -1), addMonths(from, 13))[0] ?? from;
      const amount = Math.round((s.typical * (100 + change.percent)) / 100);
      const input = plannedInput({ name: short(amount === 0 ? `${s.name} ends` : `${s.name} (new amount)`), direction: "in", amount, currency: s.currency, frequency: amount === 0 ? "once" : frequency, start, priceDate: today, replacesSeriesId: change.seriesId });
      return { doc: addPlannedItem(doc, input, now).doc, detail: amount === 0 ? `A planned item ends "${s.name}" from ${formatUkDate(start)}.` : `A planned income of ${fmt(amount, s.currency)} replaces "${s.name}" (${fmt(s.typical, s.currency)}) from ${formatUkDate(start)}.` };
    }
    case "item": {
      const start = nextPlannedDate(change, today);
      if (start === null) throw new ChangeError("All its dates have passed.");
      const input = plannedInput({ name: change.name, direction: change.direction, amount: change.amount, currency: change.currency, frequency: change.frequency, start, end: change.end, priceDate: today, ...(change.inflated ? { priceBasis: "today", inflation: { mode: "household", rate: null } } : {}) });
      return { doc: addPlannedItem(doc, input, now).doc, detail: `A planned ${change.direction === "in" ? "income" : "cost"} is added from ${formatUkDate(start)}.` };
    }
    case "planned": {
      const item = doc.plannedItems.find((p) => p.id === change.itemId);
      if (!item) throw new ChangeError("That planned item has been removed.");
      const { past, future } = changedPlanned(item, change, today);
      if (!past) return future ? { doc: updatePlannedItem(doc, item.id, future, now), detail: `"${item.name}" becomes ${fmt(future.amount, item.currency)} from ${formatUkDate(future.start)} (was ${fmt(item.amount, item.currency)} from ${formatUkDate(item.start)}).` } : { doc: removePlannedItem(doc, item.id, now), detail: `"${item.name}" is removed from the plan.` };
      let next = updatePlannedItem(doc, item.id, past, now);
      if (!future) return { doc: next, detail: `"${item.name}" ends today.` };
      const start = nextPlannedDate(future, today) ?? future.start;
      next = addPlannedItem(next, { ...future, start }, now).doc;
      return { doc: next, detail: `"${item.name}" ends today as it is, and carries on at ${fmt(future.amount, item.currency)} from ${formatUkDate(start)}.` };
    }
    case "goal": {
      const before = doc.goals.find((g) => g.id === change.goalId);
      const { goal, milestones } = changedGoal(doc, change, today);
      let next = updateGoal(doc, goal.id, goal, now);
      for (const m of milestones) next = updateMilestone(next, m.id, m, now);
      const parts = [
        change.costPercent !== 0 || change.shiftMonths !== 0 || change.inflationRate !== null ? (milestones.length > 0 ? `${milestones.length} milestone${milestones.length === 1 ? "" : "s"} changed` : "its target changed") : null,
        before?.monthlySaving !== goal.monthlySaving ? `monthly saving ${goal.monthlySaving === null ? "stops" : `is ${fmt(goal.monthlySaving, goal.currency)}`}` : null,
        before?.assumedReturn !== goal.assumedReturn ? `assumed return is ${goal.assumedReturn}%` : null,
      ].filter(Boolean);
      return { doc: next, detail: `"${goal.name}": ${parts.join(", ") || "already as in the scenario"}.` };
    }
    case "allocation":
      return { doc: setAllocation(doc, change.earmarkId, change.goalId, change.amount, now), detail: change.amount === 0 ? "The goal no longer uses this money. It stays set aside." : "The goal uses this much of the money set aside." };
    case "release": {
      const next = releaseEarmark(doc, change, today);
      const cut = doc.allocations.reduce((n, a) => n + a.amount, 0) - next.allocations.reduce((n, a) => n + a.amount, 0);
      const e = doc.earmarks.find((x) => x.id === change.earmarkId);
      return { doc: appendAudit(next, "earmark.saved", "Money set aside released.", now), detail: `The money counts as available from today. It doesn't move between accounts.${cut > 0 && e ? ` Goals lose ${fmt(cut, e.currency)} of it.` : ""}` };
    }
    case "overpay": {
      const debt = doc.liabilities.find((l) => l.id === change.debtId);
      if (!debt || debt.status !== "active") throw new ChangeError("That mortgage or loan is closed or has been removed.");
      let next = doc;
      if (change.monthly > 0) {
        const from = soonest(change.from);
        const s = schedule(debt, effectiveValuations(doc, debt.id), { today, until: addMonths(today, 600), extraMonthly: { from, amount: change.monthly }, lumpSums: change.lump > 0 ? [{ date: soonest(change.lumpDate ?? tomorrow), amount: change.lump }] : [] });
        const end = s.payoffDate !== null && s.payoffDate >= from ? s.payoffDate : null;
        next = addPlannedItem(next, plannedInput({ name: short(`Extra payment: ${debt.nickname}`), direction: "out", amount: change.monthly, currency: debt.currency, frequency: "monthly", start: from, end, priceDate: today }), now).doc;
      }
      if (change.lump > 0) next = addPlannedItem(next, plannedInput({ name: short(`Lump sum: ${debt.nickname}`), direction: "out", amount: change.lump, currency: debt.currency, frequency: "once", start: soonest(change.lumpDate ?? tomorrow), priceDate: today }), now).doc;
      return { doc: next, detail: "Planned costs are added for the extra payments. Record each one on the loan when you make it, so its balance and payoff date follow." };
    }
    case "invest": {
      const currency = doc.household.reportingCurrency;
      const start = soonest(change.from);
      let next = doc;
      if (change.monthly > 0) next = addPlannedItem(next, plannedInput({ name: "Investing", direction: "out", amount: change.monthly, currency, frequency: "monthly", start, priceDate: today }), now).doc;
      if (change.lump > 0) next = addPlannedItem(next, plannedInput({ name: "Lump sum to invest", direction: "out", amount: change.lump, currency, frequency: "once", start, priceDate: today }), now).doc;
      return { doc: next, detail: "Planned costs are added for the money to invest. The assumed growth isn't part of the plan." };
    }
    case "sacrifice":
      throw new ChangeError(change.method === "sacrifice" ? "Your recorded pay isn't changed. Agree it with your employer, then update your contributions in Pay & retirement → Pay and tax." : "Your recorded pay isn't changed. Set it up with the pension provider, then add the payments as a planned cost.");
    case "pay":
      throw new ChangeError("Your recorded salary isn't changed. Update it in Pay & retirement → Pay and tax when it's confirmed.");
    case "retire": {
      const plan = doc.retirement;
      const before = plan?.people.find((p) => p.personId === change.personId);
      if (!plan || !before) throw new ChangeError("That person isn't in your retirement plan.");
      const people = plan.people.map((p) => (p.personId === change.personId ? { personId: p.personId, workEnds: change.workEnds, reducedFrom: change.reducedFrom, reducedPercent: change.reducedPercent } : p));
      return { doc: saveRetirementPlan(doc, { ...plan, people }, now), detail: `Your retirement plan changes: work ends on ${formatUkDate(change.workEnds)} (was ${formatUkDate(before.workEnds)}).` };
    }
    case "later-life": {
      const plan = doc.retirement;
      if (!plan) throw new ChangeError("There's no retirement plan to change.");
      const costs = change.livingCosts === null ? {} : { livingBasis: "entered" as const, essentialCosts: change.livingCosts, flexibleCosts: 0 };
      return { doc: saveRetirementPlan(doc, { ...plan, ...costs, investmentReturn: change.investmentReturn ?? plan.investmentReturn, pensionReturn: change.pensionReturn ?? plan.pensionReturn, untilAge: change.untilAge ?? plan.untilAge }, now), detail: "Your retirement plan changes to these figures." };
    }
  }
}

/** What adopting these changes would do today, one row for each. */
export function reviewAdoption(doc: WorkspaceDocument, changes: readonly ScenarioChange[], series: readonly SeriesView[], today: LocalDate, now: Date = new Date(), skip: ReadonlySet<number> = new Set()): AdoptionReview {
  let next = doc;
  const rows = changes.map((change, index): AdoptionRow => {
    const text = describeChange(doc, change);
    if (skip.has(index)) return { index, change: text, applies: false, detail: "Left out by you." };
    try {
      const r = adoptChange(next, change, series, today, now);
      next = r.doc;
      return { index, change: text, applies: true, detail: r.detail };
    } catch (e) {
      if (!(e instanceof ChangeError)) throw e;
      return { index, change: text, applies: false, detail: e.message };
    }
  });
  return { rows, doc: next };
}

/** Keep a copy of the plan, then make the changes that apply. One undoable step. */
export function adoptScenario(doc: WorkspaceDocument, id: Id<"scenario">, series: readonly SeriesView[], today: LocalDate, now: Date = new Date(), skip: ReadonlySet<number> = new Set()): { doc: WorkspaceDocument; review: AdoptionReview; snapshot: PlanSnapshot } {
  const scenario = doc.scenarios.find((s) => s.id === id);
  if (!scenario) throw new ChangeError("That scenario has been removed.");
  if (doc.planSnapshots.length >= MAX_PLAN_SNAPSHOTS) throw new ChangeError(`${MAX_PLAN_SNAPSHOTS} earlier plans are kept. Remove one you no longer need in Decisions first.`);
  const review = reviewAdoption(doc, currentVersion(scenario).changes, series, today, now, skip);
  const applied = review.rows.filter((r) => r.applies).length;
  if (applied === 0) throw new ChangeError("None of these changes can go into your plan.");
  const at = now.toISOString();
  const snapshot: PlanSnapshot = {
    id: newId("planSnapshot"),
    takenAt: at,
    reason: `Before adopting "${scenario.name}"`,
    planning: doc.planning,
    goals: doc.goals,
    milestones: doc.milestones,
    allocations: doc.allocations,
    plannedItems: doc.plannedItems,
    earmarks: doc.earmarks,
    retirement: doc.retirement,
  };
  const next: WorkspaceDocument = {
    ...review.doc,
    planSnapshots: [...doc.planSnapshots, snapshot],
    scenarios: doc.scenarios.map((s) => (s.id === id ? { ...s, adoptedAt: at, updatedAt: at } : s)),
  };
  return { doc: appendAudit(next, "scenario.adopted", `A scenario adopted: ${applied} of ${review.rows.length} change${review.rows.length === 1 ? "" : "s"} went into the plan. The earlier plan was kept.`, now), review, snapshot };
}
