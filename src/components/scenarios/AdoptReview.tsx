"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { adoptScenario, currentVersion, reviewAdoption, type ScenarioContext } from "@/lib/scenarios";
import type { Scenario, WorkspaceDocument } from "@/lib/workspace/schema";
import { plural } from "@/components/common/format";
import { today, type Run } from "@/components/plans/common";

/** Every change a scenario would make to the plan, before anything is saved. */
export function AdoptReview({ doc, scenario, ctx, run, onDone, onCancel }: { doc: WorkspaceDocument; scenario: Scenario; ctx: ScenarioContext; run: Run; onDone: () => void; onCancel: () => void }) {
  const [skip, setSkip] = useState<ReadonlySet<number>>(new Set());
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => heading.current?.focus(), []);
  const version = currentVersion(scenario);
  const review = useMemo(() => reviewAdoption(doc, version.changes, ctx.series, today(), new Date(), skip), [doc, version, ctx, skip]);
  const applied = review.rows.filter((r) => r.applies).length;

  function toggle(index: number) {
    const next = new Set(skip);
    if (!next.delete(index)) next.add(index);
    setSkip(next);
  }

  function adopt() {
    const ok = run("Update my plan from a scenario", (d, now) => ({ doc: adoptScenario(d, scenario.id, ctx.series, today(), now, skip).doc, value: null }), `Your plan now has ${plural(applied, "change")} from "${scenario.name}". The plan as it was is kept in Decisions. Use Undo to put everything back.`);
    if (ok) onDone();
  }

  return (
    <div className="card" data-testid="adopt-review">
      <h3 ref={heading} tabIndex={-1}>Update my plan from &quot;{scenario.name}&quot;</h3>
      <p>
        These changes go into your goals, planned costs and assumptions. Your statements, balances, regular payments and actual loan terms don&apos;t change, and a
        dated copy of your current plan is kept.
      </p>
      <div className="table-wrap">
        <table className="table">
          <thead>
            <tr>
              <th scope="col">Include</th>
              <th scope="col">Change in the scenario</th>
              <th scope="col">What happens to your plan</th>
            </tr>
          </thead>
          <tbody>
            {review.rows.map((r) => (
              <tr key={r.index} data-testid="adopt-row" data-applies={r.applies ? "yes" : "no"}>
                <td>
                  <input type="checkbox" aria-label={`Include: ${r.change}`} checked={r.applies} disabled={!r.applies && !skip.has(r.index)} onChange={() => toggle(r.index)} data-testid="adopt-include" />
                </td>
                <th scope="row">{r.change}</th>
                <td>
                  {!r.applies && <span className="badge">Not added</span>} {r.detail}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="button-row">
        <button type="button" className="button" disabled={applied === 0} onClick={adopt} data-testid="adopt-confirm">Update my plan with {plural(applied, "change")}</button>
        <button type="button" className="button button-secondary" onClick={onCancel} data-testid="adopt-cancel">Cancel</button>
      </div>
    </div>
  );
}
