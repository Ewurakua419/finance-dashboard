/**
 * Lay a scenario's changes over a copy of the plan (PRD §12). The result is
 * only ever calculated with, never saved: the real records, statements and
 * balances are not touched. Changes start from tomorrow: anything already due
 * keeps the plan's figure. A change that can't be used (its record is gone,
 * it would move a payment into the past, there is no exchange rate) is left
 * out whole and reported, never half-applied or guessed.
 */
import { addDays, addMonths, type LocalDate } from "../dates";
import { ChangeError } from "../ledger/errors";
import { newId, type Id } from "../ids";
import type { ExtraPension, PayChanges } from "../tax";
import { datesFrom, milestoneDates, setAllocation, type ForecastAdjustments, type LoanChanges } from "../planning";
import { MAX_EARMARKS, type Earmark, type Goal, type Milestone, type PlannedItem, type ScenarioChange, type WorkspaceDocument } from "../workspace/schema";

export interface ChangeIssue {
  /** Position in the scenario's list of changes. */
  readonly index: number;
  readonly message: string;
}

export type InvestChange = Extract<ScenarioChange, { kind: "invest" }>;

export interface AppliedScenario {
  /** The plan with the changes laid over it, for calculating only. */
  readonly doc: WorkspaceDocument;
  /** The plan with only the freed-up money changed, for the starting cash. */
  readonly cashDoc: WorkspaceDocument;
  readonly adjust: Omit<ForecastAdjustments, "lines">;
  readonly invest: readonly InvestChange[];
  /** Changes to gross pay and pension contributions. */
  readonly pay: PayChanges;
  readonly issues: readonly ChangeIssue[];
}

type Of<K extends ScenarioChange["kind"]> = Extract<ScenarioChange, { kind: K }>;

/** The first date of a planned item after today, or null when it has none. */
export function nextPlannedDate(p: Pick<PlannedItem, "start" | "end" | "frequency">, today: LocalDate): LocalDate | null {
  if (p.start > today) return p.start;
  // Rhythms repeat at least yearly, so the next date is within 13 months.
  const limit = addMonths(today, 13);
  return datesFrom(p.start, p.frequency, today, p.end !== null && p.end < limit ? p.end : limit, true)[0] ?? null;
}

/**
 * A planned item after a change, split at today when it has already started:
 * `past` keeps the dates up to today as they were, `future` is the changed
 * part (null when left out).
 */
export function changedPlanned(item: PlannedItem, change: Of<"planned">, today: LocalDate): { past: PlannedItem | null; future: PlannedItem | null } {
  if (nextPlannedDate(item, today) === null) throw new ChangeError(`"${item.name}" has no dates after today, so there's nothing to change.`);
  const started = item.start <= today;
  const past = started ? { ...item, end: today } : null;
  if (change.skip) return { past, future: null };
  const start = addMonths(item.start, change.shiftMonths);
  if (!started && start <= today) throw new ChangeError(`Moving "${item.name}" that far would put it in the past.`);
  const future = { ...item, start, end: item.end === null ? null : addMonths(item.end, change.shiftMonths), amount: change.amount ?? item.amount };
  if (nextPlannedDate(future, today) === null) throw new ChangeError(`Moving "${item.name}" that far would put it in the past.`);
  // What it replaced stays replaced by the part that has already started.
  return { past, future: started ? { ...future, replacesSeriesId: null } : future };
}

