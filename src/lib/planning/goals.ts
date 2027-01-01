/**
 * Goal funding (PRD §11.6): each goal's future payments (from its milestones,
 * or its overall target), the money allocated to it from amounts set aside,
 * its planned monthly saving and assumed return, and what is still needed.
 *
 * The simulation runs month by month from today. At the start of each month
 * after the first, the goal's funds grow at the assumed monthly return;
 * payments due that month are taken from the funds (anything the funds
 * can't cover is "still needed", and the funds never go below zero); the
 * planned saving goes in at the end of the month, from the month after
 * today (or the chosen start) until the last payment (or to the end of the
 * month the owner chose).
 *
 * Shared pots are never double counted: only allocated amounts count
 * towards a goal, and an amount set aside can't be allocated beyond its
 * size. Only money still set aside (active) counts.
 */
import { addMonths, endOfMonth, monthKey, startOfMonth, type LocalDate } from "../dates";
import type { Id } from "../ids";
import type { CurrencyCode } from "../money";
import { convertAtRate, rateFor } from "../reconcile/match";
import type { Child, Goal, Milestone, MilestoneFrequency, PlanningSettings, Verification, WorkspaceDocument } from "../workspace/schema";
import { futureCost, inflationSource, inTodaysMoney } from "./inflation";
import { monthlyRate } from "./projection";

/** Payments from one repeating milestone are capped (100 years of monthly payments). */
export const MAX_PAYMENTS_PER_MILESTONE = 1200;

export const MILESTONE_STEP_MONTHS: Record<Exclude<MilestoneFrequency, "once">, number> = { monthly: 1, quarterly: 3, termly: 4, yearly: 12 };

/** Convert at the owner's rate nearest to `date`; null when there is no rate. */
export function convertOn(doc: Pick<WorkspaceDocument, "fxRates">, minor: number, from: CurrencyCode, to: CurrencyCode, date: LocalDate): number | null {
  if (from === to) return minor;
  const rate = rateFor(doc, from, to, date);
  if (!rate) return null;
  const magnitude = convertAtRate(Math.abs(minor), from, to, rate);
  return minor < 0 ? -magnitude : magnitude;
}

/** The dates a milestone falls due, each computed from the first so short months don't drift. */
export function milestoneDates(m: Pick<Milestone, "date" | "until" | "frequency">): LocalDate[] {
  if (m.frequency === "once" || m.until === null) return [m.date];
  const step = MILESTONE_STEP_MONTHS[m.frequency];
  const out: LocalDate[] = [];
  for (let k = 0; k < MAX_PAYMENTS_PER_MILESTONE; k += 1) {
    const d = addMonths(m.date, k * step);
    if (d > m.until) break;
    out.push(d);
  }
  return out;
}

export interface GoalPayment {
  readonly milestoneId: Id<"milestone"> | null;
  readonly name: string;
  readonly date: LocalDate;
  /** In the goal's currency (or the milestone's, when not linked), money of the payment date. */
  readonly amount: number;
  /** The same in today's money at the household rate (equals amount when the household rate isn't set). */
  readonly amountToday: number;
  readonly verification: Verification;
  /** Funds the goal is projected to hold just before this payment. */
  readonly fundsBefore: number;
  readonly covered: number;
  /** What the funds can't cover: still needed. */
  readonly uncovered: number;
}

export interface GoalFunding {
  readonly goal: Goal;
  readonly currency: CurrencyCode;
  readonly payments: readonly GoalPayment[];
  /** "milestones", "target" (no milestones), or "none" (nothing to pay for yet). */
  readonly costFrom: "milestones" | "target" | "none";
  readonly totalCost: number;
  readonly totalCostToday: number;
  /** Money set aside and allocated to this goal, today. */
  readonly saved: number;
  readonly planned: { readonly monthly: number; readonly from: LocalDate | null; readonly until: LocalDate | null; readonly total: number };
  /** Each planned saving payment into the goal (month ends), for the forward cash flow. */
  readonly contributions: readonly { readonly date: LocalDate; readonly amount: number }[];
  readonly growth: number;
  /** Payments the funds can't cover ("Education funds still needed" for an education goal). */
  readonly stillNeeded: number;
  readonly stillNeededToday: number;
  /** Cost in today's money less what's saved, ignoring future saving and growth. */
  readonly unfundedToday: number;
  readonly firstUncovered: LocalDate | null;
  readonly fullyFunded: boolean;
  /** Something was left out because there is no exchange rate to the goal's currency. */
  readonly missingFx: boolean;
  readonly notes: readonly string[];
}

