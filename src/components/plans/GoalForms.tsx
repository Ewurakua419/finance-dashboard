"use client";

import { useState, type FormEvent } from "react";

import type { Id } from "@/lib/ids";
import {
  addChild,
  addGoal,
  addMilestone,
  createGuidedPlan,
  GOAL_KIND_LABELS,
  MILESTONE_FREQUENCY_LABELS,
  updateChild,
  updateGoal,
  updateMilestone,
  VERIFICATION_LABELS,
  type ChildInput,
  type GoalInput,
  type MilestoneInput,
} from "@/lib/planning";
import type { Child, Goal, GoalKind, Milestone, MilestoneFrequency, Verification, WorkspaceDocument } from "@/lib/workspace/schema";
import { amountOrNull, currencyChoices, dateOrNull, inflationOf, Options, PriceFields, priceStateOf, today, toInput, type PriceState, type Run } from "./common";

function useError() {
  const [error, setError] = useState<string | null>(null);
  const guard = (fn: () => void) => {
    try {
      fn();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };
  return { error, guard };
}

function FormError({ error, testId }: { error: string | null; testId: string }) {
  return error ? <p className="form-error" role="alert" data-testid={testId}>{error}</p> : null;
}

function Buttons({ save, onCancel, testId }: { save: string; onCancel: () => void; testId: string }) {
  return (
    <div className="button-row">
      <button type="submit" className="button" data-testid={`${testId}-save`}>{save}</button>
      <button type="button" className="button button-secondary" onClick={onCancel} data-testid={`${testId}-cancel`}>Cancel</button>
    </div>
  );
}

// ── Child ───────────────────────────────────────────────────────────────────

export function ChildForm({ doc, child, run, onDone }: { doc: WorkspaceDocument; child: Child | null; run: Run; onDone: () => void }) {
  const [nickname, setNickname] = useState(child?.nickname ?? "");
  const [birthYear, setBirthYear] = useState(child?.birthYear === null || child === null ? "" : String(child.birthYear));
  const [beneficiaryId, setBeneficiaryId] = useState<string>(child?.beneficiaryId ?? "");
  const [note, setNote] = useState(child?.note ?? "");
  const { error, guard } = useError();
  const linked = new Set(doc.children.filter((c) => c.id !== child?.id).map((c) => c.beneficiaryId));

  function submit(event: FormEvent) {
    event.preventDefault();
    guard(() => {
      const year = birthYear.trim() === "" ? null : Number(birthYear);
      if (year !== null && !Number.isInteger(year)) throw new Error("Enter the birth year as four digits, or leave it blank.");
      const input: ChildInput = { nickname, birthYear: year, beneficiaryId: beneficiaryId ? (beneficiaryId as Id<"beneficiary">) : null, note };
      const ok = child
        ? run("Change child", (d, now) => ({ doc: updateChild(d, child.id, input, now), value: null }), "Saved.")
        : run("Add child", (d, now) => ({ doc: addChild(d, input, now).doc, value: null }), `${nickname.trim()} added.`);
      if (ok) onDone();
    });
  }

  return (
    <form className="card" onSubmit={submit} noValidate data-testid="child-form">
      <FormError error={error} testId="child-error" />
      <div className="field">
        <label>
          Name or nickname
          <input value={nickname} maxLength={80} onChange={(e) => setNickname(e.target.value)} data-testid="child-name" />
        </label>
        <p className="field-note">A nickname is enough. No other personal details are needed.</p>
      </div>
      <div className="field">
        <label>
          Birth year (optional)
          <input className="input-short" inputMode="numeric" value={birthYear} onChange={(e) => setBirthYear(e.target.value)} data-testid="child-year" />
        </label>
      </div>
      <div className="field">
        <label>
          Same person in Giving &amp; support (optional)
          <select value={beneficiaryId} onChange={(e) => setBeneficiaryId(e.target.value)} data-testid="child-beneficiary">
            <option value="">Not linked</option>
            {doc.beneficiaries.filter((b) => !linked.has(b.id)).map((b) => (
              <option key={b.id} value={b.id}>{b.nickname}</option>
            ))}
          </select>
        </label>
      </div>
      <div className="field">
        <label>
          Note (optional)
          <input value={note} maxLength={200} onChange={(e) => setNote(e.target.value)} />
        </label>
      </div>
      <Buttons save={child ? "Save" : "Add child"} onCancel={onDone} testId="child" />
    </form>
  );
}

// ── Goal ────────────────────────────────────────────────────────────────────

interface GoalState {
  name: string;
  childId: string;
  kind: GoalKind;
  currency: string;
  target: string;
  targetDate: string;
  price: PriceState;
  monthly: string;
  savingFrom: string;
  savingUntil: string;
  assumedReturn: string;
  note: string;
}

const goalStateOf = (doc: WorkspaceDocument, goal: Goal | null, childId: string): GoalState => ({
  name: goal?.name ?? "",
  childId: goal ? (goal.childId ?? "") : childId,
  kind: goal?.kind ?? "education",
  currency: goal?.currency ?? doc.household.reportingCurrency,
  target: toInput(goal?.target ?? null, goal?.currency ?? doc.household.reportingCurrency),
  targetDate: goal?.targetDate ?? "",
  price: priceStateOf(goal, today()),
  monthly: toInput(goal?.monthlySaving ?? null, goal?.currency ?? doc.household.reportingCurrency),
  savingFrom: goal?.savingFrom ?? "",
  savingUntil: goal?.savingUntil ?? "",
  assumedReturn: goal?.assumedReturn ?? "",
  note: goal?.note ?? "",
});

function goalInputOf(s: GoalState): Omit<GoalInput, "childId"> {
  const priceDate = dateOrNull(s.price.priceDate);
  if (!priceDate) throw new Error("Enter the date the target is priced at.");
  return {
    name: s.name,
    kind: s.kind,
    currency: s.currency,
    target: amountOrNull(s.target, s.currency, "the target"),
    targetDate: dateOrNull(s.targetDate),
    priceBasis: s.price.basis,
    priceDate,
    inflation: inflationOf(s.price),
    monthlySaving: amountOrNull(s.monthly, s.currency, "the monthly saving"),
    savingFrom: dateOrNull(s.savingFrom),
    savingUntil: dateOrNull(s.savingUntil),
    assumedReturn: s.assumedReturn.trim() === "" ? null : s.assumedReturn,
    note: s.note,
  };
}

function GoalFields({ doc, state, set, withChild, hasMilestones }: { doc: WorkspaceDocument; state: GoalState; set: (patch: Partial<GoalState>) => void; withChild: boolean; hasMilestones: boolean }) {
  return (
    <>
      <div className="field">
        <label>
          Goal
          <input value={state.name} maxLength={80} onChange={(e) => set({ name: e.target.value })} data-testid="goal-name" />
        </label>
      </div>
      {withChild && (
        <div className="field">
          <label>
            For
            <select value={state.childId} onChange={(e) => set({ childId: e.target.value })} data-testid="goal-child">
              <option value="">The household (no child)</option>
              {doc.children.map((c) => (
                <option key={c.id} value={c.id}>{c.nickname}</option>
              ))}
            </select>
          </label>
        </div>
      )}
      <div className="field">
        <label>
          Kind
          <select value={state.kind} onChange={(e) => set({ kind: e.target.value as GoalKind })} data-testid="goal-kind">
            <Options labels={GOAL_KIND_LABELS} />
          </select>
        </label>
      </div>
      <div className="field">
        <label>
          Currency
          <select value={state.currency} onChange={(e) => set({ currency: e.target.value })} data-testid="goal-currency">
            {currencyChoices(doc, state.currency).map((c) => (
              <option key={c} value={c}>{c}</option>
            ))}
          </select>
        </label>
      </div>
      <fieldset className="field">
        <legend>Overall target (used only when the goal has no milestones)</legend>
        {hasMilestones && <p className="field-note">This goal has milestones, so they give its costs and the target is ignored.</p>}
        <div className="field">
          <label>
            Target ({state.currency})
            <input inputMode="decimal" value={state.target} onChange={(e) => set({ target: e.target.value })} data-testid="goal-target" />
          </label>
        </div>
        <div className="field">
          <label>
            Target date
            <input type="date" value={state.targetDate} onChange={(e) => set({ targetDate: e.target.value })} data-testid="goal-target-date" />
          </label>
        </div>
      </fieldset>
      <PriceFields value={state.price} onChange={(price) => set({ price })} settings={doc.planning} testId="goal-price" />
      <fieldset className="field">
        <legend>Planned saving (optional)</legend>
        <div className="field">
          <label>
            Each month ({state.currency})
            <input inputMode="decimal" value={state.monthly} onChange={(e) => set({ monthly: e.target.value })} data-testid="goal-monthly" />
          </label>
        </div>
        <div className="field">
          <label>
            From (blank: next month)
            <input type="date" value={state.savingFrom} onChange={(e) => set({ savingFrom: e.target.value })} data-testid="goal-saving-from" />
          </label>
        </div>
        <div className="field">
          <label>
            Until (blank: the last payment)
            <input type="date" value={state.savingUntil} onChange={(e) => set({ savingUntil: e.target.value })} data-testid="goal-saving-until" />
          </label>
        </div>
        <div className="field">
          <label>
            Assumed return on the savings, after fees (% a year, optional)
            <input className="input-short" inputMode="decimal" value={state.assumedReturn} onChange={(e) => set({ assumedReturn: e.target.value })} data-testid="goal-return" />
          </label>
          <p className="field-note">An assumption, not a forecast. Leave blank for no growth.</p>
        </div>
      </fieldset>
      <div className="field">
        <label>
          Note (optional)
          <input value={state.note} maxLength={200} onChange={(e) => set({ note: e.target.value })} />
        </label>
      </div>
    </>
  );
}

export function GoalForm({ doc, goal, childId, run, onDone }: { doc: WorkspaceDocument; goal: Goal | null; childId: string; run: Run; onDone: () => void }) {
  const [state, setState] = useState<GoalState>(() => goalStateOf(doc, goal, childId));
  const { error, guard } = useError();
  const set = (patch: Partial<GoalState>) => setState((s) => ({ ...s, ...patch }));

  function submit(event: FormEvent) {
    event.preventDefault();
    guard(() => {
      const input: GoalInput = { ...goalInputOf(state), childId: state.childId ? (state.childId as Id<"child">) : null };
      const ok = goal
        ? run("Change goal", (d, now) => ({ doc: updateGoal(d, goal.id, input, now), value: null }), "Saved.")
        : run("Add goal", (d, now) => ({ doc: addGoal(d, input, now).doc, value: null }), `Goal "${state.name.trim()}" added. Add its milestones, or money set aside for it.`);
      if (ok) onDone();
    });
  }

  return (
    <form className="card" onSubmit={submit} noValidate data-testid="goal-form">
      <FormError error={error} testId="goal-error" />
      <GoalFields doc={doc} state={state} set={set} withChild hasMilestones={goal !== null && doc.milestones.some((m) => m.goalId === goal.id)} />
      <Buttons save={goal ? "Save" : "Add goal"} onCancel={onDone} testId="goal" />
    </form>
  );
}

// ── Milestone ───────────────────────────────────────────────────────────────

interface MilestoneState {
  goalId: string;
  name: string;
  currency: string;
  amount: string;
  frequency: MilestoneFrequency;
  date: string;
  until: string;
  price: PriceState;
  verification: Verification;
  note: string;
}

const milestoneStateOf = (doc: WorkspaceDocument, m: Milestone | null, goalId: string): MilestoneState => ({
  goalId: m ? (m.goalId ?? "") : goalId,
  name: m?.name ?? "",
  currency: m?.currency ?? doc.goals.find((g) => g.id === goalId)?.currency ?? doc.household.reportingCurrency,
  amount: toInput(m?.amount ?? null, m?.currency ?? doc.household.reportingCurrency),
  frequency: m?.frequency ?? "once",
  date: m?.date ?? "",
  until: m?.until ?? "",
  price: priceStateOf(m, today()),
  verification: m?.verification ?? "estimate",
  note: m?.note ?? "",
});

function milestoneInputOf(s: MilestoneState): Omit<MilestoneInput, "goalId"> {
  const amount = amountOrNull(s.amount, s.currency, "the amount of each payment");
  if (amount === null) throw new Error("Enter the amount of each payment.");
  const date = dateOrNull(s.date);
  if (!date) throw new Error("Enter the date of the (first) payment.");
  const priceDate = dateOrNull(s.price.priceDate);
  if (!priceDate) throw new Error("Enter the date the amount is priced at.");
  return { name: s.name, currency: s.currency, amount, frequency: s.frequency, date, until: dateOrNull(s.until), priceBasis: s.price.basis, priceDate, inflation: inflationOf(s.price), verification: s.verification, note: s.note };
}

function MilestoneFields({ doc, state, set, withGoal, testId }: { doc: WorkspaceDocument; state: MilestoneState; set: (patch: Partial<MilestoneState>) => void; withGoal: boolean; testId: string }) {
  return (
    <>
      {withGoal && (
        <div className="field">
          <label>
            Goal
            <select value={state.goalId} onChange={(e) => set({ goalId: e.target.value })} data-testid={`${testId}-goal`}>
              <option value="">Not linked to a goal yet</option>
              {doc.goals.map((g) => (
                <option key={g.id} value={g.id}>{g.name}</option>
              ))}
            </select>
          </label>
        </div>
      )}
      <div className="field">
        <label>
          What it is
          <input value={state.name} maxLength={80} onChange={(e) => set({ name: e.target.value })} data-testid={`${testId}-name`} />
        </label>
      </div>
      <div className="field">
        <label>
          Currency
          <select value={state.currency} onChange={(e) => set({ currency: e.target.value })} data-testid={`${testId}-currency`}>
            {currencyChoices(doc, state.currency).map((c) => (
              <option key={c} value={c}>{c}</option>
            ))}
          </select>
        </label>
      </div>
      <div className="field">
        <label>
          Each payment ({state.currency})
          <input inputMode="decimal" value={state.amount} onChange={(e) => set({ amount: e.target.value })} data-testid={`${testId}-amount`} />
        </label>
      </div>
      <div className="field">
        <label>
          How often
          <select value={state.frequency} onChange={(e) => set({ frequency: e.target.value as MilestoneFrequency })} data-testid={`${testId}-frequency`}>
            <Options labels={MILESTONE_FREQUENCY_LABELS} />
          </select>
        </label>
      </div>
      <div className="field">
        <label>
          {state.frequency === "once" ? "Date" : "First payment"}
          <input type="date" value={state.date} onChange={(e) => set({ date: e.target.value })} data-testid={`${testId}-date`} />
        </label>
      </div>
      {state.frequency !== "once" && (
        <div className="field">
          <label>
            Last payment on or before
            <input type="date" value={state.until} onChange={(e) => set({ until: e.target.value })} data-testid={`${testId}-until`} />
          </label>
        </div>
      )}
      <div className="field">
        <label>
          How sure
          <select value={state.verification} onChange={(e) => set({ verification: e.target.value as Verification })} data-testid={`${testId}-verification`}>
            <Options labels={VERIFICATION_LABELS} />
          </select>
        </label>
      </div>
      <PriceFields value={state.price} onChange={(price) => set({ price })} settings={doc.planning} testId={`${testId}-price`} />
    </>
  );
}

export function MilestoneForm({ doc, milestone, goalId, run, onDone }: { doc: WorkspaceDocument; milestone: Milestone | null; goalId: string; run: Run; onDone: () => void }) {
  const [state, setState] = useState<MilestoneState>(() => milestoneStateOf(doc, milestone, goalId));
  const { error, guard } = useError();
  const set = (patch: Partial<MilestoneState>) => setState((s) => ({ ...s, ...patch }));

  function submit(event: FormEvent) {
    event.preventDefault();
    guard(() => {
      const input: MilestoneInput = { ...milestoneInputOf(state), goalId: state.goalId ? (state.goalId as Id<"goal">) : null };
      const ok = milestone
        ? run("Change milestone", (d, now) => ({ doc: updateMilestone(d, milestone.id, input, now), value: null }), "Saved.")
        : run("Add milestone", (d, now) => ({ doc: addMilestone(d, input, now).doc, value: null }), `Milestone "${state.name.trim()}" added.`);
      if (ok) onDone();
    });
  }

  return (
    <form className="card" onSubmit={submit} noValidate data-testid="milestone-form">
      <FormError error={error} testId="milestone-error" />
      <MilestoneFields doc={doc} state={state} set={set} withGoal testId="milestone" />
      <div className="field">
        <label>
          Note (optional)
          <input value={state.note} maxLength={200} onChange={(e) => set({ note: e.target.value })} />
        </label>
      </div>
      <Buttons save={milestone ? "Save" : "Add milestone"} onCancel={onDone} testId="milestone" />
    </form>
  );
}

// ── Guided: child → goal → milestones in one step ──────────────────────────

export function GuidedPlanForm({ doc, run, onDone }: { doc: WorkspaceDocument; run: Run; onDone: () => void }) {
  const [who, setWho] = useState<string>(doc.children[0]?.id ?? "new");
  const [nickname, setNickname] = useState("");
  const [birthYear, setBirthYear] = useState("");
  const [goal, setGoal] = useState<GoalState>(() => goalStateOf(doc, null, ""));
  const [steps, setSteps] = useState<MilestoneState[]>(() => [milestoneStateOf(doc, null, "")]);
  const { error, guard } = useError();
  const setGoalPatch = (patch: Partial<GoalState>) => setGoal((s) => ({ ...s, ...patch }));

  function submit(event: FormEvent) {
    event.preventDefault();
    guard(() => {
      const year = birthYear.trim() === "" ? null : Number(birthYear);
      if (year !== null && !Number.isInteger(year)) throw new Error("Enter the birth year as four digits, or leave it blank.");
      const child = who === "new" ? { create: { nickname, birthYear: year, beneficiaryId: null, note: "" } } : who === "household" ? null : { existing: who as Id<"child"> };
      const milestones = steps.map((s, i) => {
        try {
          return milestoneInputOf({ ...s, currency: goal.currency });
        } catch (e) {
          throw new Error(`Milestone ${i + 1}: ${e instanceof Error ? e.message : String(e)}`);
        }
      });
      const input = { child, goal: goalInputOf(goal), milestones };
      const ok = run("Plan a goal", (d, now) => ({ doc: createGuidedPlan(d, input, now).doc, value: null }), `Goal "${goal.name.trim()}" planned with ${milestones.length} milestone${milestones.length === 1 ? "" : "s"}.`);
      if (ok) onDone();
    });
  }

  return (
    <form className="card" onSubmit={submit} noValidate data-testid="guided-form">
      <h3>Plan a goal step by step</h3>
      <FormError error={error} testId="guided-error" />
      <fieldset className="field">
        <legend>1. Who is it for?</legend>
        <select value={who} onChange={(e) => setWho(e.target.value)} data-testid="guided-who" aria-label="Who is it for">
          {doc.children.map((c) => (
            <option key={c.id} value={c.id}>{c.nickname}</option>
          ))}
          <option value="new">A new child…</option>
          <option value="household">The household (no child)</option>
        </select>
        {who === "new" && (
          <>
            <div className="field">
              <label>
                Name or nickname
                <input value={nickname} maxLength={80} onChange={(e) => setNickname(e.target.value)} data-testid="guided-child-name" />
              </label>
            </div>
            <div className="field">
              <label>
                Birth year (optional)
                <input className="input-short" inputMode="numeric" value={birthYear} onChange={(e) => setBirthYear(e.target.value)} />
              </label>
            </div>
          </>
        )}
      </fieldset>
      <fieldset className="field">
        <legend>2. The goal</legend>
        <GoalFields doc={doc} state={goal} set={setGoalPatch} withChild={false} hasMilestones={steps.length > 0} />
      </fieldset>
      <fieldset className="field">
        <legend>3. Its milestones (dated costs)</legend>
        {steps.map((s, i) => (
          <div className="card" key={i} data-testid="guided-step">
            <MilestoneFields doc={doc} state={{ ...s, currency: goal.currency }} set={(patch) => setSteps((all) => all.map((x, j) => (j === i ? { ...x, ...patch } : x)))} withGoal={false} testId={`guided-step-${i}`} />
            <button type="button" className="button button-secondary" onClick={() => setSteps((all) => all.filter((_, j) => j !== i))} data-testid={`guided-step-${i}-remove`}>Remove this milestone</button>
          </div>
        ))}
        <button type="button" className="button button-secondary" onClick={() => setSteps((all) => [...all, milestoneStateOf(doc, null, "")])} data-testid="guided-add-step">Add another milestone</button>
      </fieldset>
      <Buttons save="Save the plan" onCancel={onDone} testId="guided" />
    </form>
  );
}

