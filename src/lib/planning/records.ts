/**
 * Children, goals, milestones, allocations, planned items and planning
 * settings (PRD §11.1, §11.2, §11.6). Three separate record types: a child
 * can have many goals, a goal many milestones; either can exist on its own
 * and be linked later. Deleting never cascades silently: a removed child's
 * goals become household goals, a removed goal's milestones become unlinked,
 * and money set aside is never deleted by a plan (only its allocation).
 */
import { isLocalDate, type LocalDate } from "../dates";
import { newId, type Id } from "../ids";
import { ChangeError } from "../ledger/errors";
import { formatMoney, isCurrencyCode, money, type CurrencyCode } from "../money";
import { appendAudit } from "../workspace/document";
import {
  MAX_ALLOCATIONS,
  MAX_CHILDREN,
  MAX_GOALS,
  MAX_HORIZON_MONTHS,
  MAX_INFLATION_PERIODS,
  MAX_MILESTONES,
  MAX_PLANNED_ITEMS,
  MIN_HORIZON_MONTHS,
  PERCENT_TEXT,
  type Allocation,
  type Child,
  type Flexibility,
  type Goal,
  type GoalKind,
  type GoalStatus,
  type InflationChoice,
  type Milestone,
  type MilestoneFrequency,
  type PlanDirection,
  type PlanFrequency,
  type PlannedItem,
  type PlanningSettings,
  type PriceBasis,
  type Verification,
  type WorkspaceDocument,
} from "../workspace/schema";

const iso = (now: Date) => now.toISOString();
const LONG_NUMBER = /\d{6,}/;

export const GOAL_KIND_LABELS: Record<GoalKind, string> = {
  education: "Education",
  home: "Home or house deposit",
  emergency: "Emergency fund",
  travel: "Travel or holidays",
  family: "Family support or events",
  retirement: "Retirement",
  other: "Other",
};
export const GOAL_STATUS_LABELS: Record<GoalStatus, string> = { active: "Active", achieved: "Achieved", archived: "Archived" };
export const MILESTONE_FREQUENCY_LABELS: Record<MilestoneFrequency, string> = {
  once: "Once",
  monthly: "Every month",
  quarterly: "Every 3 months",
  termly: "Each term (3 a year)",
  yearly: "Every year",
};
export const PLAN_FREQUENCY_LABELS: Record<PlanFrequency, string> = { once: "Once", monthly: "Every month", quarterly: "Every 3 months", yearly: "Every year" };
export const VERIFICATION_LABELS: Record<Verification, string> = { confirmed: "Confirmed (e.g. a fee letter)", estimate: "An estimate" };
export const PRICE_BASIS_LABELS: Record<PriceBasis, string> = { today: "In today's prices (grows with inflation)", quoted: "Already in future money (a quote for that date)" };
export const FLEXIBILITY_LABELS: Record<Flexibility, string> = { essential: "Essential", flexible: "Flexible" };

function text(value: string, what: string, max = 80, allowEmpty = false): string {
  const t = value.normalize("NFC").replace(/\s+/g, " ").trim();
  if (!allowEmpty && t === "") throw new ChangeError(`Enter ${what}.`);
  if ([...t].length > max) throw new ChangeError(`Keep ${what} to ${max} characters.`);
  if (LONG_NUMBER.test(t)) throw new ChangeError(`Don't put account or phone numbers in ${what}.`);
  return t;
}

function percent(value: string | null, what: string): string | null {
  if (value === null) return null;
  const v = value.trim().replace(/%$/, "").trim();
  if (v === "") return null;
  if (!PERCENT_TEXT.test(v)) throw new ChangeError(`Enter ${what} as a percentage such as 3 or 2.5.`);
  return v;
}

function inflationChoice(choice: InflationChoice): InflationChoice {
  if (choice.mode === "own") {
    const rate = percent(choice.rate, "the inflation rate");
    if (rate === null) throw new ChangeError("Enter its own inflation rate, or use the household rate.");
    return { mode: "own", rate };
  }
  return { mode: choice.mode, rate: null };
}

function currency(value: string): CurrencyCode {
  if (!isCurrencyCode(value)) throw new ChangeError("Choose the currency.");
  return value;
}

