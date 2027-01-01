"use client";

import { useMemo } from "react";
import { formatMonthLabel, localToday, type LocalDate } from "@/lib/dates";
import { DUE_LABEL, forecastCsv, forwardCashFlow, LINE_KIND_LABELS, planningPatterns, setPlanningSettings, startingCashOn, type Forecast } from "@/lib/planning";
import { appendAudit } from "@/lib/workspace/document";
import type { ForecastBasis, WorkspaceDocument } from "@/lib/workspace/schema";
import type { OpenSnapshot } from "@/components/categories/common";
import { useFlow } from "@/components/cashflow/common";
import { Fold } from "@/components/common/Fold";
import { downloadText, formatDate, plural } from "@/components/common/format";
import { ShowMore, useShowMore } from "@/components/common/ShowMore";
import { useSessionController } from "@/components/session/SessionProvider";
import { Feedback, fmt, fmtOrDash, useRun } from "./common";

const month = (key: string) => formatMonthLabel(`${key}-01` as LocalDate);
const PRIVACY_NOTE = "The file is not encrypted. It holds your planned cash flow: keep it somewhere private and delete it when you no longer need it.";

/** Starting cash: uncommitted cash today (a shortfall counts as negative). */
function startingCash(doc: WorkspaceDocument): { amount: number; note: string } {
  const { amount, missing, short } = startingCashOn(doc, localToday());
  if (short) return { amount, note: "More is set aside than is held, so the forecast starts below zero." };
  return { amount, note: missing > 0 ? `${missing} accessible account(s) have no balance yet, so starting cash may be low.` : "Accessible cash after money set aside, as in Assets & debts." };
}

function Summary({ f, note }: { f: Forecast; note: string }) {
  const c = f.currency;
  return (
    <div className="totals-grid" data-testid="forecast-summary">
      <div className="total-tile">
        <span className="muted">Starting cash</span>
        <strong className="num" data-testid="forecast-start">{fmt(f.startingCash, c)}</strong>
        <span className="field-note">{note}</span>
      </div>
      <div className="total-tile">
        <span className="muted">Lowest point</span>
        <strong className="num" data-testid="forecast-lowest">{f.lowest ? fmt(f.lowest.closing, c) : "—"}</strong>
        <span className="field-note">{f.lowest ? month(f.lowest.month) : ""}</span>
      </div>
      <div className="total-tile">
        <span className="muted">First month below zero</span>
        <strong data-testid="forecast-shortfall">{f.firstShortfall ? month(f.firstShortfall) : "None"}</strong>
      </div>
      <div className="total-tile">
        <span className="muted">At the end</span>
        <strong className="num" data-testid="forecast-end">{fmt(f.endClosing, c)}</strong>
      </div>
    </div>
  );
}

