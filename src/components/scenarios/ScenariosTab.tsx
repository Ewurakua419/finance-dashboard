"use client";

import { useMemo, useState } from "react";
import type { Id } from "@/lib/ids";
import { currentVersion, duplicateScenarios, recalculateScenarios, removeScenarios, scenarioContext, setScenarioStatus } from "@/lib/scenarios";
import type { Scenario } from "@/lib/workspace/schema";
import type { OpenSnapshot } from "@/components/categories/common";
import { formatDate, plural } from "@/components/common/format";
import { Feedback, fmt, today, useRun } from "@/components/plans/common";
import { AdoptReview } from "./AdoptReview";
import { Editor, type Starting } from "./Editor";
import { newWorking, openSaved, signedMoney, type Working } from "./working";

const STARTERS: readonly { readonly name: string; readonly starting: Starting; readonly label: string }[] = [
  { name: "Allocate your surplus", starting: "surplus", label: "Allocate your surplus" },
  { name: "Pay more off your mortgage", starting: "overpay", label: "Pay more off your mortgage" },
  { name: "Income stops", starting: "income", label: "Income stops or falls" },
  { name: "School costs change", starting: "goal", label: "School or goal costs change" },
  { name: "", starting: null, label: "Start from my plan" },
];

/** §12: create, save, recalculate, duplicate, archive and adopt scenarios. */
export function ScenariosTab({ session, working, setWorking, open, onRecord }: { session: OpenSnapshot; working: Working | null; setWorking: (w: Working | null) => void; open: (w: Working) => boolean; onRecord: () => void }) {
  const doc = session.document;
  const { run, message, error } = useRun();
  const ctx = useMemo(() => scenarioContext(doc, today()), [doc]);
  const [starting, setStarting] = useState<Starting>(null);
  const [chosen, setChosen] = useState<ReadonlySet<string>>(new Set());
  const [showArchived, setShowArchived] = useState(false);
  const [adopting, setAdopting] = useState<Id<"scenario"> | null>(null);
  const [adopted, setAdopted] = useState(false);
  /** Opening something new starts a fresh editor. */
  const [opened, setOpened] = useState(0);
  const archived = doc.scenarios.filter((s) => s.status === "archived").length;
  const shown = doc.scenarios.filter((s) => showArchived || s.status === "active");
  const picked = shown.filter((s) => chosen.has(s.id));
  const ids = picked.map((s) => s.id);
  const adoptingScenario = doc.scenarios.find((s) => s.id === adopting);

  function begin(next: Working, how: Starting = null) {
    if (!open(next)) return;
    setStarting(how);
    setAdopting(null);
    setAdopted(false);
    setOpened((n) => n + 1);
  }

  const names = () => picked.map((s) => `"${s.name}"`).join(", ");
  const clear = (ok: boolean) => {
    if (ok) setChosen(new Set());
  };
  function forget() {
    if (working?.id && ids.includes(working.id)) setWorking(null);
  }

  return (
    <section aria-labelledby="scenarios-heading">
      <h2 id="scenarios-heading">Scenarios</h2>
      <p className="field-note">A scenario is a list of changes to your plan, tried out together. Saving one never changes your plan.</p>
      <Feedback message={message} error={error} testId="scenarios" />
      {adopted && <button type="button" className="button button-secondary" onClick={onRecord} data-testid="adopt-record">Record why you chose it</button>}

      <h3>Start a new one</h3>
      <div className="button-row" data-testid="scenario-starters">
        {STARTERS.map((s, i) => (
          <button key={s.label} type="button" className={i === STARTERS.length - 1 ? "button" : "button button-secondary"} onClick={() => begin(newWorking({ name: s.name }), s.starting)} data-testid="scenario-start">{s.label}</button>
        ))}
      </div>

      {adoptingScenario && (
        <AdoptReview
          key={adoptingScenario.id}
          doc={doc}
          scenario={adoptingScenario}
          ctx={ctx}
          run={run}
          onCancel={() => setAdopting(null)}
          onDone={() => {
            setAdopting(null);
            setAdopted(true);
          }}
        />
      )}
      {working && <Editor key={opened} doc={doc} ctx={ctx} working={working} setWorking={setWorking} starting={starting} focus={opened > 0} run={run} />}

      <h3>Saved scenarios</h3>
      {doc.scenarios.length === 0 ? (
        <p className="muted" data-testid="scenarios-empty">None saved yet.</p>
      ) : (
        <>
          {archived > 0 && (
            <label className="checkbox">
              <input type="checkbox" checked={showArchived} onChange={(e) => setShowArchived(e.target.checked)} data-testid="scenarios-show-archived" /> Include {plural(archived, "archived scenario")}
            </label>
          )}
          <div className="table-wrap">
            <table className="table" data-testid="scenarios-table">
              <thead>
                <tr>
                  <th scope="col">Select</th>
                  <th scope="col">Scenario</th>
                  <th scope="col" className="num">Cash at the end</th>
                  <th scope="col" className="num">Against your plan</th>
                  <th scope="col">Worked out on</th>
                  <th scope="col">Actions</th>
                </tr>
              </thead>
              <tbody>
                {shown.map((s: Scenario) => {
                  const v = currentVersion(s);
                  const end = v.outcome.closings.at(-1) ?? 0;
                  const gain = end - (v.plan.closings.at(-1) ?? 0);
                  return (
                    <tr key={s.id} data-testid="scenario-row">
                      <td>
                        <input
                          type="checkbox"
                          aria-label={`Select ${s.name}`}
                          checked={chosen.has(s.id)}
                          onChange={() => {
                            const next = new Set(chosen);
                            if (!next.delete(s.id)) next.add(s.id);
                            setChosen(next);
                          }}
                          data-testid="scenario-select"
                        />
                      </td>
                      <th scope="row">
                        {s.name}
                        <div className="field-note">
                          Version {v.version}, {plural(v.changes.length, "change")}
                          {s.adoptedAt && `, went into your plan on ${formatDate(s.adoptedAt.slice(0, 10))}`}
                          {s.status === "archived" && ", archived"}
                        </div>
                      </th>
                      <td className="num">{fmt(end, v.basis.currency)}</td>
                      <td className="num">{gain === 0 ? "The same" : signedMoney(gain, v.basis.currency)}</td>
                      <td>{formatDate(v.basis.date)}</td>
                      <td>
                        <div className="button-row">
                          <button type="button" className="button button-secondary" onClick={() => begin(openSaved(s))} data-testid="scenario-open">Open</button>
                          <button type="button" className="button button-secondary" onClick={() => setAdopting(s.id)} data-testid="scenario-adopt">Update my plan…</button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <div className="button-row" data-testid="scenario-bulk">
            <button type="button" className="button button-secondary" disabled={ids.length === 0} onClick={() => clear(run("Recalculate scenarios", (d, now) => ({ doc: recalculateScenarios(d, ids, today(), now).doc, value: null }), `Recalculated with today's figures: ${names()}. Where anything changed, the earlier version is kept.`))} data-testid="scenarios-recalculate">Recalculate with today&apos;s figures</button>
            <button type="button" className="button button-secondary" disabled={ids.length === 0} onClick={() => clear(run("Duplicate scenarios", (d, now) => ({ doc: duplicateScenarios(d, ids, now).doc, value: null }), `Duplicated ${names()}.`))} data-testid="scenarios-duplicate">Duplicate</button>
            <button type="button" className="button button-secondary" disabled={!picked.some((s) => s.status === "active")} onClick={() => clear(run("Archive scenarios", (d, now) => ({ doc: setScenarioStatus(d, ids, "archived", now), value: null }), `Archived ${names()}.`))} data-testid="scenarios-archive">Archive</button>
            {picked.some((s) => s.status === "archived") && <button type="button" className="button button-secondary" onClick={() => clear(run("Bring back scenarios", (d, now) => ({ doc: setScenarioStatus(d, ids, "active", now), value: null }), `Brought back ${names()}.`))} data-testid="scenarios-restore">Bring back</button>}
            <button
              type="button"
              className="button button-secondary"
              disabled={ids.length === 0}
              onClick={() => {
                if (!window.confirm(`Remove ${names()} and every saved version? You can undo this.`)) return;
                const ok = run("Remove scenarios", (d, now) => ({ doc: removeScenarios(d, ids, now), value: null }), `Removed ${names()}.`);
                if (ok) forget();
                clear(ok);
              }}
              data-testid="scenarios-remove"
            >
              Remove
            </button>
          </div>
        </>
      )}
    </section>
  );
}