function amount(value: number, what: string, allowZero = false): number {
  if (!Number.isInteger(value) || value < (allowZero ? 0 : 1)) throw new ChangeError(`Enter ${what} as a positive amount.`);
  return value;
}

function localDate(value: LocalDate | null, what: string): LocalDate {
  if (value === null || !isLocalDate(value)) throw new ChangeError(`Enter ${what}.`);
  return value;
}

// ── Planning settings (§11.2) ───────────────────────────────────────────────

export function setPlanningSettings(doc: WorkspaceDocument, input: PlanningSettings, now: Date = new Date()): WorkspaceDocument {
  const inflationRate = percent(input.inflationRate, "the household inflation rate");
  const periods = input.inflationPeriods.map((p) => ({ from: localDate(p.from, "the date each rate starts"), rate: percent(p.rate, "each later rate") ?? "" }));
  if (periods.some((p) => p.rate === "")) throw new ChangeError("Enter each later rate, or remove it.");
  if (periods.length > MAX_INFLATION_PERIODS) throw new ChangeError(`Up to ${MAX_INFLATION_PERIODS} later rates.`);
  const sorted = [...periods].sort((a, b) => (a.from < b.from ? -1 : 1));
  if (new Set(sorted.map((p) => p.from)).size !== sorted.length) throw new ChangeError("Two later rates start on the same date.");
  if (sorted.length > 0 && inflationRate === null) throw new ChangeError("Set the household rate before adding later changes to it.");
  if (input.inflationBaseDate !== null && !isLocalDate(input.inflationBaseDate)) throw new ChangeError("Enter the date the rate is quoted from.");
  if (!Number.isInteger(input.horizonMonths) || input.horizonMonths < MIN_HORIZON_MONTHS || input.horizonMonths > MAX_HORIZON_MONTHS) {
    throw new ChangeError(`Look ahead between ${MIN_HORIZON_MONTHS / 12} and ${MAX_HORIZON_MONTHS / 12} years.`);
  }
  if ((input.normalMonths === null) !== (input.normalMethod === null)) throw new ChangeError("Choose both the months and the method for everyday spending.");
  const planning: PlanningSettings = { ...input, inflationRate, inflationPeriods: sorted };
  return appendAudit({ ...doc, planning }, "plan.saved", "Planning assumptions changed.", now);
}

// ── Children ────────────────────────────────────────────────────────────────

export interface ChildInput {
  readonly nickname: string;
  readonly birthYear: number | null;
  readonly beneficiaryId: Id<"beneficiary"> | null;
  readonly note: string;
}

function checkChild(doc: WorkspaceDocument, input: ChildInput, self: Id<"child"> | null): Omit<Child, "id" | "createdAt" | "updatedAt"> {
  const nickname = text(input.nickname, "a name or nickname");
  if (doc.children.some((c) => c.id !== self && c.nickname.toLowerCase() === nickname.toLowerCase())) throw new ChangeError(`There is already a child called "${nickname}".`);
  if (input.birthYear !== null && (!Number.isInteger(input.birthYear) || input.birthYear < 1900 || input.birthYear > 2200)) throw new ChangeError("Enter the birth year as four digits, or leave it blank.");
  if (input.beneficiaryId !== null) {
    if (!doc.beneficiaries.some((b) => b.id === input.beneficiaryId)) throw new ChangeError("That person in Giving & support no longer exists.");
    const other = doc.children.find((c) => c.id !== self && c.beneficiaryId === input.beneficiaryId);
    if (other) throw new ChangeError(`That person is already linked to ${other.nickname}.`);
  }
  return { nickname, birthYear: input.birthYear, beneficiaryId: input.beneficiaryId, note: text(input.note, "the note", 200, true) };
}

export function addChild(doc: WorkspaceDocument, input: ChildInput, now: Date = new Date()): { doc: WorkspaceDocument; child: Child } {
  if (doc.children.length >= MAX_CHILDREN) throw new ChangeError(`Up to ${MAX_CHILDREN} children.`);
  const child: Child = { id: newId("child"), ...checkChild(doc, input, null), createdAt: iso(now), updatedAt: iso(now) };
  return { doc: appendAudit({ ...doc, children: [...doc.children, child] }, "plan.saved", "A child added.", now), child };
}

