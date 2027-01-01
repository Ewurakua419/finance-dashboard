"use client";

import { useMemo, useState, type FormEvent } from "react";
import { localToday } from "@/lib/dates";
import { addEarmark } from "@/lib/holdings";
import type { Id } from "@/lib/ids";
import {
  childDependents,
  describeInflation,
  GOAL_KIND_LABELS,
  GOAL_STATUS_LABELS,
  goalDependents,
  MILESTONE_FREQUENCY_LABELS,
  planOverview,
  planTree,
  removeChild,
  removeGoal,
  removeMilestone,
  setAllocation,
  setGoalStatus,
  unallocated,
  VERIFICATION_LABELS,
  type FundingTotals,
  type GoalFunding,
  type GoalPayment,
} from "@/lib/planning";
import type { Child, Goal, GoalKind, GoalStatus, Milestone, WorkspaceDocument } from "@/lib/workspace/schema";
import type { OpenSnapshot } from "@/components/categories/common";
import { Fold } from "@/components/common/Fold";
import { formatDate, plural } from "@/components/common/format";
import { ChildForm, GoalForm, GuidedPlanForm, MilestoneForm } from "./GoalForms";
import { amountOrNull, Feedback, fmt, today, useRun, type Run } from "./common";

type Editing =
  | { kind: "child"; child: Child | null }
  | { kind: "goal"; goal: Goal | null; childId: string }
  | { kind: "milestone"; milestone: Milestone | null; goalId: string }
  | { kind: "guided" }
  | null;

function Totals({ totals, currency, testId, education }: { totals: FundingTotals; currency: string; testId: string; education?: boolean }) {
  return (
    <div className="totals-grid" data-testid={testId}>
      <div className="total-tile">
        <span className="muted">{education ? "Education funds still needed" : "Still needed"}</span>
        <strong className="num" data-testid={`${testId}-still-needed`}>{fmt(totals.stillNeeded, currency)}</strong>
        <span className="field-note">{fmt(totals.stillNeededToday, currency)} in today&apos;s money</span>
      </div>
      <div className="total-tile">
        <span className="muted">Total cost</span>
        <strong className="num" data-testid={`${testId}-cost`}>{fmt(totals.totalCost, currency)}</strong>
        <span className="field-note">{fmt(totals.totalCostToday, currency)} in today&apos;s money</span>
      </div>
      <div className="total-tile">
        <span className="muted">Set aside for them</span>
        <strong className="num" data-testid={`${testId}-saved`}>{fmt(totals.saved, currency)}</strong>
      </div>
      <div className="total-tile">
        <span className="muted">Planned saving to come</span>
        <strong className="num" data-testid={`${testId}-planned`}>{fmt(totals.plannedSaving, currency)}</strong>
      </div>
      {totals.missingFx > 0 && <p className="field-note">{plural(totals.missingFx, "goal")} left out: no exchange rate to {currency}.</p>}
    </div>
  );
}

function milestoneWhen(m: Milestone): string {
  return m.frequency === "once" ? formatDate(m.date) : `${MILESTONE_FREQUENCY_LABELS[m.frequency]}, ${formatDate(m.date)} to ${formatDate(m.until)}`;
}