type Settings = Pick<PlanningSettings, "inflationRate" | "inflationPeriods">;

interface RawPayment {
  readonly milestoneId: Id<"milestone"> | null;
  readonly name: string;
  readonly date: LocalDate;
  readonly amount: number;
  readonly verification: Verification;
}

/** A milestone's payments from today on, inflated, in `currency` (null amount when no FX rate). */
function milestonePayments(doc: WorkspaceDocument, m: Milestone, currency: CurrencyCode, today: LocalDate, settings: Settings): { payments: RawPayment[]; missingFx: boolean } {
  const payments: RawPayment[] = [];
  let missingFx = false;
  for (const date of milestoneDates(m)) {
    if (date < today) continue;
    const grown = futureCost(m.amount, m.priceDate, date, m.inflation, settings, m.priceBasis);
    const converted = convertOn(doc, grown, m.currency, currency, today);
    if (converted === null) {
      missingFx = true;
      continue;
    }
    payments.push({ milestoneId: m.id, name: m.name, date, amount: converted, verification: m.verification });
  }
  return { payments, missingFx };
}

/** Money allocated to a goal from amounts still set aside, in the goal's currency. */
export function goalSaved(doc: WorkspaceDocument, goal: Goal, today: LocalDate): { saved: number; missingFx: boolean } {
  let saved = 0;
  let missingFx = false;
  for (const a of doc.allocations) {
    if (a.goalId !== goal.id) continue;
    const e = doc.earmarks.find((x) => x.id === a.earmarkId);
    if (!e || e.status !== "active" || e.from > today) continue;
    const converted = convertOn(doc, a.amount, e.currency, goal.currency, today);
    if (converted === null) missingFx = true;
    else saved += converted;
  }
  return { saved, missingFx };
}