export function updateChild(doc: WorkspaceDocument, id: Id<"child">, input: ChildInput, now: Date = new Date()): WorkspaceDocument {
  if (!doc.children.some((c) => c.id === id)) throw new ChangeError("That child is no longer in this workspace.");
  const clean = checkChild(doc, input, id);
  return appendAudit({ ...doc, children: doc.children.map((c) => (c.id === id ? { ...c, ...clean, updatedAt: iso(now) } : c)) }, "plan.saved", "A child changed.", now);
}

/** What removing a child would affect: their goals stay, as household goals. */
export function childDependents(doc: WorkspaceDocument, id: Id<"child">): Goal[] {
  return doc.goals.filter((g) => g.childId === id);
}

export function removeChild(doc: WorkspaceDocument, id: Id<"child">, now: Date = new Date()): WorkspaceDocument {
  if (!doc.children.some((c) => c.id === id)) throw new ChangeError("That child is no longer in this workspace.");
  const goals = doc.goals.map((g) => (g.childId === id ? { ...g, childId: null, updatedAt: iso(now) } : g));
  const moved = childDependents(doc, id).length;
  return appendAudit({ ...doc, children: doc.children.filter((c) => c.id !== id), goals }, "plan.removed", `A child removed${moved ? `; ${moved} goal${moved === 1 ? "" : "s"} kept as household goals` : ""}.`, now);
}

// ── Goals ───────────────────────────────────────────────────────────────────

export interface GoalInput {
  readonly name: string;
  readonly childId: Id<"child"> | null;
  readonly kind: GoalKind;
  readonly currency: string;
  readonly target: number | null;
  readonly targetDate: LocalDate | null;
  readonly priceBasis: PriceBasis;
  readonly priceDate: LocalDate;
  readonly inflation: InflationChoice;
  readonly monthlySaving: number | null;
  readonly savingFrom: LocalDate | null;
  readonly savingUntil: LocalDate | null;
  readonly assumedReturn: string | null;
  readonly note: string;
}

function checkGoal(doc: WorkspaceDocument, input: GoalInput): Omit<Goal, "id" | "status" | "createdAt" | "updatedAt"> {
  const name = text(input.name, "the goal's name");
  if (input.childId !== null && !doc.children.some((c) => c.id === input.childId)) throw new ChangeError("That child is no longer in this workspace.");
  const target = input.target === null ? null : amount(input.target, "the target");
  if (input.targetDate !== null && !isLocalDate(input.targetDate)) throw new ChangeError("Enter the target date.");
  const monthlySaving = input.monthlySaving === null ? null : amount(input.monthlySaving, "the monthly saving");
  if (monthlySaving === null && (input.savingFrom !== null || input.savingUntil !== null)) throw new ChangeError("Enter the monthly saving, or clear its dates.");
  if (input.savingFrom && input.savingUntil && input.savingUntil < input.savingFrom) throw new ChangeError("Saving can't stop before it starts.");
  return {
    name,
    childId: input.childId,
    kind: input.kind,
    currency: currency(input.currency),
    target,
    targetDate: input.targetDate,
    priceBasis: input.priceBasis,
    priceDate: localDate(input.priceDate, "the date the target is priced at"),
    inflation: inflationChoice(input.inflation),
    monthlySaving,
    savingFrom: input.savingFrom,
    savingUntil: input.savingUntil,
    assumedReturn: percent(input.assumedReturn, "the assumed return"),
    note: text(input.note, "the note", 200, true),
  };
}

export function addGoal(doc: WorkspaceDocument, input: GoalInput, now: Date = new Date()): { doc: WorkspaceDocument; goal: Goal } {
  if (doc.goals.length >= MAX_GOALS) throw new ChangeError(`Up to ${MAX_GOALS} goals.`);
  const goal: Goal = { id: newId("goal"), ...checkGoal(doc, input), status: "active", createdAt: iso(now), updatedAt: iso(now) };
  return { doc: appendAudit({ ...doc, goals: [...doc.goals, goal] }, "plan.saved", "A goal added.", now), goal };
}

export function updateGoal(doc: WorkspaceDocument, id: Id<"goal">, input: GoalInput, now: Date = new Date()): WorkspaceDocument {
  if (!doc.goals.some((g) => g.id === id)) throw new ChangeError("That goal no longer exists.");
  const clean = checkGoal(doc, input);
  return appendAudit({ ...doc, goals: doc.goals.map((g) => (g.id === id ? { ...g, ...clean, updatedAt: iso(now) } : g)) }, "plan.saved", "A goal changed.", now);
}

