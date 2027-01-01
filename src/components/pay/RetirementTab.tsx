"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { localToday } from "@/lib/dates";
import type { Id } from "@/lib/ids";
import { DRAW_LABELS, PHASE_LABELS, removeRetirementPlan, retirementContext, retirementCsv, retirementNeeds, retirementReport, type RetirementReport, type RetirementRun, type RetirementYear } from "@/lib/retirement";
import { normalAccessDate, PENSION_INCOME_LABELS, profileOf, removePensionIncome, taxYearStart } from "@/lib/tax";
import { appendAudit } from "@/lib/workspace/document";
import type { Asset, WorkspaceDocument } from "@/lib/workspace/schema";
import type { OpenSnapshot } from "@/components/categories/common";
import { downloadText, formatDate, plural } from "@/components/common/format";
import { ShowMore, useShowMore } from "@/components/common/ShowMore";
import { Feedback, fmt, useRun, type Run } from "@/components/plans/common";
import { useSessionController } from "@/components/session/SessionProvider";
import { longMonth, messageOf, nameOf, Notes, Tile, wholeMoney, workers } from "./fields";
import { PensionIncomeForm, PlanForm, PotForm } from "./RetirementForms";
import { RetirementChart } from "./RetirementChart";

const PRIVACY_NOTE = "The file is not encrypted. It holds your retirement plan: keep it somewhere private and delete it when you no longer need it.";

function Pensions({ doc, run }: { doc: WorkspaceDocument; run: Run }) {
  const [open, setOpen] = useState<string | null>(null);
  const close = () => setOpen(null);
  const pots: Asset[] = doc.assets.filter((a) => a.type === "pension" && a.status === "active");
  const whose = (a: Asset) => {
    const pot = doc.pensionPots.find((p) => p.assetId === a.id);
    const id = pot?.personId ?? (a.ownerIds.length === 1 ? a.ownerIds[0] : undefined);
    const born = id ? profileOf(doc, id).birthMonth : null;
    const from = pot?.accessDate ?? (born ? normalAccessDate(born) : null);
    return `${id ? nameOf(doc, id) : "Whose isn't said yet"}${from ? `. Can be used from ${formatDate(from)}` : ""}. ${pot?.taxFreePercent ?? "25"}% tax-free`;
  };
  return (
    <>
      <h3>Pensions</h3>
      <p className="field-note">Values stay in <Link href="/holdings/">Assets &amp; debts</Link>. Here you say whose each one is, when it can be used, and which ones pay an income instead.</p>
      {pots.length + doc.pensionIncomes.length === 0 && <p className="muted" data-testid="pensions-empty">None yet. Add your pension pots in Assets &amp; debts, and final salary pensions below.</p>}
      <ul className="comments-list">
        {pots.map((a) => {
          const income = doc.pensionIncomes.find((p) => p.assetId === a.id);
          return (
            <li key={a.id} data-testid="pension-pot">
              <strong>{a.nickname}</strong>
              <div className="field-note">{income ? `Counted as the income "${income.name}".` : `${whose(a)}.`}</div>
              {!income && <button type="button" className="button button-secondary" onClick={() => setOpen(open === a.id ? null : a.id)} data-testid="pot-edit" aria-label={`Details of ${a.nickname}`}>Details</button>}
              {open === a.id && <PotForm doc={doc} asset={a} run={run} onDone={close} />}
            </li>
          );
        })}
        {doc.pensionIncomes.map((p) => (
          <li key={p.id} data-testid="pension-income">
            <strong>{p.name}</strong>: {fmt(p.annualAmount, p.currency)} a year from {formatDate(p.from)}
            <div className="field-note">{nameOf(doc, p.personId)}. {PENSION_INCOME_LABELS[p.kind]}{p.lumpSum > 0 && `, with ${fmt(p.lumpSum, p.currency)} when it starts`}.</div>
            <div className="button-row">
              <button type="button" className="button button-secondary" onClick={() => setOpen(open === p.id ? null : p.id)} data-testid="income-edit" aria-label={`Edit ${p.name}`}>Edit</button>
              <button
                type="button"
                className="button button-secondary"
                onClick={() => {
                  if (window.confirm(`Remove "${p.name}"? You can undo this.`)) run("Remove pension income", (d, now) => ({ doc: removePensionIncome(d, p.id, now), value: null }), "Removed.");
                }}
                data-testid="income-remove"
                aria-label={`Remove ${p.name}`}
              >
                Remove
              </button>
            </div>
            {open === p.id && <PensionIncomeForm doc={doc} income={p} run={run} onDone={close} />}
          </li>
        ))}
      </ul>
      <div className="button-row">
        <button type="button" className="button button-secondary" onClick={() => setOpen(open === "add" ? null : "add")} data-testid="income-add">Add a pension that pays an income</button>
      </div>
      {open === "add" && <PensionIncomeForm doc={doc} income={null} run={run} onDone={close} />}
    </>
  );
}