/** Simulate a goal's funds month by month and record which payments they cover. */
export function goalFunding(doc: WorkspaceDocument, goal: Goal, today: LocalDate, settings: Settings = doc.planning): GoalFunding {
  const notes: string[] = [];
  const milestones = doc.milestones.filter((m) => m.goalId === goal.id);
  let raw: RawPayment[] = [];
  let costFrom: GoalFunding["costFrom"] = "none";
  let missing = false;
  if (milestones.length > 0) {
    costFrom = "milestones";
    for (const m of milestones) {
      const r = milestonePayments(doc, m, goal.currency, today, settings);
      raw.push(...r.payments);
      missing ||= r.missingFx;
    }
    if (missing) notes.push(`Some milestones are in another currency with no exchange rate to ${goal.currency}; add a rate to include them.`);
    if (goal.target !== null) notes.push("This goal has milestones, so they're used and the overall target is ignored.");
  } else if (goal.target !== null && goal.targetDate !== null) {
    costFrom = "target";
    if (goal.targetDate >= today) raw = [{ milestoneId: null, name: goal.name, date: goal.targetDate, amount: futureCost(goal.target, goal.priceDate, goal.targetDate, goal.inflation, settings, goal.priceBasis), verification: "estimate" }];
  } else if (goal.target !== null) {
    notes.push("Add a target date so the target can be planned for.");
  } else {
    notes.push("Add milestones or a target to see what this goal needs.");
  }
  const priced = costFrom === "milestones" ? milestones : costFrom === "target" ? [goal] : [];
  if (priced.some((x) => inflationSource(x.inflation, settings, x.priceBasis) === "missing")) {
    notes.push("Household inflation isn't set, so amounts at today's prices aren't grown. Set it in Assumptions.");
  }
  raw.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.name.localeCompare(b.name)));

  const { saved, missingFx } = goalSaved(doc, goal, today);
  if (missingFx) notes.push(`Some money allocated to this goal is in another currency with no exchange rate to ${goal.currency}.`);

  const last = raw.at(-1)?.date ?? goal.targetDate ?? null;
  const monthly = goal.monthlySaving ?? 0;
  const saveFrom = goal.savingFrom ?? startOfMonth(addMonths(today, 1));
  const saveUntil = goal.savingUntil ?? last;
  // The owner's end date keeps its whole month; by default saving stops before the last payment.
  const lastSaving = goal.savingUntil ? endOfMonth(goal.savingUntil) : last;
  const growthRate = monthlyRate(goal.assumedReturn);

  const payments: GoalPayment[] = [];
  let balance = saved;
  let contributed = 0;
  const contributions: { date: LocalDate; amount: number }[] = [];
  let growth = 0;
  let index = 0;
  const horizon = last ?? today;
  for (let month = startOfMonth(today), i = 0; month <= horizon; month = addMonths(month, 1), i += 1) {
    if (i > 0 && growthRate !== 0) {
      const g = balance * growthRate;
      balance += g;
      growth += g;
    }
    const key = monthKey(month);
    for (let p = raw[index]; p !== undefined && monthKey(p.date) === key; p = raw[index]) {
      const fundsBefore = Math.round(balance);
      const covered = Math.min(fundsBefore, p.amount);
      balance = Math.max(0, balance - covered);
      const amountToday = inTodaysMoney(p.amount, today, p.date, settings) ?? p.amount;
      payments.push({ ...p, amountToday, fundsBefore, covered, uncovered: p.amount - covered });
      index += 1;
    }
    const contributionDate = endOfMonth(month);
    if (monthly > 0 && contributionDate >= saveFrom && lastSaving !== null && contributionDate <= lastSaving && contributionDate >= today) {
      balance += monthly;
      contributed += monthly;
      contributions.push({ date: contributionDate, amount: monthly });
    }
  }

  const totalCost = payments.reduce((n, p) => n + p.amount, 0);
  const totalCostToday = payments.reduce((n, p) => n + p.amountToday, 0);
  const stillNeeded = payments.reduce((n, p) => n + p.uncovered, 0);
  const stillNeededToday = payments.reduce((n, p) => n + (p.amount === 0 ? 0 : Math.round((p.uncovered * p.amountToday) / p.amount)), 0);
  const firstUncovered = payments.find((p) => p.uncovered > 0)?.date ?? null;
  return {
    goal,
    currency: goal.currency,
    payments,
    costFrom,
    totalCost,
    totalCostToday,
    saved,
    planned: { monthly, from: monthly > 0 ? saveFrom : null, until: monthly > 0 ? saveUntil : null, total: contributed },
    contributions,
    growth: Math.round(growth),
    stillNeeded,
    stillNeededToday,
    unfundedToday: Math.max(0, totalCostToday - saved),
    firstUncovered,
    fullyFunded: costFrom !== "none" && stillNeeded === 0 && !missing,
    missingFx: missing || missingFx,
    notes,
  };
}

/** Milestones not linked to a goal: nothing is set aside for them, so every payment is still needed. */
export function unlinkedPayments(doc: WorkspaceDocument, today: LocalDate, settings: Settings = doc.planning): { milestone: Milestone; payments: GoalPayment[] }[] {
  return doc.milestones
    .filter((m) => m.goalId === null)
    .map((m) => {
      const { payments } = milestonePayments(doc, m, m.currency, today, settings);
      return {
        milestone: m,
        payments: payments.map((p) => ({ ...p, amountToday: inTodaysMoney(p.amount, today, p.date, settings) ?? p.amount, fundsBefore: 0, covered: 0, uncovered: p.amount })),
      };
    });
}

// ── Consolidation by child and household (reporting currency) ─────────────

export interface FundingTotals {
  readonly totalCost: number;
  readonly totalCostToday: number;
  readonly saved: number;
  readonly plannedSaving: number;
  readonly stillNeeded: number;
  readonly stillNeededToday: number;
  readonly unfundedToday: number;
  readonly goals: number;
  /** Goals left out because there is no exchange rate to the reporting currency. */
  readonly missingFx: number;
}