/** A goal and its milestones after a change. */
export function changedGoal(doc: WorkspaceDocument, change: Of<"goal">, today: LocalDate): { goal: Goal; milestones: Milestone[] } {
  const goal = doc.goals.find((g) => g.id === change.goalId);
  if (!goal) throw new ChangeError("That goal has been removed.");
  if (goal.status !== "active") throw new ChangeError(`"${goal.name}" isn't active, so it isn't in the plan.`);
  const milestones = doc.milestones.filter((m) => m.goalId === goal.id);
  const moved = (d: LocalDate) => addMonths(d, change.shiftMonths);
  const intoPast = (d: LocalDate) => d >= today && moved(d) < today;
  const dates = milestones.length > 0 ? milestones.flatMap(milestoneDates) : goal.targetDate ? [goal.targetDate] : [];
  if (change.shiftMonths < 0 && dates.some(intoPast)) throw new ChangeError(`Moving "${goal.name}" that far would put some of its payments in the past.`);
  const cost = (n: number) => Math.max(1, Math.round((n * (100 + change.costPercent)) / 100));
  const inflation = (x: Goal["inflation"]): Goal["inflation"] => (change.inflationRate === null ? x : { mode: "own", rate: change.inflationRate });
  const saving = change.monthlySaving === null ? {} : change.monthlySaving === 0 ? { monthlySaving: null, savingFrom: null, savingUntil: null } : { monthlySaving: change.monthlySaving };
  return {
    goal: {
      ...goal,
      target: goal.target === null ? null : cost(goal.target),
      targetDate: goal.targetDate === null ? null : moved(goal.targetDate),
      inflation: inflation(goal.inflation),
      assumedReturn: change.assumedReturn ?? goal.assumedReturn,
      ...saving,
    },
    milestones: milestones.map((m) => ({ ...m, amount: cost(m.amount), date: moved(m.date), until: m.until === null ? null : moved(m.until), inflation: inflation(m.inflation) })),
  };
}

/**
 * Free up part or all of an amount set aside, from today. Goals lose their
 * share only when what's left can't cover it, the newest allocation first.
 * A part released keeps its own record, so earlier positions don't change.
 */
export function releaseEarmark(doc: WorkspaceDocument, change: Of<"release">, today: LocalDate): WorkspaceDocument {
  const e = doc.earmarks.find((x) => x.id === change.earmarkId);
  if (!e) throw new ChangeError("That money set aside has been removed.");
  if (e.status !== "active" || e.from > today) throw new ChangeError(`"${e.purpose}" isn't set aside today.`);
  if (change.amount > e.amount) throw new ChangeError(`"${e.purpose}" is less than the amount to free up.`);
  const left = e.amount - change.amount;
  let over = doc.allocations.filter((a) => a.earmarkId === e.id).reduce((n, a) => n + a.amount, 0) - left;
  const allocations = [...doc.allocations]
    .reverse()
    .map((a) => {
      if (a.earmarkId !== e.id || over <= 0) return a;
      const cut = Math.min(over, a.amount);
      over -= cut;
      return { ...a, amount: a.amount - cut };
    })
    .reverse()
    .filter((a) => a.amount > 0);
  const released = { status: "released", statusDate: today } as const;
  if (left === 0) return { ...doc, allocations, earmarks: doc.earmarks.map((x) => (x.id === e.id ? { ...x, ...released } : x)) };
  if (doc.earmarks.length >= MAX_EARMARKS) throw new ChangeError(`Up to ${MAX_EARMARKS} amounts can be set aside.`);
  const part: Earmark = { ...e, ...released, id: newId("earmark"), amount: change.amount };
  return { ...doc, allocations, earmarks: [...doc.earmarks.map((x) => (x.id === e.id ? { ...x, amount: left } : x)), part] };
}

/** Every rate with `currency` in it, with one unit of it worth `percent` more of anything else. */
function movedRates(doc: WorkspaceDocument, change: Of<"fx">): WorkspaceDocument["fxRates"] {
  const factor = (100 + change.percent) / 100;
  const text = (n: number) => n.toFixed(12).replace(/\.?0+$/, "");
  return doc.fxRates.map((r) => (r.from === change.currency ? { ...r, rate: text(Number(r.rate) * factor) } : r.to === change.currency ? { ...r, rate: text(Number(r.rate) / factor) } : r));
}