/** The result in one or two plain sentences. */
function verdict(r: RetirementRun, doc: WorkspaceDocument): string {
  const c = doc.household.reportingCurrency;
  if (r.firstShortfall) return `On these assumptions the money doesn't cover everything from ${longMonth(r.firstShortfall.month)}. ${r.firstShortfall.reason}`;
  return `On these assumptions the money covers everything to ${longMonth(r.until)}, with ${wholeMoney(r.assetsAtEndToday, c)} left in today's money.`;
}

function YearTable({ run, doc }: { run: RetirementRun; doc: WorkspaceDocument }) {
  const c = doc.household.reportingCurrency;
  const people = doc.retirement?.people.map((p) => p.personId) ?? [];
  const more = useShowMore(run.years.length, 10);
  const hiddenShort = run.years.slice(more.shown).filter((y) => y.shortfall > 0).length;
  const cell = (n: number) => (n === 0 ? "—" : wholeMoney(n, c));
  const columns: [string, (y: RetirementYear) => number][] = [
    ["Pay after tax", (y) => y.pay],
    ["State Pension", (y) => y.statePension],
    ["Other pensions and income", (y) => y.otherPensions + y.otherIncome],
    ["Taken from savings", (y) => y.fromCash + y.fromInvestments + y.fromPensions - y.taxFreeLump],
    ["Living costs", (y) => y.living],
    ["Loans, goals and planned costs", (y) => y.loans + y.plans],
    ["Tax", (y) => y.tax],
    ["Not covered", (y) => y.shortfall],
    ["Left at the end", (y) => y.total],
    ["In today's money", (y) => y.totalToday],
  ];
  return (
    <>
      <div className="table-wrap">
        {people.length > 1 && <p className="field-note">Ages are in this order: {people.map((id) => nameOf(doc, id)).join(", ")}.</p>}
        <table className="table table-compact table-tight" data-testid="retirement-years">
          <thead>
            <tr><th scope="col">Tax year</th><th scope="col" className="num">{people.length > 1 ? "Ages" : "Age"}</th>{columns.map(([h]) => <th scope="col" className="num" key={h}>{h}</th>)}</tr>
          </thead>
          <tbody>
            {run.years.slice(0, more.shown).map((y, i) => (
              <tr key={y.start} data-testid="retirement-year" data-short={y.shortfall > 0 ? "yes" : "no"}>
                <th scope="row">
                  {y.year}
                  {y.phase !== run.years[i - 1]?.phase && <div className="field-note">{PHASE_LABELS[y.phase]}</div>}
                </th>
                <td className="num">{people.map((id) => y.ages.find((a) => a.personId === id)?.age ?? "—").join(", ")}</td>
                {columns.map(([h, f]) => <td className="num" key={h}>{h === "Not covered" && f(y) > 0 ? <strong>{cell(f(y))}</strong> : cell(f(y))}</td>)}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <ShowMore more={more} noun="years" testId="years-show" hidden={hiddenShort > 0 && <strong data-testid="years-hidden-short">{plural(hiddenShort, "year")} not shown {hiddenShort === 1 ? "has" : "have"} costs that aren&apos;t covered.</strong>} />
    </>
  );
}

function Results({ doc, report, onExport }: { doc: WorkspaceDocument; report: RetirementReport; onExport: () => void }) {
  const [view, setView] = useState("plan");
  const c = doc.household.reportingCurrency;
  const chosen = report.tests.find((t) => t.key === view);
  const r = chosen?.run ?? report.plan;
  const title = chosen?.label ?? "Your plan";
  const plan = report.plan;
  const stop = doc.retirement?.people.map((p) => p.workEnds).sort().at(-1);
  return (
    <div data-testid="retirement-results">
      <p className={plan.firstShortfall ? "callout" : "stat-line"} data-testid="retirement-verdict">{verdict(plan, doc)}</p>
      <div className="totals-grid">
        <Tile label="First year not covered" value={plan.firstShortfall?.year ?? "None"} testId="retirement-first-short" />
        <Tile label="Costs not covered" value={wholeMoney(plan.shortfallToday, c)} note="Over the whole plan, in today's money" testId="retirement-short" />
        <Tile label="Left at the end" value={wholeMoney(plan.assetsAtEndToday, c)} note="In today's money" testId="retirement-left" />
        {plan.bridge && <Tile label="Needed before pensions start" value={wholeMoney(plan.bridge.needed, c)} note={`${longMonth(plan.bridge.from)} to ${longMonth(plan.bridge.until)}. Cash and investments then: ${wholeMoney(plan.bridge.available, c)}`} testId="retirement-bridge" />}
      </div>

      <h3>What could go differently</h3>
      <p className="field-note">Each test changes one thing and keeps the rest of your plan. They show what would hurt most, not how likely it is.</p>
      <div className="table-wrap">
        <table className="table table-compact" data-testid="retirement-tests">
          <thead>
            <tr><th scope="col">Test</th><th scope="col">First year not covered</th><th scope="col" className="num">Costs not covered</th><th scope="col" className="num">Left at the end</th></tr>
          </thead>
          <tbody>
            {[{ key: "plan", label: "Your plan", help: "As you've set it up.", run: plan }, ...report.tests].map((t) => (
              <tr key={t.key} data-testid="retirement-test" data-key={t.key.startsWith("alone") ? "alone" : t.key}>
                <th scope="row" className="result-name">{t.label}<div className="field-note">{t.help}</div></th>
                <td>{t.run.firstShortfall ? <span className="badge badge-warn">{t.run.firstShortfall.year}</span> : "None"}</td>
                <td className="num">{t.run.shortfallToday === 0 ? "—" : wholeMoney(t.run.shortfallToday, c)}</td>
                <td className="num">{wholeMoney(t.run.assetsAtEndToday, c)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="field-note">Both amounts are in today&apos;s money, for the whole plan, to the nearest pound.</p>

      <h3>Year by year</h3>
      <div className="toolbar">
        <label className="inline-select">
          Show{" "}
          <select value={view} onChange={(e) => setView(e.target.value)} data-testid="retirement-view">
            <option value="plan">Your plan</option>
            {report.tests.map((t) => <option key={t.key} value={t.key}>{t.label}</option>)}
          </select>
        </label>
        <button type="button" className="button button-secondary" onClick={onExport} data-testid="retirement-export">Export as CSV</button>
      </div>
      <RetirementChart years={r.years} currency={c} stops={stop && stop > localToday() ? taxYearStart(stop) : null} label={`${title}: ${verdict(r, doc)} The table below has the figures for every year.`} />
      <YearTable run={r} doc={doc} />

      <details data-testid="retirement-basis">
        <summary>What&apos;s counted, and what isn&apos;t</summary>
        <h4>Counted, at today&apos;s values</h4>
        <ul>{report.basis.counted.map((x) => <li key={`${x.name}-${x.as}`}>{x.name}: {wholeMoney(x.amount, c)}{x.as === "cash" ? "" : x.as === "locked" ? " (can't be used yet)" : ` (${DRAW_LABELS[x.as === "pension" ? "pensions" : "investments"].toLowerCase()})`}{x.from && `, from ${formatDate(x.from)}`}</li>)}</ul>
        {report.basis.leftOut.length > 0 && (
          <>
            <h4>Not counted</h4>
            <ul>{report.basis.leftOut.map((x) => <li key={x.name}>{x.name}: {x.reason}</li>)}</ul>
          </>
        )}
        <h4>Not worked out here</h4>
        <ul>
          <li>Tax on investment income and gains, and inheritance tax.</li>
          <li>Care costs, unless you add them as a planned cost in Goals &amp; plans.</li>
          <li>Selling your home or other belongings, unless you add the sale as planned income.</li>
          <li>Means-tested benefits such as Pension Credit.</li>
        </ul>
      </details>
    </div>
  );
}

/** §11.7: the retirement plan, its tests, and every year of it. */
export function RetirementTab({ session, onPay }: { session: OpenSnapshot; onPay: () => void }) {
  const doc = session.document;
  const controller = useSessionController();
  const { run, message, error, setMessage } = useRun();
  const [editing, setEditing] = useState(false);
  const needs = retirementNeeds(doc);
  const result = useMemo(() => {
    if (!doc.retirement || retirementNeeds(doc).length > 0) return null;
    try {
      const r = retirementReport(doc, retirementContext(doc, localToday()));
      return r.ready ? { report: r.report, problem: null } : null;
    } catch (e) {
      return { report: null, problem: messageOf(e) };
    }
  }, [doc]);
  const report = result?.report ?? null;
  const showForm = doc.retirement === null || editing;

  function exportCsv() {
    if (!controller || !report || !window.confirm(`${PRIVACY_NOTE}\n\nExport the retirement plan as CSV?`)) return;
    const name = `retirement-plan-${localToday()}.csv`;
    downloadText(name, retirementCsv(doc, report));
    const notUndoable = null;
    controller.apply(notUndoable, (d, at) => ({ doc: appendAudit(d, "report.exported", "Retirement plan exported.", at), value: null }));
    setMessage(`${name} was offered as a download. It is not encrypted: keep it somewhere private.`);
  }

  if (workers(doc).length === 0) {
    return (
      <section aria-labelledby="retirement-heading">
        <h2 id="retirement-heading">Retirement</h2>
        <p className="callout" data-testid="retirement-no-people">Add the adults in your household in <Link href="/accounts/#people">Statements &amp; accounts → People</Link> first.</p>
      </section>
    );
  }
  return (
    <section aria-labelledby="retirement-heading">
      <h2 id="retirement-heading">Retirement</h2>
      <p>Follow your money month by month: pay until you stop, then State Pension, other pensions and savings, with tax each year. Pensions are never used before you&apos;re allowed to.</p>
      <Feedback message={message} error={error} testId="retirement" />
      {doc.retirement && needs.length > 0 && (
        <div className="callout" data-testid="retirement-needs">
          <p>To work out your plan:</p>
          <ul>{needs.map((n) => <li key={n}>{n}</li>)}</ul>
          <button type="button" className="button button-secondary" onClick={onPay}>Go to Pay and tax</button>
        </div>
      )}
      {result?.problem && <p className="form-error" data-testid="retirement-problem">{result.problem}</p>}
      {report && <Notes items={report.basis.warnings} testId="retirement-warnings" />}
      {report && <Results doc={doc} report={report} onExport={exportCsv} />}
      {doc.retirement && !editing && (
        <>
          <h3>Your plan</h3>
          <ul data-testid="retirement-summary">
            {doc.retirement.people.map((p) => <li key={p.personId}>{nameOf(doc, p.personId as Id<"person">)} {p.workEnds <= localToday() ? "stopped" : "stops"} work on {formatDate(p.workEnds)}{p.reducedFrom && `, after working part-time at ${p.reducedPercent}% from ${formatDate(p.reducedFrom)}`}</li>)}
            <li>Living costs then: {doc.retirement.livingBasis === "plan" ? "what your plan spends now" : `${fmt((doc.retirement.essentialCosts ?? 0) + (doc.retirement.flexibleCosts ?? 0), doc.retirement.livingCurrency)} a year in today's money`}</li>
            <li>Returns: cash {doc.retirement.cashReturn}%, investments {doc.retirement.investmentReturn}%, pensions {doc.retirement.pensionReturn}%. Pay rises {doc.retirement.payGrowth}%. Inflation: {doc.planning.inflationRate === null ? "not set" : `${doc.planning.inflationRate}%`}</li>
          </ul>
          <div className="button-row">
            <button type="button" className="button" onClick={() => setEditing(true)} data-testid="plan-edit">Change your plan</button>
            <button
              type="button"
              className="button button-secondary"
              onClick={() => {
                if (window.confirm("Remove your retirement plan? Your pensions and pay stay. You can undo this.")) run("Remove retirement plan", (d, now) => ({ doc: removeRetirementPlan(d, now), value: null }), "Removed.");
              }}
              data-testid="plan-remove"
            >
              Remove
            </button>
          </div>
        </>
      )}
      {showForm && <PlanForm doc={doc} run={run} onDone={() => setEditing(false)} />}
      <Pensions doc={doc} run={run} />
    </section>
  );
}