function Payments({ payments, currency }: { payments: readonly GoalPayment[]; currency: string }) {
  if (payments.length === 0) return <p className="muted">No payments from today on.</p>;
  return (
    <div className="table-wrap">
      <table className="table table-compact" data-testid="goal-payments">
        <thead>
          <tr>
            <th scope="col">Date</th>
            <th scope="col">Payment</th>
            <th scope="col" className="num">Amount</th>
            <th scope="col" className="num">Funds before</th>
            <th scope="col" className="num">Covered</th>
            <th scope="col" className="num">Still needed</th>
          </tr>
        </thead>
        <tbody>
          {payments.map((p, i) => (
            <tr key={`${p.date}-${i}`} data-testid="goal-payment" data-uncovered={p.uncovered > 0 ? "yes" : "no"}>
              <td>{formatDate(p.date)}</td>
              <td>
                {p.name}{" "}
                {p.verification === "estimate" && <span className="badge">Estimate</span>}
              </td>
              <td className="num">{fmt(p.amount, currency)}</td>
              <td className="num">{fmt(p.fundsBefore, currency)}</td>
              <td className="num">{fmt(p.covered, currency)}</td>
              <td className="num">{p.uncovered > 0 ? fmt(p.uncovered, currency) : "—"}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Money set aside allocated to this goal, and a way to set more aside for it. */
function Allocations({ doc, goal, run }: { doc: WorkspaceDocument; goal: Goal; run: Run }) {
  const active = doc.earmarks.filter((e) => e.status === "active");
  const [earmarkId, setEarmarkId] = useState<string>("");
  const [amount, setAmount] = useState("");
  const [newAmount, setNewAmount] = useState("");
  const [error, setError] = useState<string | null>(null);
  const mine = doc.allocations.filter((a) => a.goalId === goal.id);
  const chosen = doc.earmarks.find((e) => e.id === earmarkId);

  function allocate(event: FormEvent) {
    event.preventDefault();
    try {
      if (!chosen) throw new Error("Choose the money set aside.");
      const minor = amountOrNull(amount, chosen.currency, "the amount") ?? 0;
      if (run("Allocate money set aside", (d, now) => ({ doc: setAllocation(d, chosen.id, goal.id, minor, now), value: null }), minor === 0 ? "Allocation removed." : `${fmt(minor, chosen.currency)} of "${chosen.purpose}" allocated to ${goal.name}.`)) {
        setAmount("");
        setError(null);
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }

  function setAside(event: FormEvent) {
    event.preventDefault();
    try {
      const minor = amountOrNull(newAmount, goal.currency, "the amount to set aside");
      if (minor === null) throw new Error("Enter the amount to set aside.");
      const ok = run(
        "Set money aside for a goal",
        (d, now) => {
          const e = addEarmark(d, { accountId: null, currency: goal.currency, amount: minor, purpose: goal.name, kind: "goal", from: localToday(now), until: null }, now);
          return { doc: setAllocation(e.doc, e.earmark.id, goal.id, minor, now), value: null };
        },
        `${fmt(minor, goal.currency)} set aside for ${goal.name}. It now comes off uncommitted cash in Assets & debts.`,
      );
      if (ok) {
        setNewAmount("");
        setError(null);
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }

  return (
    <div data-testid="goal-allocations">
      {error && <p className="form-error" role="alert" data-testid="allocation-error">{error}</p>}
      {mine.length === 0 ? (
        <p className="muted">None yet.</p>
      ) : (
        <ul className="comments-list">
          {mine.map((a) => {
            const e = doc.earmarks.find((x) => x.id === a.earmarkId);
            if (!e) return null;
            return (
              <li key={a.id} data-testid="allocation">
                {fmt(a.amount, e.currency)} of &ldquo;{e.purpose}&rdquo; ({fmt(e.amount, e.currency)} set aside)
                {e.status !== "active" && <span className="badge">Not counted: {e.status === "released" ? "released" : "used"}</span>}{" "}
                <button type="button" className="button button-secondary" onClick={() => run("Remove allocation", (d, now) => ({ doc: setAllocation(d, e.id, goal.id, 0, now), value: null }), "Allocation removed. The money stays set aside.")} data-testid="allocation-remove">
                  Remove
                </button>
              </li>
            );
          })}
        </ul>
      )}
      {active.length > 0 && (
        <form className="toolbar" onSubmit={allocate} noValidate>
          <label className="inline-select">
            From{" "}
            <select value={earmarkId} onChange={(e) => setEarmarkId(e.target.value)} data-testid="allocation-earmark">
              <option value="">Choose money set aside…</option>
              {active.map((e) => (
                <option key={e.id} value={e.id}>
                  {e.purpose}: {fmt(unallocated(doc, e.id, goal.id), e.currency)} free of {fmt(e.amount, e.currency)}
                </option>
              ))}
            </select>
          </label>
          <label className="inline-select">
            Amount <input className="input-short" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} data-testid="allocation-amount" />
          </label>
          <button type="submit" className="button button-secondary" data-testid="allocation-save">Allocate</button>
        </form>
      )}
      <form className="toolbar" onSubmit={setAside} noValidate>
        <label className="inline-select">
          Set new money aside ({goal.currency}) <input className="input-short" inputMode="decimal" value={newAmount} onChange={(e) => setNewAmount(e.target.value)} data-testid="goal-set-aside-amount" />
        </label>
        <button type="submit" className="button button-secondary" data-testid="goal-set-aside">Set money aside for this goal</button>
      </form>
    </div>
  );
}

function GoalCard({ doc, funding, run, edit }: { doc: WorkspaceDocument; funding: GoalFunding; run: Run; edit: (e: Editing) => void }) {
  const goal = funding.goal;
  const c = funding.currency;
  const milestones = doc.milestones.filter((m) => m.goalId === goal.id).sort((a, b) => (a.date < b.date ? -1 : 1));
  function remove() {
    const deps = goalDependents(doc, goal.id);
    const parts = [deps.milestones.length ? `its ${plural(deps.milestones.length, "milestone")} will be kept, not linked to a goal` : null, deps.allocations.length ? `${plural(deps.allocations.length, "allocation")} of money set aside will end (the money stays set aside)` : null].filter(Boolean);
    if (!window.confirm(`Remove the goal "${goal.name}"?${parts.length ? ` ${parts.join("; ")}.` : ""} You can undo this.`)) return;
    run("Remove goal", (d, now) => ({ doc: removeGoal(d, goal.id, now), value: null }), "Goal removed. Use Undo to bring it back.");
  }
  function status(next: GoalStatus) {
    run("Change goal status", (d, now) => ({ doc: setGoalStatus(d, goal.id, next, now), value: null }), `Marked ${GOAL_STATUS_LABELS[next].toLowerCase()}.`);
  }
  return (
    <article className="card" data-testid="goal-card" data-goal={goal.name} data-status={goal.status}>
      <h4>
        {goal.name} <span className="badge">{GOAL_KIND_LABELS[goal.kind]}</span>
        {goal.status !== "active" && <span className="badge">{GOAL_STATUS_LABELS[goal.status]}</span>}
      </h4>
      <dl className="facts">
        <div>
          <dt>Total cost</dt>
          <dd className="num" data-testid="goal-cost">{funding.costFrom === "none" ? "—" : fmt(funding.totalCost, c)}</dd>
        </div>
        <div>
          <dt>In today&apos;s money</dt>
          <dd className="num">{funding.costFrom === "none" ? "—" : fmt(funding.totalCostToday, c)}</dd>
        </div>
        <div>
          <dt>Set aside</dt>
          <dd className="num" data-testid="goal-saved">{fmt(funding.saved, c)}</dd>
        </div>
        <div>
          <dt>Planned saving</dt>
          <dd>{funding.planned.monthly > 0 ? `${fmt(funding.planned.monthly, c)} a month (${fmt(funding.planned.total, c)} in all)` : "None"}</dd>
        </div>
        {funding.growth > 0 && (
          <div>
            <dt>Assumed growth</dt>
            <dd className="num">{fmt(funding.growth, c)} at {goal.assumedReturn}% a year</dd>
          </div>
        )}
        <div>
          <dt>{goal.kind === "education" ? "Education funds still needed" : "Still needed"}</dt>
          <dd className="num" data-testid="goal-still-needed">
            {funding.costFrom === "none" ? "—" : funding.stillNeeded > 0 ? `${fmt(funding.stillNeeded, c)} (first short ${formatDate(funding.firstUncovered)})` : !funding.fullyFunded ? "Can't confirm: part of it has no exchange rate" : funding.payments.length === 0 ? "Nothing left to pay" : "Fully funded on these assumptions"}
          </dd>
        </div>
        {funding.costFrom === "target" && (
          <div>
            <dt>Inflation</dt>
            <dd>{describeInflation(goal.inflation, doc.planning, goal.priceBasis)}</dd>
          </div>
        )}
      </dl>
      {funding.notes.map((n) => (
        <p className="callout" key={n} data-testid="goal-note">{n}</p>
      ))}
      <div className="button-row">
        <button type="button" className="button button-secondary" onClick={() => edit({ kind: "goal", goal, childId: goal.childId ?? "" })} data-testid="goal-edit">Edit</button>
        <button type="button" className="button button-secondary" onClick={() => edit({ kind: "milestone", milestone: null, goalId: goal.id })} data-testid="goal-add-milestone">Add milestone</button>
        {goal.status === "active" ? (
          <>
            <button type="button" className="button button-secondary" onClick={() => status("achieved")} data-testid="goal-achieved">Achieved</button>
            <button type="button" className="button button-secondary" onClick={() => status("archived")} data-testid="goal-archive">Archive</button>
          </>
        ) : (
          <button type="button" className="button button-secondary" onClick={() => status("active")} data-testid="goal-reactivate">Make active again</button>
        )}
        <button type="button" className="button button-secondary" onClick={remove} data-testid="goal-remove">Remove</button>
      </div>
      {milestones.length > 0 && (
        <Fold level={5} title="Milestones" testId="milestones-fold" summary={plural(milestones.length, "dated cost")}>
          <MilestoneTable doc={doc} milestones={milestones} run={run} edit={edit} />
        </Fold>
      )}
      <Fold level={5} title="Payments and how they're funded" testId="payments-fold" summary={plural(funding.payments.length, "payment")}>
        <Payments payments={funding.payments} currency={c} />
      </Fold>
      <Fold level={5} title="Money set aside for this goal" testId="allocations-fold" summary={funding.saved > 0 ? fmt(funding.saved, c) : "None yet"}>
        <Allocations doc={doc} goal={goal} run={run} />
      </Fold>
    </article>
  );
}

function MilestoneTable({ doc, milestones, run, edit }: { doc: WorkspaceDocument; milestones: readonly Milestone[]; run: Run; edit: (e: Editing) => void }) {
  return (
    <div className="table-wrap">
      <table className="table table-compact" data-testid="milestones-table">
        <thead>
          <tr>
            <th scope="col">Milestone</th>
            <th scope="col">When</th>
            <th scope="col" className="num">Each payment</th>
            <th scope="col">Prices</th>
            <th scope="col">Actions</th>
          </tr>
        </thead>
        <tbody>
          {milestones.map((m) => (
            <tr key={m.id} data-testid="milestone-row">
              <th scope="row">
                {m.name}
                <div className="field-note">{VERIFICATION_LABELS[m.verification]}</div>
              </th>
              <td>{milestoneWhen(m)}</td>
              <td className="num">{fmt(m.amount, m.currency)}</td>
              <td>{describeInflation(m.inflation, doc.planning, m.priceBasis)}</td>
              <td>
                <div className="button-row">
                  <button type="button" className="button button-secondary" onClick={() => edit({ kind: "milestone", milestone: m, goalId: m.goalId ?? "" })} data-testid="milestone-edit">Edit</button>
                  <button
                    type="button"
                    className="button button-secondary"
                    onClick={() => {
                      if (window.confirm(`Remove the milestone "${m.name}"? You can undo this.`)) run("Remove milestone", (d, now) => ({ doc: removeMilestone(d, m.id, now), value: null }), "Milestone removed.");
                    }}
                    data-testid="milestone-remove"
                  >
                    Remove
                  </button>
                </div>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** §11.6: children, goals and milestones, how they're funded, and what's still needed. */
export function GoalsTab({ session }: { session: OpenSnapshot }) {
  const doc = session.document;
  const { run, message, error } = useRun();
  const [editing, setEditing] = useState<Editing>(null);
  const [who, setWho] = useState<string>("all");
  const [kind, setKind] = useState<GoalKind | "">("");
  const [showAll, setShowAll] = useState(false);
  const overview = useMemo(() => planOverview(doc, today()), [doc]);
  const tree = useMemo(() => planTree(doc), [doc]);
  const c = overview.currency;
  const visible = (g: Goal) => (showAll || g.status === "active") && (kind === "" || g.kind === kind);
  const card = (g: Goal) => {
    const f = overview.funding.get(g.id);
    return f ? <GoalCard key={g.id} doc={doc} funding={f} run={run} edit={setEditing} /> : null;
  };
  const done = () => setEditing(null);
  const empty = doc.children.length + doc.goals.length + doc.milestones.length === 0;

  function removeChildAsked(child: Child) {
    const goals = childDependents(doc, child.id);
    if (!window.confirm(`Remove ${child.nickname}?${goals.length ? ` Their ${plural(goals.length, "goal")} will be kept as household goals.` : ""} You can undo this.`)) return;
    run("Remove child", (d, now) => ({ doc: removeChild(d, child.id as Id<"child">, now), value: null }), `${child.nickname} removed.`);
  }

  return (
    <section aria-labelledby="goals-heading">
      <h2 id="goals-heading">Children and goals</h2>
      <p className="field-note">
        A child can have many goals and a goal many milestones (its dated costs). Money you set aside counts towards a goal only when you allocate it, so a
        shared pot is never counted twice. Nothing is filled in for you: every amount, date and rate is yours.
      </p>
      <Feedback message={message} error={error} testId="goals" />
      {!empty && (
        <>
          <Totals totals={overview.education} currency={c} testId="goals-education" education />
          <details>
            <summary>All active goals together</summary>
            <Totals totals={overview.total} currency={c} testId="goals-total" />
          </details>
        </>
      )}
      <div className="button-row">
        <button type="button" className="button" onClick={() => setEditing({ kind: "guided" })} data-testid="plan-guided">Plan a goal step by step</button>
        <button type="button" className="button button-secondary" onClick={() => setEditing({ kind: "child", child: null })} data-testid="add-child">Add child</button>
        <button type="button" className="button button-secondary" onClick={() => setEditing({ kind: "goal", goal: null, childId: "" })} data-testid="add-goal">Add goal</button>
        <button type="button" className="button button-secondary" onClick={() => setEditing({ kind: "milestone", milestone: null, goalId: "" })} data-testid="add-milestone">Add milestone</button>
      </div>
      {editing?.kind === "guided" && <GuidedPlanForm doc={doc} run={run} onDone={done} />}
      {editing?.kind === "child" && <ChildForm key={editing.child?.id ?? "new"} doc={doc} child={editing.child} run={run} onDone={done} />}
      {editing?.kind === "goal" && <GoalForm key={editing.goal?.id ?? `new-${editing.childId}`} doc={doc} goal={editing.goal} childId={editing.childId} run={run} onDone={done} />}
      {editing?.kind === "milestone" && <MilestoneForm key={editing.milestone?.id ?? `new-${editing.goalId}`} doc={doc} milestone={editing.milestone} goalId={editing.goalId} run={run} onDone={done} />}

      {empty ? (
        <p className="muted" data-testid="goals-empty">No children or goals yet. Start with &ldquo;Plan a goal step by step&rdquo;.</p>
      ) : (
        <>
          <div className="toolbar" data-testid="goals-filters">
            <label className="inline-select">
              Show{" "}
              <select value={who} onChange={(e) => setWho(e.target.value)} data-testid="goals-filter-who">
                <option value="all">Everyone</option>
                {doc.children.map((ch) => (
                  <option key={ch.id} value={ch.id}>{ch.nickname}</option>
                ))}
                <option value="household">Household goals</option>
              </select>
            </label>
            <label className="inline-select">
              Kind{" "}
              <select value={kind} onChange={(e) => setKind(e.target.value as GoalKind | "")} data-testid="goals-filter-kind">
                <option value="">All kinds</option>
                {(Object.entries(GOAL_KIND_LABELS) as [GoalKind, string][]).map(([k, l]) => (
                  <option key={k} value={k}>{l}</option>
                ))}
              </select>
            </label>
            <label className="checkbox">
              <input type="checkbox" checked={showAll} onChange={(e) => setShowAll(e.target.checked)} data-testid="goals-show-all" /> Include achieved and archived
            </label>
          </div>

          {tree.children
            .filter((n) => who === "all" || who === n.child.id)
            .map((n) => {
              const totals = overview.byChild.find((b) => b.child.id === n.child.id)?.totals;
              const beneficiary = n.child.beneficiaryId ? doc.beneficiaries.find((b) => b.id === n.child.beneficiaryId) : undefined;
              return (
                <section key={n.child.id} className="card" data-testid="child-section" data-child={n.child.nickname}>
                  <h3>
                    {n.child.nickname}
                    {n.child.birthYear !== null && <span className="muted"> · born {n.child.birthYear}</span>}
                  </h3>
                  {beneficiary && <p className="field-note">The same person as &ldquo;{beneficiary.nickname}&rdquo; in Giving &amp; support.</p>}
                  {totals && totals.goals > 0 && (
                    <p className="stat-line" data-testid="child-still-needed">
                      Still needed for {n.child.nickname}: <strong className="num">{fmt(totals.stillNeeded, c)}</strong> of {fmt(totals.totalCost, c)} ({fmt(totals.saved, c)} set aside)
                    </p>
                  )}
                  <div className="button-row">
                    <button type="button" className="button button-secondary" onClick={() => setEditing({ kind: "goal", goal: null, childId: n.child.id })} data-testid="child-add-goal">Add goal for {n.child.nickname}</button>
                    <button type="button" className="button button-secondary" onClick={() => setEditing({ kind: "child", child: n.child })} data-testid="child-edit">Edit</button>
                    <button type="button" className="button button-secondary" onClick={() => removeChildAsked(n.child)} data-testid="child-remove">Remove</button>
                  </div>
                  {n.goals.filter((g) => visible(g.goal)).map((g) => card(g.goal))}
                  {n.goals.length === 0 && <p className="muted">No goals yet.</p>}
                </section>
              );
            })}

          {(who === "all" || who === "household") && tree.household.length > 0 && (
            <section className="card" data-testid="household-section">
              <h3>Household goals</h3>
              {overview.household.totals.goals > 0 && (
                <p className="stat-line">
                  Still needed: <strong className="num">{fmt(overview.household.totals.stillNeeded, c)}</strong> of {fmt(overview.household.totals.totalCost, c)}
                </p>
              )}
              {tree.household.filter((g) => visible(g.goal)).map((g) => card(g.goal))}
            </section>
          )}

          {who === "all" && tree.unlinked.length > 0 && (
            <section className="card" data-testid="unlinked-section">
              <Fold title="Milestones not linked to a goal" testId="unlinked-fold" summary={plural(tree.unlinked.length, "dated cost")}>
                <MilestoneTable doc={doc} milestones={tree.unlinked} run={run} edit={setEditing} />
              </Fold>
              <p className="field-note">Nothing is set aside for these, so the forward cash flow counts each payment in full. Edit one to link it to a goal.</p>
            </section>
          )}
        </>
      )}
    </section>
  );
}

