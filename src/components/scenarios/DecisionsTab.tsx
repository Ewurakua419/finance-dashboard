"use client";

import { useState, type FormEvent } from "react";
import { PLAN_FREQUENCY_LABELS } from "@/lib/planning";
import { addDecision, DECISION_LABELS, removeDecision, removePlanSnapshot, updateDecision, type DecisionInput } from "@/lib/scenarios";
import type { Decision, DecisionOutcome, PlanSnapshot, WorkspaceDocument } from "@/lib/workspace/schema";
import type { OpenSnapshot } from "@/components/categories/common";
import { formatDate, plural } from "@/components/common/format";
import { dateOrNull, Feedback, fmt, Options, today, useRun, type Run } from "@/components/plans/common";
import { isReviewDue } from "./working";

function DecisionForm({ doc, decision, run, onDone }: { doc: WorkspaceDocument; decision: Decision | null; run: Run; onDone: () => void }) {
  const [date, setDate] = useState<string>(decision?.date ?? today());
  const [title, setTitle] = useState(decision?.title ?? "");
  const [options, setOptions] = useState<readonly string[]>(decision?.options ?? []);
  const [outcome, setOutcome] = useState<DecisionOutcome>(decision?.decision ?? "chosen");
  const [choice, setChoice] = useState(decision?.choice ?? "");
  const [text, setText] = useState({ reason: decision?.reason ?? "", uncertainties: decision?.uncertainties ?? "", action: decision?.action ?? "", result: decision?.result ?? "" });
  const [reviewDate, setReviewDate] = useState<string>(decision?.reviewDate ?? "");
  const [error, setError] = useState<string | null>(null);
  const choices = [...new Set(["Keep my plan as it is", ...doc.scenarios.filter((s) => s.status === "active" || s.adoptedAt).map((s) => s.name), ...options])];

  function submit(event: FormEvent) {
    event.preventDefault();
    const on = dateOrNull(date);
    if (!on) return setError("Enter the date of the decision.");
    if (reviewDate && !dateOrNull(reviewDate)) return setError("Enter the review date in full, or leave it blank.");
    const input: DecisionInput = { date: on, title, options, decision: outcome, choice: choice || null, ...text, reviewDate: dateOrNull(reviewDate) };
    const ok = decision
      ? run("Change decision", (d, now) => ({ doc: updateDecision(d, decision.id, input, now), value: null }), "Saved.")
      : run("Record decision", (d, now) => ({ doc: addDecision(d, input, now).doc, value: null }), "Decision recorded.");
    if (ok) onDone();
  }

  const area = (key: keyof typeof text, label: string) => (
    <div className="field">
      <label>
        {label}
        <textarea rows={2} maxLength={500} value={text[key]} onChange={(e) => setText((t) => ({ ...t, [key]: e.target.value }))} data-testid={`decision-${key}`} />
      </label>
    </div>
  );

  return (
    <form className="card" onSubmit={submit} noValidate data-testid="decision-form">
      {error && <p className="form-error" role="alert">{error}</p>}
      <div className="field">
        <label>
          What it&apos;s about
          <input value={title} maxLength={80} onChange={(e) => setTitle(e.target.value)} data-testid="decision-title" />
        </label>
      </div>
      <div className="field">
        <label>
          Date
          <input type="date" value={date} onChange={(e) => setDate(e.target.value)} data-testid="decision-date" />
        </label>
      </div>
      <fieldset className="field">
        <legend>What you compared</legend>
        <div className="radio-row radio-column">
          {choices.map((c) => (
            <label className="radio" key={c}>
              <input type="checkbox" checked={options.includes(c)} onChange={() => setOptions(options.includes(c) ? options.filter((o) => o !== c) : [...options, c])} data-testid="decision-option" /> {c}
            </label>
          ))}
        </div>
      </fieldset>
      <div className="field">
        <label>
          What you decided
          <select value={outcome} onChange={(e) => setOutcome(e.target.value as DecisionOutcome)} data-testid="decision-outcome">
            <Options labels={DECISION_LABELS} />
          </select>
        </label>
      </div>
      {(outcome === "chosen" || outcome === "adopted") && options.length > 1 && (
        <div className="field">
          <label>
            Which one
            <select value={options.includes(choice) ? choice : ""} onChange={(e) => setChoice(e.target.value)} data-testid="decision-choice">
              <option value="">Choose…</option>
              {options.map((o) => <option key={o} value={o}>{o}</option>)}
            </select>
          </label>
        </div>
      )}
      {area("reason", "Why (optional)")}
      {area("uncertainties", "What you're not sure of (optional)")}
      {area("action", "What you'll do next (optional)")}
      <div className="field">
        <label>
          Look at it again on (optional)
          <input type="date" value={reviewDate} onChange={(e) => setReviewDate(e.target.value)} data-testid="decision-review" />
        </label>
      </div>
      {decision && area("result", "What happened in the end (optional)")}
      <div className="button-row">
        <button type="submit" className="button" data-testid="decision-save">{decision ? "Save" : "Record it"}</button>
        <button type="button" className="button button-secondary" onClick={onDone}>Cancel</button>
      </div>
    </form>
  );
}