export function applyChanges(plan: WorkspaceDocument, changes: readonly ScenarioChange[], today: LocalDate): AppliedScenario {
  const tomorrow = addDays(today, 1);
  const soonest = (d: LocalDate) => (d > today ? d : tomorrow);
  let doc = plan;
  let cashDoc = plan;
  const income: ForecastAdjustments["income"][number][] = [];
  const everyday: ForecastAdjustments["everyday"][number][] = [];
  const fromTomorrow = new Set<string>();
  const added = new Set<string>();
  const invest: InvestChange[] = [];
  const extra: ExtraPension[] = [];
  const salary: PayChanges["salary"][number][] = [];
  const issues: ChangeIssue[] = [];
  const loans = new Map<string, LoanChanges>();
  /** Later changes of these win over earlier ones; the earlier one is reported. */
  const taken = new Map<string, number>();

  const only = (key: string, index: number, what: string) => {
    const earlier = taken.get(key);
    if (earlier !== undefined) issues.push({ index: earlier, message: `Not used: a later change also sets ${what}.` });
    taken.set(key, index);
  };
  const loan = (id: Id<"liability">) => {
    const debt = plan.liabilities.find((l) => l.id === id);
    if (!debt) throw new ChangeError("That mortgage or loan has been removed.");
    if (debt.status !== "active") throw new ChangeError(`"${debt.nickname}" is closed.`);
    if (!debt.terms) throw new ChangeError(`"${debt.nickname}" has no terms yet. Add its payment, rate and end date in Assets & debts.`);
    return debt;
  };
  const job = (id: Id<"job">) => {
    const found = plan.jobs.find((j) => j.id === id);
    if (!found) throw new ChangeError("That job has been removed.");
    return found;
  };
  const needPlan = () => {
    if (!doc.retirement) throw new ChangeError("There's no retirement plan to change. Set one up in Pay & retirement first.");
    return doc.retirement;
  };
  const addLoan = (id: string, patch: LoanChanges) => loans.set(id, { ...loans.get(id), ...patch });

  changes.forEach((change, index) => {
    try {
      switch (change.kind) {
        case "inflation":
          only("inflation", index, "household inflation");
          doc = { ...doc, planning: { ...doc.planning, inflationRate: change.rate, inflationPeriods: change.periods } };
          break;
        case "fx":
          if (!doc.fxRates.some((r) => r.from === change.currency || r.to === change.currency)) throw new ChangeError(`There's no exchange rate for ${change.currency} to move. Add one in Reconciliation → Exchange rates.`);
          doc = { ...doc, fxRates: movedRates(doc, change) };
          break;
        case "income": {
          const series = change.seriesId === null ? null : plan.recurring.find((r) => r.id === change.seriesId);
          if (series === undefined || (series && (series.state !== "confirmed" || series.direction !== "in"))) throw new ChangeError("That regular income is no longer confirmed.");
          income.push({ seriesId: change.seriesId, percent: change.percent, from: change.from, until: change.until });
          break;
        }
        case "everyday":
          everyday.push({ percent: change.percent, from: change.from, until: change.until });
          break;
        case "item": {
          const item: PlannedItem = {
            id: `scenario-item-${index}` as Id<"commitment">,
            name: change.name,
            direction: change.direction,
            amount: change.amount,
            currency: change.currency,
            frequency: change.frequency,
            start: change.start,
            end: change.end,
            priceBasis: change.inflated ? "today" : "quoted",
            priceDate: today,
            inflation: { mode: change.inflated ? "household" : "none", rate: null },
            flexibility: "flexible",
            personId: null,
            replacesSeriesId: null,
            note: "",
            createdAt: plan.createdAt,
            updatedAt: plan.createdAt,
          };
          if (nextPlannedDate(item, today) === null) throw new ChangeError(`"${change.name}" has no dates after today.`);
          fromTomorrow.add(item.id);
          added.add(item.id);
          doc = { ...doc, plannedItems: [...doc.plannedItems, item] };
          break;
        }
        case "planned": {
          const item = doc.plannedItems.find((p) => p.id === change.itemId);
          if (!item) throw new ChangeError(plan.plannedItems.some((p) => p.id === change.itemId) ? "An earlier change already leaves that item out." : "That planned item has been removed.");
          const { past, future } = changedPlanned(item, change, today);
          // The changed part keeps the item's ID, so a second change to it still finds it.
          const parts: PlannedItem[] = [];
          if (past && !fromTomorrow.has(item.id)) parts.push({ ...past, id: `${item.id}-past` as Id<"commitment"> });
          if (future) {
            parts.push(future);
            if (past) fromTomorrow.add(item.id);
          }
          doc = { ...doc, plannedItems: doc.plannedItems.flatMap((p) => (p.id === item.id ? parts : [p])) };
          break;
        }
        case "goal": {
          const { goal, milestones } = changedGoal(doc, change, today);
          const byId = new Map(milestones.map((m) => [m.id, m]));
          doc = { ...doc, goals: doc.goals.map((g) => (g.id === goal.id ? goal : g)), milestones: doc.milestones.map((m) => byId.get(m.id) ?? m) };
          break;
        }
        case "allocation":
          doc = setAllocation(doc, change.earmarkId, change.goalId, change.amount);
          break;
        case "release":
          doc = releaseEarmark(doc, change, today);
          cashDoc = releaseEarmark(cashDoc, change, today);
          break;
        case "overpay": {
          const debt = loan(change.debtId);
          if (change.monthly > 0) {
            only(`${debt.id}:monthly`, index, "the extra monthly payment on this loan");
            addLoan(debt.id, { extraMonthly: { from: soonest(change.from), amount: change.monthly } });
          }
          if (change.lump > 0) addLoan(debt.id, { lumpSums: [...(loans.get(debt.id)?.lumpSums ?? []), { date: soonest(change.lumpDate ?? tomorrow), amount: change.lump }] });
          break;
        }
        case "refinance": {
          const debt = loan(change.debtId);
          only(`${debt.id}:rate`, index, "the rate on this loan");
          addLoan(debt.id, { refinance: { from: soonest(change.from), annualRate: change.rate, termMonths: change.termMonths, fee: change.fee, feeAdded: change.feeAdded }, rateFrom: null });
          break;
        }
        case "loan-rate": {
          const debt = loan(change.debtId);
          only(`${debt.id}:rate`, index, "the rate on this loan");
          addLoan(debt.id, { rateFrom: { from: soonest(change.from), annualRate: change.rate }, refinance: null });
          break;
        }
        case "invest":
          invest.push({ ...change, from: soonest(change.from) });
          break;
        case "sacrifice": {
          const j = job(change.jobId);
          if (change.until !== null && change.until <= today) throw new ChangeError("All its dates have passed.");
          if (change.monthly * 12 > j.annualSalary) throw new ChangeError(`That's more than "${j.name}" pays each month.`);
          if (change.bonus > j.bonus) throw new ChangeError(`"${j.name}" has a smaller bonus than that.`);
          extra.push({ jobId: change.jobId, method: change.method, monthly: change.monthly, bonus: change.bonus, from: soonest(change.from), until: change.until });
          break;
        }
        case "pay":
          job(change.jobId);
          salary.push({ jobId: change.jobId, annualSalary: change.annualSalary, from: soonest(change.from) });
          break;
        case "retire": {
          const r = needPlan();
          if (!r.people.some((x) => x.personId === change.personId)) throw new ChangeError("That person isn't in your retirement plan.");
          only(`retire:${change.personId}`, index, "when this person stops work");
          doc = { ...doc, retirement: { ...r, people: r.people.map((x) => (x.personId === change.personId ? { personId: x.personId, workEnds: change.workEnds, reducedFrom: change.reducedFrom, reducedPercent: change.reducedPercent } : x)) } };
          break;
        }
        case "later-life": {
          const r = needPlan();
          doc = {
            ...doc,
            retirement: {
              ...r,
              ...(change.livingCosts === null ? {} : { livingBasis: "entered", essentialCosts: change.livingCosts, flexibleCosts: 0 }),
              investmentReturn: change.investmentReturn ?? r.investmentReturn,
              pensionReturn: change.pensionReturn ?? r.pensionReturn,
              untilAge: change.untilAge ?? r.untilAge,
            },
          };
          break;
        }
      }
    } catch (e) {
      if (!(e instanceof ChangeError)) throw e;
      issues.push({ index, message: e.message });
    }
  });
  return { doc, cashDoc, adjust: { income, everyday, loans, fromTomorrow, added }, invest, pay: { extra, salary }, issues: issues.sort((a, b) => a.index - b.index) };
}

