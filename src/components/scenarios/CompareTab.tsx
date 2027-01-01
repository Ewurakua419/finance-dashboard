"use client";

import { useMemo, useState } from "react";
import { compareScenarios, comparisonCsv, comparisonWorkbook, recalculateScenarios } from "@/lib/scenarios";
import { appendAudit } from "@/lib/workspace/document";
import type { OpenSnapshot } from "@/components/categories/common";
import { downloadBytes, downloadText, formatDate, plural } from "@/components/common/format";
import { Feedback, fmt, today, useRun } from "@/components/plans/common";
import { Fold } from "@/components/common/Fold";
import { ResultsTable } from "./ResultsTable";

const PRIVACY = "The file is not encrypted. It holds your planned cash, goals and loans: keep it somewhere private and delete it when you no longer need it.";
export const XLSX_TYPE = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
const MAX_COMPARED = 5;

/** The figures a choice usually turns on. The rest are one click away, and always in the exports. */
const MAIN_RESULTS: ReadonlySet<string> = new Set(["end-today", "lowest", "shortfall", "goals", "interest", "payoff", "net", "retirement-shortfall"]);

/** §12: saved scenarios side by side with the plan, on the results saved with each. */
export function CompareTab({ session }: { session: OpenSnapshot }) {
  const doc = session.document;
  const { run, message, error } = useRun();
  const active = doc.scenarios.filter((s) => s.status === "active");
  const [chosen, setChosen] = useState<ReadonlySet<string>>(() => new Set(active.slice(0, 2).map((s) => s.id)));
  const picked = useMemo(() => doc.scenarios.filter((s) => s.status === "active" && chosen.has(s.id)), [doc, chosen]);
  const comparison = useMemo(() => compareScenarios(doc, picked), [doc, picked]);

  function save(kind: "csv" | "xlsx") {
    if (!comparison || !window.confirm(`${PRIVACY}\n\nExport this comparison?`)) return;
    const name = `scenario-comparison-${today()}.${kind}`;
    if (kind === "csv") downloadText(name, comparisonCsv(comparison));
    else downloadBytes(name, comparisonWorkbook(comparison, new Date()), XLSX_TYPE);
    run(null, (d, at) => ({ doc: appendAudit(d, "report.exported", "Scenario comparison exported.", at), value: null }), `${name} was offered as a download. It is not encrypted: keep it somewhere private.`);
  }

  const reference = comparison?.columns[0];
  const names = comparison?.columns.map((c) => c.name) ?? [];
  const main = comparison?.rows.filter((r) => MAIN_RESULTS.has(r.key)) ?? [];
  const others = comparison?.rows.filter((r) => !MAIN_RESULTS.has(r.key)) ?? [];
  const olderThanToday = comparison?.columns.some((c) => c.basis.date !== today()) ?? false;
  return (
    <section aria-labelledby="compare-heading">
      <h2 id="compare-heading">Compare</h2>
      <Feedback message={message} error={error} testId="compare" />
      {active.length === 0 ? (
        <p className="muted" data-testid="compare-empty">Save a scenario first, then compare it with your plan here.</p>
      ) : (
        <fieldset className="field">
          <legend>Scenarios to compare (up to {MAX_COMPARED})</legend>
          <div className="radio-row radio-column">
            {active.map((s) => (
              <label className="radio" key={s.id}>
                <input
                  type="checkbox"
                  checked={chosen.has(s.id)}
                  disabled={!chosen.has(s.id) && picked.length >= MAX_COMPARED}
                  onChange={() => {
                    const next = new Set(chosen);
                    if (!next.delete(s.id)) next.add(s.id);
                    setChosen(next);
                  }}
                  data-testid="compare-choose"
                />{" "}
                {s.name}
              </label>
            ))}
          </div>
        </fieldset>
      )}
      {comparison && reference && (
        <>
          <p className="field-note" data-testid="compare-basis">
            {plural(reference.basis.horizonMonths / 12, "year")} from {formatDate(reference.basis.date)}, starting from <span className="nowrap">{fmt(reference.basis.startingCash, comparison.currency)}</span> of available cash. Estimates from your own assumptions, not predictions or advice.
          </p>
          {(comparison.warnings.length > 0 || olderThanToday) && (
            <div className="callout" data-testid="compare-warnings">
              {comparison.warnings.map((w) => <p key={w}>{w}</p>)}
              {olderThanToday && <p>Some of these were worked out before today, so they don&apos;t include anything newer.</p>}
              {(comparison.recalculable || olderThanToday) && <button type="button" className="button button-secondary" onClick={() => run("Recalculate scenarios", (d, now) => ({ doc: recalculateScenarios(d, picked.map((s) => s.id), today(), now).doc, value: null }), "Recalculated together with today's figures. The earlier versions are kept.")} data-testid="compare-recalculate">Recalculate these with today&apos;s figures</button>}
            </div>
          )}
          <ResultsTable names={names} rows={main} currency={comparison.currency} testId="compare-table" />
          {others.length > 0 && (
            <Fold title="More results" testId="compare-more" summary={plural(others.length, "figure")}>
              <ResultsTable names={names} rows={others} currency={comparison.currency} testId="compare-table-more" />
            </Fold>
          )}
          <Fold title="What each one changes" testId="compare-changes-fold" summary={plural(comparison.columns.slice(1).reduce((n, c) => n + c.changes.length, 0), "change")}>
          {comparison.columns.slice(1).map((c, i) => (
            <div key={`${c.name}-${i}`} data-testid="compare-changes">
              <h4>{c.name}</h4>
              <ul className="comments-list">
                {c.changes.map((x, k) => <li key={k}>{x}</li>)}
                {c.packs.map((p) => <li key={`${p.packKey}-${p.version}`}>Uses {p.name}, version {p.version}</li>)}
              </ul>
            </div>
          ))}
          </Fold>
          <p className="field-note">
            Figures aren&apos;t everything. Think about what you&apos;d have to hand in an emergency, how sure each assumption is, and what matters to your family. You can note this in Decisions.
          </p>
          <div className="button-row">
            <button type="button" className="button button-secondary" onClick={() => save("xlsx")} data-testid="compare-export-xlsx">Export to Excel</button>
            <button type="button" className="button button-secondary" onClick={() => save("csv")} data-testid="compare-export-csv">Export as CSV</button>
          </div>
        </>
      )}
    </section>
  );
}