export function setGoalStatus(doc: WorkspaceDocument, id: Id<"goal">, status: GoalStatus, now: Date = new Date()): WorkspaceDocument {
  if (!doc.goals.some((g) => g.id === id)) throw new ChangeError("That goal no longer exists.");
  return appendAudit({ ...doc, goals: doc.goals.map((g) => (g.id === id ? { ...g, status, updatedAt: iso(now) } : g)) }, "plan.saved", `A goal marked ${status}.`, now);
}

/** What removing a goal would affect: milestones stay (unlinked); allocations end, the money set aside stays. */
export function goalDependents(doc: WorkspaceDocument, id: Id<"goal">): { milestones: Milestone[]; allocations: Allocation[] } {
  return { milestones: doc.milestones.filter((m) => m.goalId === id), allocations: doc.allocations.filter((a) => a.goalId === id) };
}

export function removeGoal(doc: WorkspaceDocument, id: Id<"goal">, now: Date = new Date()): WorkspaceDocument {
  if (!doc.goals.some((g) => g.id === id)) throw new ChangeError("That goal no longer exists.");
  const { milestones, allocations } = goalDependents(doc, id);
  const next: WorkspaceDocument = {
    ...doc,
    goals: doc.goals.filter((g) => g.id !== id),
    milestones: doc.milestones.map((m) => (m.goalId === id ? { ...m, goalId: null, updatedAt: iso(now) } : m)),
    allocations: doc.allocations.filter((a) => a.goalId !== id),
  };
  const parts = [milestones.length ? `${milestones.length} milestone${milestones.length === 1 ? "" : "s"} kept, not linked` : null, allocations.length ? `${allocations.length} allocation${allocations.length === 1 ? "" : "s"} ended (the money stays set aside)` : null].filter(Boolean);
  return appendAudit(next, "plan.removed", `A goal removed${parts.length ? `; ${parts.join("; ")}` : ""}.`, now);
}

// ── Milestones ──────────────────────────────────────────────────────────────

export interface MilestoneInput {
  readonly goalId: Id<"goal"> | null;
  readonly name: string;
  readonly currency: string;
  readonly amount: number;
  readonly frequency: MilestoneFrequency;
  readonly date: LocalDate;
  readonly until: LocalDate | null;
  readonly priceBasis: PriceBasis;
  readonly priceDate: LocalDate;
  readonly inflation: InflationChoice;
  readonly verification: Verification;
  readonly note: string;
}

function checkMilestone(doc: WorkspaceDocument, input: MilestoneInput): Omit<Milestone, "id" | "createdAt" | "updatedAt"> {
  if (input.goalId !== null && !doc.goals.some((g) => g.id === input.goalId)) throw new ChangeError("That goal no longer exists.");
  const date = localDate(input.date, "the date of the (first) payment");
  const until = input.frequency === "once" ? null : localDate(input.until, "the date of the last payment");
  if (until !== null && until < date) throw new ChangeError("The last payment can't be before the first.");
  return {
    goalId: input.goalId,
    name: text(input.name, "what the milestone is"),
    currency: currency(input.currency),
    amount: amount(input.amount, "the amount of each payment"),
    frequency: input.frequency,
    date,
    until,
    priceBasis: input.priceBasis,
    priceDate: localDate(input.priceDate, "the date the amount is priced at"),
    inflation: inflationChoice(input.inflation),
    verification: input.verification,
    note: text(input.note, "the note", 200, true),
  };
}

export function addMilestone(doc: WorkspaceDocument, input: MilestoneInput, now: Date = new Date()): { doc: WorkspaceDocument; milestone: Milestone } {
  if (doc.milestones.length >= MAX_MILESTONES) throw new ChangeError(`Up to ${MAX_MILESTONES} milestones.`);
  const milestone: Milestone = { id: newId("milestone"), ...checkMilestone(doc, input), createdAt: iso(now), updatedAt: iso(now) };
  return { doc: appendAudit({ ...doc, milestones: [...doc.milestones, milestone] }, "plan.saved", "A milestone added.", now), milestone };
}