function DecisionCard({ doc, decision: d, run }: { doc: WorkspaceDocument; decision: Decision; run: Run }) {
  const [editing, setEditing] = useState(false);
  if (editing) return <DecisionForm doc={doc} decision={d} run={run} onDone={() => setEditing(false)} />;
  const facts: readonly (readonly [string, string])[] = [
    ["Decided", d.choice === null ? DECISION_LABELS[d.decision] : `${DECISION_LABELS[d.decision]}: ${d.choice}`],
    ["Compared", d.options.join("; ")],
    ["Why", d.reason],
    ["Not sure of", d.uncertainties],
    ["Next step", d.action],
    ["Look again on", formatDate(d.reviewDate)],
    ["What happened", d.result],
  ];
  return (
    <article className="card" data-testid="decision-card">
      <h4>{d.title} {isReviewDue(d) && <span className="badge badge-warn" data-testid="decision-due">Time to look again</span>}</h4>
      <p className="field-note">{formatDate(d.date)}</p>
      <dl className="facts">
        {facts.filter(([, v]) => v !== "").map(([k, v]) => (
          <div key={k}>
            <dt>{k}</dt>
            <dd>{v}</dd>
          </div>
        ))}
      </dl>
      <div className="button-row">
        <button type="button" className="button button-secondary" onClick={() => setEditing(true)} data-testid="decision-edit">{isReviewDue(d) ? "Add what happened" : "Edit"}</button>
        <button
          type="button"
          className="button button-secondary"
          onClick={() => {
            if (window.confirm(`Remove the decision "${d.title}"? You can undo this.`)) run("Remove decision", (x, now) => ({ doc: removeDecision(x, d.id, now), value: null }), "Removed.");
          }}
          data-testid="decision-remove"
        >
          Remove
        </button>
      </div>
    </article>
  );
}

function EarlierPlan({ snapshot: s, run }: { snapshot: PlanSnapshot; run: Run }) {
  const p = s.planning;
  return (
    <details data-testid="plan-snapshot">
      <summary>{formatDate(s.takenAt.slice(0, 10))}: {s.reason}</summary>
      <ul className="comments-list">
        <li>Household inflation: {p.inflationRate === null ? "not set" : `${p.inflationRate}% a year`}{p.inflationPeriods.map((x) => `, ${x.rate}% from ${formatDate(x.from)}`).join("")}</li>
        {s.goals.map((g) => {
          const costs = s.milestones.filter((m) => m.goalId === g.id);
          return (
            <li key={g.id}>
              Goal &quot;{g.name}&quot;
              {costs.length > 0 ? `: ${costs.map((m) => `${m.name} ${fmt(m.amount, m.currency)} from ${formatDate(m.date)}`).join("; ")}` : g.target !== null ? `: ${fmt(g.target, g.currency)}${g.targetDate ? ` by ${formatDate(g.targetDate)}` : ""}` : ""}
              {g.monthlySaving !== null && `. Saving ${fmt(g.monthlySaving, g.currency)} a month`}
            </li>
          );
        })}
        {s.plannedItems.map((x) => (
          <li key={x.id}>Planned {x.direction === "in" ? "income" : "cost"} &quot;{x.name}&quot;: {fmt(x.amount, x.currency)}, {PLAN_FREQUENCY_LABELS[x.frequency].toLowerCase()}, from {formatDate(x.start)}{x.end && ` to ${formatDate(x.end)}`}</li>
        ))}
        {s.earmarks.filter((e) => e.status === "active").map((e) => <li key={e.id}>Set aside for &quot;{e.purpose}&quot;: {fmt(e.amount, e.currency)}</li>)}
      </ul>
      <button
        type="button"
        className="button button-secondary"
        onClick={() => {
          if (window.confirm("Remove this copy of an earlier plan? Your current plan stays. You can undo this.")) run("Remove earlier plan", (d, now) => ({ doc: removePlanSnapshot(d, s.id, now), value: null }), "Removed.");
        }}
        data-testid="snapshot-remove"
      >
        Remove this copy
      </button>
    </details>
  );
}

/** §12: a short record of each decision, and the plans kept from before a scenario was adopted. */
export function DecisionsTab({ session }: { session: OpenSnapshot }) {
  const doc = session.document;
  const { run, message, error } = useRun();
  const [adding, setAdding] = useState(false);
  const due = doc.decisions.filter(isReviewDue).length;
  const decisions = [...doc.decisions].sort((a, b) => Number(isReviewDue(b)) - Number(isReviewDue(a)) || (a.date < b.date ? 1 : -1));
  const snapshots = [...doc.planSnapshots].reverse();
  return (
    <section aria-labelledby="decisions-heading">
      <h2 id="decisions-heading">Decisions</h2>
      <p className="field-note">Keep a short note of what you decided and why, and come back to it later to see how it turned out.</p>
      <Feedback message={message} error={error} testId="decisions" />
      {due > 0 && <p className="callout" data-testid="decisions-due">{plural(due, "decision")} to look at again.</p>}
      {adding ? <DecisionForm doc={doc} decision={null} run={run} onDone={() => setAdding(false)} /> : <button type="button" className="button" onClick={() => setAdding(true)} data-testid="decision-add">Record a decision</button>}
      {decisions.length === 0 ? <p className="muted" data-testid="decisions-empty">None recorded yet.</p> : decisions.map((d) => <DecisionCard key={d.id} doc={doc} decision={d} run={run} />)}

      <h3>Earlier plans</h3>
      <p className="field-note">When a scenario updates your plan, the plan as it was is kept here to look back on.</p>
      {snapshots.length === 0 ? <p className="muted" data-testid="snapshots-empty">None yet.</p> : snapshots.map((s) => <EarlierPlan key={s.id} snapshot={s} run={run} />)}
    </section>
  );
}