/** §11.1: the forward cash flow, month by month, on the basis the owner chooses. */
export function ForecastTab({ session }: { session: OpenSnapshot }) {
  const doc = session.document;
  const controller = useSessionController();
  const { run, message, error, setMessage } = useRun();
  const flow = useFlow(doc);
  const start = useMemo(() => startingCash(doc), [doc]);
  const f = useMemo(() => {
    const today = localToday();
    return forwardCashFlow(doc, { today, startingCash: start.amount, series: flow.series, parts: flow.parts, reconciliations: flow.reconciliations, patterns: planningPatterns(doc, flow, today) });
  }, [doc, flow, start]);
  const c = f.currency;
  const due = f.months[0]?.lines.filter((l) => l.due) ?? [];
  const more = useShowMore(f.months.length, 12);
  const hiddenNegative = f.months.slice(more.shown).filter((m) => m.closing < 0).length;

  function basis(next: ForecastBasis) {
    run("Change forecast basis", (d, now) => ({ doc: setPlanningSettings(d, { ...d.planning, forecastBasis: next }, now), value: null }), next === "entered" ? "Showing only what you enter, with confirmed regular payments." : "Showing plans, confirmed regular payments and your normal month.");
  }

  function exportCsv() {
    if (!controller || !window.confirm(`${PRIVACY_NOTE}\n\nExport the forward cash flow as CSV?`)) return;
    const name = `forward-cash-flow-${localToday()}.csv`;
    downloadText(name, forecastCsv(f));
    const notUndoable = null;
    controller.apply(notUndoable, (d, at) => ({ doc: appendAudit(d, "report.exported", "Forward cash flow exported.", at), value: null }));
    setMessage(`${name} was offered as a download. It is not encrypted: keep it somewhere private.`);
  }

  return (
    <section aria-labelledby="forecast-heading">
      <h2 id="forecast-heading">Forward cash flow</h2>
      <p className="field-note">
        Month by month for the next {doc.planning.horizonMonths / 12} year{doc.planning.horizonMonths === 12 ? "" : "s"} in {c}, from uncommitted cash today. It
        is built only from your entries, confirmed regular payments and your history: an estimate to plan with, not a prediction.
      </p>
      <Feedback message={message} error={error} testId="forecast" />
      <fieldset className="field" data-testid="forecast-basis">
        <legend>What the forecast includes</legend>
        <div className="radio-row radio-column">
          <label className="radio">
            <input type="radio" name="forecast-basis" checked={doc.planning.forecastBasis === "normal-month"} onChange={() => basis("normal-month")} data-testid="forecast-basis-normal" />{" "}
            Plans, confirmed regular payments and my normal month of everyday spending
          </label>
          <label className="radio">
            <input type="radio" name="forecast-basis" checked={doc.planning.forecastBasis === "entered"} onChange={() => basis("entered")} data-testid="forecast-basis-entered" /> Only what I
            enter, with confirmed regular payments
          </label>
        </div>
        {doc.planning.forecastBasis === "normal-month" && f.everydayMonthly !== null && (
          <p className="field-note" data-testid="forecast-everyday">
            Everyday spending: {fmt(f.everydayMonthly, c)} a month ({doc.planning.normalMethod} of the last {doc.planning.normalMonths} complete months), grown by household
            inflation. Your confirmed regular payments aren&apos;t in this figure: they&apos;re listed on their own dates.
          </p>
        )}
      </fieldset>
      {f.warnings.length > 0 && (
        <ul className="callout" data-testid="forecast-warnings">
          {f.warnings.map((w) => (
            <li key={w}>{w}</li>
          ))}
        </ul>
      )}
      <Summary f={f} note={start.note} />
      {due.length > 0 && (
        <p className="field-note" data-testid="forecast-due-note">
          The rest of this month includes {plural(due.length, "item")} due since your last statements (<span className="num">{fmt(due.reduce((n, l) => n + l.amount, 0), c)}</span>{" "}
          in all), because your starting cash doesn&apos;t include {due.length === 1 ? "it" : "them"} yet. {due.length === 1 ? "It" : "Each"} drops out once you import a statement that covers its date.
        </p>
      )}

      <h3>Each year</h3>
      <div className="table-wrap">
        <table className="table table-compact" data-testid="forecast-years">
          <thead>
            <tr>
              <th scope="col">Year</th>
              <th scope="col" className="num">In</th>
              <th scope="col" className="num">Out</th>
              <th scope="col" className="num">Net</th>
              <th scope="col" className="num">Lowest balance</th>
              <th scope="col" className="num">Funding gap</th>
            </tr>
          </thead>
          <tbody>
            {f.years.map((y) => (
              <tr key={y.year} data-testid="forecast-year">
                <th scope="row">
                  {month(y.from)} – {month(y.to)}
                </th>
                <td className="num">{fmt(y.inflows, c)}</td>
                <td className="num">{fmt(y.outflows, c)}</td>
                <td className="num">{fmt(y.net, c)}</td>
                <td className="num">{fmt(y.lowestClosing, c)}</td>
                <td className="num" data-testid="forecast-year-gap">{y.gap > 0 ? fmt(y.gap, c) : "—"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <h3>Each month</h3>
      <div className="table-wrap">
        <table className="table table-compact" data-testid="forecast-months">
          <thead>
            <tr>
              <th scope="col">Month</th>
              <th scope="col" className="num">Opening</th>
              <th scope="col" className="num">In</th>
              <th scope="col" className="num">Out</th>
              <th scope="col" className="num">Closing</th>
              <th scope="col" className="num">In today&apos;s money</th>
              <th scope="col">Items</th>
            </tr>
          </thead>
          <tbody>
            {f.months.slice(0, more.shown).map((m) => (
              <tr key={m.month} data-testid="forecast-month" data-month={m.month} data-negative={m.closing < 0 ? "yes" : "no"}>
                <th scope="row">
                  {m.partial ? `Rest of ${month(m.month)}` : month(m.month)}
                </th>
                <td className="num">{fmt(m.opening, c)}</td>
                <td className="num">{fmt(m.inflows, c)}</td>
                <td className="num">{fmt(m.outflows, c)}</td>
                <td className="num">{fmt(m.closing, c)}</td>
                <td className="num">{fmtOrDash(m.closingToday, c)}</td>
                <td>
                  {m.lines.length === 0 ? (
                    <span className="muted">None</span>
                  ) : (
                    <details>
                      <summary>{m.lines.length} item{m.lines.length === 1 ? "" : "s"}</summary>
                      <ul className="comments-list">
                        {m.lines.map((l, i) => (
                          <li key={`${l.date}-${i}`} data-testid="forecast-line" data-kind={l.kind}>
                            {formatDate(l.date)} · {l.name} <span className="num">{fmt(l.amount, c)}</span> <span className="field-note">{LINE_KIND_LABELS[l.kind]}</span>
                            {l.due && <> <span className="badge badge-warn" data-testid="forecast-due">{DUE_LABEL}</span></>}
                          </li>
                        ))}
                      </ul>
                    </details>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <ShowMore more={more} noun="months" testId="months-show" hidden={hiddenNegative > 0 && <strong data-testid="months-hidden-negative">{plural(hiddenNegative, "month")} not shown {hiddenNegative === 1 ? "ends" : "end"} below zero.</strong>} />

      <Fold title="Annual and quarterly bills" testId="bills-fold" summary={f.annualBills.length === 0 ? "None" : `${plural(f.annualBills.length, "bill")}, ${fmt(f.sinkingFundMonthly, c)} a month to meet them evenly`}>
      {f.annualBills.length === 0 ? (
        <p className="muted" data-testid="forecast-bills-empty">No confirmed yearly or quarterly payments, and none planned.</p>
      ) : (
        <>
          <p className="stat-line" data-testid="forecast-sinking">
            To meet them evenly, put aside <strong className="num">{fmt(f.sinkingFundMonthly, c)}</strong> a month.
          </p>
          <div className="table-wrap">
            <table className="table table-compact" data-testid="forecast-bills">
              <thead>
                <tr>
                  <th scope="col">Bill</th>
                  <th scope="col">How often</th>
                  <th scope="col" className="num">Amount</th>
                  <th scope="col">Next</th>
                  <th scope="col" className="num">A month</th>
                </tr>
              </thead>
              <tbody>
                {f.annualBills.map((b) => (
                  <tr key={`${b.source}-${b.name}`}>
                    <th scope="row">
                      {b.name}
                      <div className="field-note">{b.source === "regular" ? "Confirmed regular payment" : "Planned"}</div>
                    </th>
                    <td>{b.frequency === "yearly" ? "Yearly" : "Quarterly"}</td>
                    <td className="num">{fmt(b.amount, c)}</td>
                    <td>{formatDate(b.nextDate)}</td>
                    <td className="num">{fmt(b.monthly, c)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
      </Fold>

      <Fold title="Planned against your history" testId="history-fold" summary={`${fmt(f.comparison.plannedOut, c)} planned out a month`}>
      <dl className="facts" data-testid="forecast-comparison">
        <div>
          <dt>Planned in, a month on average</dt>
          <dd className="num">{fmt(f.comparison.plannedIn, c)}</dd>
        </div>
        <div>
          <dt>Normal income (history)</dt>
          <dd className="num">{fmtOrDash(f.comparison.normalIn, c)}</dd>
        </div>
        <div>
          <dt>Planned out, a month on average</dt>
          <dd className="num">{fmt(f.comparison.plannedOut, c)}</dd>
        </div>
        <div>
          <dt>Normal spending and required debt (history)</dt>
          <dd className="num">{fmtOrDash(f.comparison.normalOut, c)}</dd>
        </div>
      </dl>
      {f.comparison.normalIn === null && <p className="field-note">Choose the months and method for normal figures in Assumptions to compare with your history.</p>}
      </Fold>

      <div className="button-row">
        <button type="button" className="button button-secondary" onClick={exportCsv} data-testid="forecast-export">Export as CSV</button>
      </div>
    </section>
  );
}