export function updateMilestone(doc: WorkspaceDocument, id: Id<"milestone">, input: MilestoneInput, now: Date = new Date()): WorkspaceDocument {
  if (!doc.milestones.some((m) => m.id === id)) throw new ChangeError("That milestone no longer exists.");
  const clean = checkMilestone(doc, input);
  return appendAudit({ ...doc, milestones: doc.milestones.map((m) => (m.id === id ? { ...m, ...clean, updatedAt: iso(now) } : m)) }, "plan.saved", "A milestone changed.", now);
}

export function removeMilestone(doc: WorkspaceDocument, id: Id<"milestone">, now: Date = new Date()): WorkspaceDocument {
  if (!doc.milestones.some((m) => m.id === id)) throw new ChangeError("That milestone no longer exists.");
  return appendAudit({ ...doc, milestones: doc.milestones.filter((m) => m.id !== id) }, "plan.removed", "A milestone removed.", now);
}

// ── Guided flow: a child, their goal and milestones in one step ────────────

export interface GuidedPlanInput {
  /** An existing child, a new one, or none (a household goal). */
  readonly child: { readonly existing: Id<"child"> } | { readonly create: ChildInput } | null;
  readonly goal: Omit<GoalInput, "childId">;
  readonly milestones: readonly Omit<MilestoneInput, "goalId">[];
}

export function createGuidedPlan(doc: WorkspaceDocument, input: GuidedPlanInput, now: Date = new Date()): { doc: WorkspaceDocument; child: Child | null; goal: Goal; milestones: Milestone[] } {
  let next = doc;
  let child: Child | null = null;
  if (input.child && "create" in input.child) {
    const added = addChild(next, input.child.create, now);
    next = added.doc;
    child = added.child;
  } else if (input.child) {
    const existing = next.children.find((c) => c.id === (input.child as { existing: Id<"child"> }).existing);
    if (!existing) throw new ChangeError("That child is no longer in this workspace.");
    child = existing;
  }
  const g = addGoal(next, { ...input.goal, childId: child?.id ?? null }, now);
  next = g.doc;
  const milestones: Milestone[] = [];
  input.milestones.forEach((m, i) => {
    try {
      const added = addMilestone(next, { ...m, goalId: g.goal.id }, now);
      next = added.doc;
      milestones.push(added.milestone);
    } catch (e) {
      throw e instanceof ChangeError ? new ChangeError(`Milestone ${i + 1}: ${e.message}`) : e;
    }
  });
  return { doc: next, child, goal: g.goal, milestones };
}

// ── Allocations of money set aside to goals (shared pots counted once) ─────

/** What's left of an amount set aside after its allocations (excluding one goal's, when editing it). */
export function unallocated(doc: WorkspaceDocument, earmarkId: Id<"earmark">, exceptGoal: Id<"goal"> | null = null): number {
  const e = doc.earmarks.find((x) => x.id === earmarkId);
  if (!e) return 0;
  return e.amount - doc.allocations.filter((a) => a.earmarkId === earmarkId && a.goalId !== exceptGoal).reduce((n, a) => n + a.amount, 0);
}

/** Allocate part of an amount set aside to a goal; 0 removes the allocation. */
export function setAllocation(doc: WorkspaceDocument, earmarkId: Id<"earmark">, goalId: Id<"goal">, value: number, now: Date = new Date()): WorkspaceDocument {
  const e = doc.earmarks.find((x) => x.id === earmarkId);
  if (!e) throw new ChangeError("That money set aside no longer exists.");
  if (!doc.goals.some((g) => g.id === goalId)) throw new ChangeError("That goal no longer exists.");
  amount(value, "the amount to allocate", true);
  const rest = doc.allocations.filter((a) => !(a.earmarkId === earmarkId && a.goalId === goalId));
  if (value === 0) return appendAudit({ ...doc, allocations: rest }, "plan.saved", "An allocation removed (the money stays set aside).", now);
  if (e.status !== "active") throw new ChangeError("That money was released or used, so it can't be allocated.");
  const left = unallocated(doc, earmarkId, goalId);
  if (value > left) throw new ChangeError(`Only ${formatMoney(money(left, e.currency))} of "${e.purpose}" isn't allocated to another goal.`);
  if (rest.length >= MAX_ALLOCATIONS) throw new ChangeError(`Up to ${MAX_ALLOCATIONS} allocations.`);
  const existing = doc.allocations.find((a) => a.earmarkId === earmarkId && a.goalId === goalId);
  const allocation: Allocation = { id: existing?.id ?? newId("allocation"), earmarkId, goalId, amount: value, createdAt: existing?.createdAt ?? iso(now) };
  return appendAudit({ ...doc, allocations: [...rest, allocation] }, "plan.saved", "Money set aside allocated to a goal.", now);
}

