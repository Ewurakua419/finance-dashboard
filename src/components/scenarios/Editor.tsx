"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { formatMonthLabel, type LocalDate } from "@/lib/dates";
import { describeChange, evaluateScenario, MEASURE_LABELS, outcomeRows, saveScenario, type ScenarioContext } from "@/lib/scenarios";
import type { Scenario, ScenarioChange, ScenarioChangeKind, WorkspaceDocument } from "@/lib/workspace/schema";
import { formatDate, plural } from "@/components/common/format";
import { fmt, today, type Run } from "@/components/plans/common";
import { ChangeForm } from "./ChangeForm";
import { ResultsTable } from "./ResultsTable";
import { SurplusForm } from "./SurplusForm";
import { isDirty, openSaved, signedMoney, type Draft, type Working } from "./working";

export type Starting = ScenarioChangeKind | "surplus" | null;

const plusMinus = (n: number, currency: string) => (n === 0 ? "No change" : signedMoney(n, currency));

/** The scenario being worked on: its changes, and the results next to the plan as they change. */
export function Editor({ doc, ctx, working, setWorking, starting, focus, run }: { doc: WorkspaceDocument; ctx: ScenarioContext; working: Working; setWorking: (w: Working | null) => void; starting: Starting; focus: boolean; run: Run }) {
  const { draft } = working;
  const heading = useRef<HTMLHeadingElement>(null);
  // Opened from a button that can be far down the page: bring the editor into view.
  useEffect(() => {
    if (focus) heading.current?.focus();
  }, [focus]);
  const [adding, setAdding] = useState<Starting>(starting);
  const [editing, setEditing] = useState<number | null>(null);
  const saved = working.id === null ? undefined : doc.scenarios.find((s) => s.id === working.id);
  const result = useMemo(() => evaluateScenario(doc, draft.changes, ctx), [doc, draft.changes, ctx]);
  const c = ctx.basis.currency;
  const dirty = isDirty(working);
  const set = (patch: Partial<Draft>) => setWorking({ ...working, draft: { ...draft, ...patch } });
  const surplus = Math.round((ctx.planOutcome.totalIn - ctx.planOutcome.totalOut) / ctx.planOutcome.closings.length);

  function replace(index: number, change: ScenarioChange | null) {
    set({ changes: draft.changes.flatMap((x, i) => (i === index ? (change ? [change] : []) : [x])) });
    setEditing(null);
  }

  function save(asNew: boolean) {
    let scenario: Scenario | null = null;
    const ok = run(
      asNew || !saved ? "Save scenario" : "Save scenario version",
      (d, now) => {
        const r = saveScenario(d, { ...draft, id: asNew || !saved ? null : saved.id }, today(), now, d === doc ? ctx : undefined);
        scenario = r.scenario;
        return { doc: r.doc, value: null };
      },
      asNew || !saved ? `"${draft.name.trim()}" saved. Your plan hasn't changed.` : `"${draft.name.trim()}" saved as a new version. The earlier one is kept.`,
    );
    if (ok && scenario) setWorking(openSaved(scenario));
  }

  return (
    <article className="card" aria-labelledby="editor-heading" data-testid="scenario-editor">
      <h3 id="editor-heading" ref={heading} tabIndex={-1}>{saved ? saved.name : "New scenario"}</h3>
      {dirty && <p className="field-note" role="status" data-testid="scenario-dirty">Not saved yet. Leaving this page or locking the workspace loses these edits.</p>}
      <div className="field">
        <label>
          Name
          <input value={draft.name} maxLength={80} onChange={(e) => set({ name: e.target.value })} data-testid="scenario-name" />
        </label>
      </div>

      <h4>What changes</h4>
      {draft.packs.length > 0 && <p className="field-note" data-testid="scenario-packs">Started from {draft.packs.map((p) => `${p.name}, version ${p.version}`).join("; ")}.</p>}
      {draft.changes.length === 0 ? (
        <p className="muted" data-testid="scenario-empty">Nothing yet, so this is the same as your plan.</p>
      ) : (
        <div className="table-wrap">
          <table className="table" data-testid="scenario-changes">
            <thead>
              <tr>
                <th scope="col">Change</th>
                <th scope="col" className="num">Effect on cash at the end</th>
                <th scope="col">Other effects</th>
                <th scope="col">Actions</th>
              </tr>
            </thead>
            <tbody>
              {draft.changes.map((change, i) => {
                const effect = result.effects[i];
                const issue = result.issues.find((x) => x.index === i);
                const others = effect
                  ? [
                      effect.goalsStillNeeded === 0 ? null : ["Goal costs still needed", plusMinus(effect.goalsStillNeeded, c)] as const,
                      effect.loanInterest === null || effect.loanInterest === 0 ? null : ["Loan interest", plusMinus(effect.loanInterest, c)] as const,
                      effect.invested === 0 ? null : ["Money invested", plusMinus(effect.invested, c)] as const,
                    ].filter((x) => x !== null)
                  : [];
                return (
                  <tr key={i} data-testid="scenario-change">
                    <th scope="row">
                      {describeChange(doc, change)}
                      {issue && <p className="form-error" data-testid="scenario-issue">{issue.message}</p>}
                    </th>
                    <td className="num" data-testid="scenario-effect">{effect ? plusMinus(effect.endCash, c) : "—"}</td>
                    <td>{others.length > 0 ? others.map(([label, amount]) => <div key={label}>{label}: <span className="nowrap">{amount}</span></div>) : "—"}</td>
                    <td>
                      <div className="button-row">
                        <button type="button" className="button button-secondary" onClick={() => { setAdding(null); setEditing(editing === i ? null : i); }} data-testid="change-edit">Edit</button>
                        <button type="button" className="button button-secondary" onClick={() => replace(i, null)} data-testid="change-reset">Reset to my plan</button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {draft.changes.length > 1 && <p className="field-note">Each effect is on top of the changes above it, so together they add up to the whole difference.</p>}
      {working.unused.length > 0 && (
        <details data-testid="scenario-unused">
          <summary>{plural(working.unused.length, "figure")} from the pack {working.unused.length === 1 ? "wasn't" : "weren't"} used</summary>
          <ul className="comments-list">
            {working.unused.map((u) => (
              <li key={u.row.rowKey}>{MEASURE_LABELS[u.row.measure]}, {u.row.value}{u.row.place && ` (${u.row.place})`}: {u.reason}</li>
            ))}
          </ul>
        </details>
      )}
      {editing !== null && draft.changes[editing] && <ChangeForm key={`edit-${editing}`} doc={doc} change={draft.changes[editing]} kind={draft.changes[editing].kind} onDone={(x) => replace(editing, x)} onCancel={() => setEditing(null)} />}
      {adding === "surplus" && <SurplusForm doc={doc} surplus={surplus} onCancel={() => setAdding(null)} onDone={(changes) => { set({ changes: [...draft.changes, ...changes] }); setAdding(null); }} />}
      {adding !== null && adding !== "surplus" && <ChangeForm doc={doc} change={null} kind={adding} onCancel={() => setAdding(null)} onDone={(x) => { set({ changes: [...draft.changes, x] }); setAdding(null); }} />}
      {adding === null && editing === null && (
        <button type="button" className={draft.changes.length === 0 ? "button" : "button button-secondary"} onClick={() => setAdding("income")} data-testid="change-add">{draft.changes.length === 0 ? "Add a change" : "Add another change"}</button>
      )}

      {draft.changes.length > 0 && (
        <>
          <h4>Next to your plan</h4>
          <p className="field-note" data-testid="scenario-basis">
            Worked out now: {plural(ctx.basis.horizonMonths / 12, "year")} from {formatDate(ctx.basis.date)}, starting from <span className="nowrap">{fmt(ctx.basis.startingCash, c)}</span> of available cash. An estimate to compare choices with, not a prediction or advice.
          </p>
          <ResultsTable names={["Your plan", draft.name.trim() || "This scenario"]} rows={outcomeRows([result.plan, result.outcome])} currency={c} testId="scenario-results" />
          {result.notes.length > 0 && (
            <details data-testid="scenario-notes">
              <summary>{plural(result.notes.length, "thing")} to know about these figures</summary>
              <ul className="comments-list">
                {result.notes.map((n) => <li key={n}>{n}</li>)}
              </ul>
            </details>
          )}
          <details data-testid="scenario-months">
            <summary>Month by month</summary>
            <div className="table-wrap">
              <table className="table table-compact">
                <thead>
                  <tr>
                    <th scope="col">Month</th>
                    <th scope="col" className="num">Your plan</th>
                    <th scope="col" className="num">This scenario</th>
                    <th scope="col" className="num">Difference</th>
                  </tr>
                </thead>
                <tbody>
                  {result.forecast.months.map((m, i) => {
                    const plan = result.plan.closings[i] ?? 0;
                    return (
                      <tr key={m.month} data-negative={m.closing < 0 ? "yes" : "no"}>
                        <th scope="row">{formatMonthLabel(`${m.month}-01` as LocalDate)}</th>
                        <td className="num">{fmt(plan, c)}</td>
                        <td className="num">{fmt(m.closing, c)}</td>
                        <td className="num">{plusMinus(m.closing - plan, c)}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </details>
        </>
      )}

      <div className="field">
        <label>
          Note for this version (optional)
          <input value={draft.note} maxLength={200} onChange={(e) => set({ note: e.target.value })} data-testid="scenario-note" />
        </label>
      </div>
      <div className="button-row">
        <button type="button" className="button" disabled={draft.changes.length === 0} onClick={() => save(false)} data-testid="scenario-save">{saved ? "Save as a new version" : "Save scenario"}</button>
        {saved && <button type="button" className="button button-secondary" disabled={draft.changes.length === 0} onClick={() => save(true)} data-testid="scenario-save-new">Save as a new scenario</button>}
        <button type="button" className="button button-secondary" disabled={!dirty} onClick={() => { setWorking({ ...working, draft: working.start }); setEditing(null); setAdding(null); }} data-testid="scenario-undo">Undo unsaved edits</button>
        <button type="button" className="button button-secondary" disabled={draft.changes.length === 0} onClick={() => { set({ changes: [], packs: [] }); setEditing(null); }} data-testid="scenario-use-plan">Use my current plan&apos;s assumptions</button>
        <button
          type="button"
          className="button button-secondary"
          onClick={() => {
            if (!dirty || window.confirm(saved ? `Discard your unsaved edits to "${saved.name}"? The saved versions stay.` : "Discard this unsaved scenario?")) setWorking(null);
          }}
          data-testid="scenario-discard"
        >
          {dirty ? "Discard unsaved scenario" : "Close"}
        </button>
      </div>
      {saved && saved.versions.length > 1 && (
        <details data-testid="scenario-versions">
          <summary>{saved.versions.length} versions</summary>
          <ul className="comments-list">
            {[...saved.versions].reverse().map((v) => (
              <li key={v.version} data-testid="scenario-version">
                <strong>Version {v.version}</strong>, worked out on {formatDate(v.basis.date)}: {fmt(v.outcome.closings.at(-1) ?? 0, v.basis.currency)} cash at the end.{v.note && ` ${v.note}.`}{" "}
                {v.changes.map((x) => describeChange(doc, x)).join("; ")}{" "}
                <button
                  type="button"
                  className="button button-secondary"
                  onClick={() => {
                    if (dirty && !window.confirm("Discard your unsaved edits and open this version?")) return;
                    // Opening an older one is an edit to the current one: saving it makes a new version.
                    setWorking({ ...openSaved(saved), draft: openSaved(saved, v).draft });
                  }}
                >
                  Open version {v.version}
                </button>
              </li>
            ))}
          </ul>
        </details>
      )}
    </article>
  );
}