const ZERO: FundingTotals = { totalCost: 0, totalCostToday: 0, saved: 0, plannedSaving: 0, stillNeeded: 0, stillNeededToday: 0, unfundedToday: 0, goals: 0, missingFx: 0 };

function addTotals(doc: WorkspaceDocument, t: FundingTotals, f: GoalFunding, to: CurrencyCode, today: LocalDate): FundingTotals {
  const c = (n: number) => convertOn(doc, n, f.currency, to, today);
  const a = c(f.totalCost);
  const b = c(f.totalCostToday);
  const s = c(f.saved);
  const p = c(f.planned.total);
  const n = c(f.stillNeeded);
  const nt = c(f.stillNeededToday);
  const u = c(f.unfundedToday);
  if (a === null || b === null || s === null || p === null || n === null || nt === null || u === null) return { ...t, missingFx: t.missingFx + 1 };
  return {
    totalCost: t.totalCost + a,
    totalCostToday: t.totalCostToday + b,
    saved: t.saved + s,
    plannedSaving: t.plannedSaving + p,
    stillNeeded: t.stillNeeded + n,
    stillNeededToday: t.stillNeededToday + nt,
    unfundedToday: t.unfundedToday + u,
    goals: t.goals + 1,
    missingFx: t.missingFx,
  };
}

export interface PlanOverview {
  readonly currency: CurrencyCode;
  readonly funding: ReadonlyMap<Id<"goal">, GoalFunding>;
  readonly byChild: readonly { readonly child: Child; readonly totals: FundingTotals; readonly goals: readonly GoalFunding[] }[];
  readonly household: { readonly totals: FundingTotals; readonly goals: readonly GoalFunding[] };
  readonly unlinked: ReturnType<typeof unlinkedPayments>;
  /** Everything (active goals only), counted once. */
  readonly total: FundingTotals;
  /** Education goals only: "Education funds still needed". */
  readonly education: FundingTotals;
}

/** Every goal's funding, grouped by child and household. Achieved and archived goals are shown but not totalled. */
export function planOverview(doc: WorkspaceDocument, today: LocalDate, settings: Settings = doc.planning): PlanOverview {
  const currency = doc.household.reportingCurrency;
  const funding = new Map(doc.goals.map((g) => [g.id, goalFunding(doc, g, today, settings)] as const));
  const sum = (goals: readonly GoalFunding[]) => goals.filter((f) => f.goal.status === "active").reduce((t, f) => addTotals(doc, t, f, currency, today), ZERO);
  const all = [...funding.values()];
  const byChild = doc.children.map((child) => {
    const goals = all.filter((f) => f.goal.childId === child.id);
    return { child, goals, totals: sum(goals) };
  });
  const householdGoals = all.filter((f) => f.goal.childId === null);
  return {
    currency,
    funding,
    byChild,
    household: { goals: householdGoals, totals: sum(householdGoals) },
    unlinked: unlinkedPayments(doc, today, settings),
    total: sum(all),
    education: sum(all.filter((f) => f.goal.kind === "education")),
  };
}

/** The child → goal → milestone tree, with household goals and unlinked milestones last. */
export interface PlanTree {
  readonly children: readonly { readonly child: Child; readonly goals: readonly { readonly goal: Goal; readonly milestones: readonly Milestone[] }[] }[];
  readonly household: readonly { readonly goal: Goal; readonly milestones: readonly Milestone[] }[];
  readonly unlinked: readonly Milestone[];
}

export function planTree(doc: WorkspaceDocument): PlanTree {
  const byDate = (a: Milestone, b: Milestone) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0);
  const node = (goal: Goal) => ({ goal, milestones: doc.milestones.filter((m) => m.goalId === goal.id).sort(byDate) });
  return {
    children: doc.children.map((child) => ({ child, goals: doc.goals.filter((g) => g.childId === child.id).map(node) })),
    household: doc.goals.filter((g) => g.childId === null).map(node),
    unlinked: doc.milestones.filter((m) => m.goalId === null).sort(byDate),
  };
}