// ── Planned items for the forward cash flow (§11.1) ────────────────────────

export interface PlannedItemInput {
  readonly name: string;
  readonly direction: PlanDirection;
  readonly amount: number;
  readonly currency: string;
  readonly frequency: PlanFrequency;
  readonly start: LocalDate;
  readonly end: LocalDate | null;
  readonly priceBasis: PriceBasis;
  readonly priceDate: LocalDate;
  readonly inflation: InflationChoice;
  readonly flexibility: Flexibility;
  readonly personId: Id<"person"> | null;
  readonly replacesSeriesId: Id<"recurring"> | null;
  readonly note: string;
}

function checkPlanned(doc: WorkspaceDocument, input: PlannedItemInput, self: Id<"commitment"> | null): Omit<PlannedItem, "id" | "createdAt" | "updatedAt"> {
  const start = localDate(input.start, "the start date");
  const end = input.frequency === "once" ? null : input.end;
  if (end !== null && (!isLocalDate(end) || end < start)) throw new ChangeError("The end date can't be before the start.");
  if (input.personId !== null && !doc.persons.some((p) => p.id === input.personId)) throw new ChangeError("That person is no longer in this workspace.");
  if (input.replacesSeriesId !== null) {
    if (!doc.recurring.some((r) => r.id === input.replacesSeriesId)) throw new ChangeError("That regular payment is no longer confirmed.");
    const other = doc.plannedItems.find((p) => p.id !== self && p.replacesSeriesId === input.replacesSeriesId && p.start === start);
    if (other) throw new ChangeError(`"${other.name}" already replaces that regular payment from the same date.`);
  }
  return {
    name: text(input.name, "what it is"),
    direction: input.direction,
    amount: amount(input.amount, "the amount", input.replacesSeriesId !== null),
    currency: currency(input.currency),
    frequency: input.frequency,
    start,
    end,
    priceBasis: input.priceBasis,
    priceDate: localDate(input.priceDate, "the date the amount is priced at"),
    inflation: inflationChoice(input.inflation),
    flexibility: input.flexibility,
    personId: input.personId,
    replacesSeriesId: input.replacesSeriesId,
    note: text(input.note, "the note", 200, true),
  };
}

export function addPlannedItem(doc: WorkspaceDocument, input: PlannedItemInput, now: Date = new Date()): { doc: WorkspaceDocument; item: PlannedItem } {
  if (doc.plannedItems.length >= MAX_PLANNED_ITEMS) throw new ChangeError(`Up to ${MAX_PLANNED_ITEMS} planned items.`);
  const item: PlannedItem = { id: newId("commitment"), ...checkPlanned(doc, input, null), createdAt: iso(now), updatedAt: iso(now) };
  return { doc: appendAudit({ ...doc, plannedItems: [...doc.plannedItems, item] }, "plan.saved", "A planned cost or income added.", now), item };
}

export function updatePlannedItem(doc: WorkspaceDocument, id: Id<"commitment">, input: PlannedItemInput, now: Date = new Date()): WorkspaceDocument {
  if (!doc.plannedItems.some((p) => p.id === id)) throw new ChangeError("That planned item no longer exists.");
  const clean = checkPlanned(doc, input, id);
  return appendAudit({ ...doc, plannedItems: doc.plannedItems.map((p) => (p.id === id ? { ...p, ...clean, updatedAt: iso(now) } : p)) }, "plan.saved", "A planned cost or income changed.", now);
}

export function removePlannedItem(doc: WorkspaceDocument, id: Id<"commitment">, now: Date = new Date()): WorkspaceDocument {
  if (!doc.plannedItems.some((p) => p.id === id)) throw new ChangeError("That planned item no longer exists.");
  return appendAudit({ ...doc, plannedItems: doc.plannedItems.filter((p) => p.id !== id) }, "plan.removed", "A planned cost or income removed.", now);
}
