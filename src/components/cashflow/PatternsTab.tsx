"use client";

import { useMemo, useState } from "react";
import {
  completeMonths,
  PATTERN_LABELS,
  removeTagRule,
  saveTagRule,
  setSpendingType,
  SOURCE_LABELS,
  spendingPatterns,
  typeSpending,
  type Method,
  type PatternReport,
  type TypedPart,
  type WindowMonths,
} from "@/lib/cashflow";
import { formatMonthLabel, localToday, type LocalDate } from "@/lib/dates";
import { SPENDING_TYPES, type SpendingType, type WorkspaceDocument } from "@/lib/workspace/schema";
import { useSessionController } from "@/components/session/SessionProvider";
import { formatDate, plural } from "@/components/common/format";
import type { OpenSnapshot } from "@/components/categories/common";
import { fmt, MethodPicker, Money, PeriodPicker, useFlow, usePeriod } from "./common";

const month = (m: string) => formatMonthLabel(`${m}-01` as LocalDate);
const TYPE_HELP: Record<SpendingType, string> = {
  routine: "Normal month-to-month spending",
  irregular: "Predictable but not monthly: yearly bills, school fees, holidays",
  exceptional: "One-off: a sofa, a funeral, a car repair",
};

type Change = Parameters<NonNullable<ReturnType<typeof useSessionController>>["apply"]>[1];

function TagSelect({ x, busy, onTag }: { x: TypedPart; busy: boolean; onTag: (type: SpendingType | null, everyPayment: boolean) => void }) {
  const [every, setEvery] = useState(false);
  const current = x.source === "yours" ? (x.type as SpendingType) : "";
  return (
    <span className="button-row">
      <select
        aria-label={`Spending type for ${x.part.transaction.description}`}
        value={current}
        disabled={busy}
        onChange={(e) => onTag(e.target.value === "" ? null : (e.target.value as SpendingType), every)}
        data-testid="pattern-tag"
      >
        <option value="">{x.source === "yours" ? "Remove my tag" : "Tag as…"}</option>
        {SPENDING_TYPES.map((t) => (
          <option key={t} value={t} title={TYPE_HELP[t]}>{PATTERN_LABELS[t]}</option>
        ))}
      </select>
      <label className="checkbox">
        <input type="checkbox" checked={every} onChange={(e) => setEvery(e.target.checked)} data-testid="pattern-every" /> every payment to this payee
      </label>
    </span>
  );
}

function ItemsTable({ rows, busy, onTag, testId }: { rows: readonly TypedPart[]; busy: boolean; onTag: (x: TypedPart, type: SpendingType | null, every: boolean) => void; testId: string }) {
  return (
    <div className="table-wrap">
      <table className="table" data-testid={testId}>
        <thead>
          <tr>
            <th scope="col">Date</th>
            <th scope="col">Description</th>
            <th scope="col">Category</th>
            <th scope="col">Type</th>
            <th scope="col" className="num">Amount</th>
            <th scope="col"><span className="visually-hidden">Tag</span></th>
          </tr>
        </thead>
        <tbody>
          {rows.map((x) => (
            <tr key={`${x.part.transaction.id}-${x.part.partIndex ?? "all"}`} data-testid={`${testId}-row`}>
              <td>{formatDate(x.part.date)}</td>
              <td className="cell-wrap">{x.part.transaction.description}</td>
              <td>{x.part.category?.name ?? "—"}</td>
              <td>
                {PATTERN_LABELS[x.type]}
                {SOURCE_LABELS[x.source] && <div className="field-note">{SOURCE_LABELS[x.source]}</div>}
              </td>
              <td className="num"><Money minor={x.part.amount} currency={x.part.currency} /></td>
              <td><TagSelect x={x} busy={busy} onTag={(t, every) => onTag(x, t, every)} /></td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Report({ r }: { r: PatternReport }) {
  const c = r.currency;
  return (
    <section className="card" data-testid={`patterns-${c}`}>
      <h2>{c}</h2>
      <h3>In the period chosen (actual)</h3>
      <dl className="facts" data-testid="patterns-actual">
        {(["routine", "irregular", "exceptional", "undecided"] as const).map((t) => (
          <div key={t}>
            <dt>{PATTERN_LABELS[t]}</dt>
            <dd data-testid={`patterns-actual-${t}`}>{fmt(r.actual[t], c)}</dd>
          </div>
        ))}
        <div>
          <dt>Net spending</dt>
          <dd data-testid="patterns-actual-total">{fmt(r.actual.total, c)}</dd>
        </div>
      </dl>
      <h3>A normal month</h3>
      {r.normal.insufficient ? (
        <p className="muted" data-testid="patterns-insufficient">
          Not available: needs at least 3 complete months of statements ({r.normal.months.length} so far).
        </p>
      ) : (
        <>
          <p className="stat-line" data-testid="patterns-normal">
            Normal monthly spending: <strong>{fmt(r.normal.amount ?? 0, c)}</strong>
            {r.normal.untyped ? <span className="field-note"> (of which not typed yet: {fmt(r.normal.untyped, c)})</span> : null}
          </p>
          <p className="field-note" data-testid="patterns-basis">
            {r.normal.method === "median" ? "Median" : "Mean"} of {plural(r.normal.months.length, "complete month")}: {r.normal.months.map(month).join(", ")}.
            {r.normal.shortWindow && ` Fewer complete months than the ${r.normal.windowMonths} you chose.`} Left out: {fmt(r.normal.irregularExcluded, c)} predictable irregular and {fmt(r.normal.exceptionalExcluded, c)} exceptional spending.
          </p>
        </>
      )}
      <p className="stat-line" data-testid="patterns-allowance">
        Allowance for predictable irregular costs: <strong>{r.allowance.monthly === null ? "None known" : `${fmt(r.allowance.monthly, c)} a month`}</strong>
      </p>
      <p className="field-note">{r.allowance.note}</p>
      <h3>Normalised capacity (for planning, not what happened)</h3>
      {r.normalisedCapacity === null ? (
        <p className="muted" data-testid="patterns-capacity-none">Not available until there are 3 complete months.</p>
      ) : (
        <>
          <p className="stat-line" data-testid="patterns-capacity">
            <Money minor={r.normalisedCapacity} currency={c} /> a month
          </p>
          <p className="field-note">
            Normal income {fmt(r.normalIncome ?? 0, c)} − normal spending {fmt(r.normal.amount ?? 0, c)} − irregular allowance {fmt(r.allowance.monthly ?? 0, c)} − required debt {fmt(r.normalRequiredDebt ?? 0, c)}.
          </p>
        </>
      )}
    </section>
  );
}

/** §8.5: routine, predictable irregular and exceptional spending, and a normal month. */
export function PatternsTab({ session }: { session: OpenSnapshot }) {
  const doc: WorkspaceDocument = session.document;
  const controller = useSessionController();
  const flow = useFlow(doc);
  const period = usePeriod(doc);
  const [method, setMethod] = useState<Method | "">("");
  const [windowMonths, setWindow] = useState<WindowMonths | 0>(0);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const busy = session.busy !== null;
  const chosen = method !== "" && windowMonths !== 0;

  const reports = useMemo(
    () => (chosen && period.range ? spendingPatterns(doc, flow.parts, flow.series, { range: period.range, method, windowMonths, reconciliations: flow.reconciliations }) : []),
    [chosen, doc, flow, period.range, method, windowMonths],
  );
  const untyped = useMemo(() => {
    if (!period.range) return [];
    const range = period.range;
    const earliest = flow.parts.reduce<LocalDate | null>((m, p) => (m === null || p.date < m ? p.date : m), null);
    const history = completeMonths(doc, windowMonths === 0 ? localToday() : range.to, windowMonths || 3, flow.reconciliations, earliest);
    return typeSpending(doc, flow.parts, flow.series, history)
      .filter((x) => x.part.date >= range.from && x.part.date <= range.to && (x.type === "undecided" || x.source === "yours"))
      .sort((a, b) => a.part.amount - b.part.amount);
  }, [doc, flow, period.range, windowMonths]);

  function run(label: string, change: Change, done: string) {
    if (!controller) return;
    const result = controller.apply(label, change);
    setError(result.ok ? null : result.message);
    setMessage(result.ok ? done : null);
  }

  function tag(x: TypedPart, type: SpendingType | null, every: boolean) {
    const t = x.part.transaction;
    if (every && type) {
      run("Tag a payee", (d, now) => ({ doc: saveTagRule(d, t.description, x.part.amount < 0 ? "out" : "in", type, now).doc, value: null }), `Every payment like "${t.description}" is now ${PATTERN_LABELS[type].toLowerCase()}.`);
    } else {
      run("Tag spending", (d, now) => ({ doc: setSpendingType(d, [t.id], type, now), value: null }), type ? `Tagged ${PATTERN_LABELS[type].toLowerCase()}.` : "Your tag was removed.");
    }
  }

  return (
    <>
      <p className="field-note">
        Each spending row is routine, predictable irregular or exceptional. Your own tag wins, then your payee tags, then regular payments (monthly ones are routine, yearly and quarterly ones predictable irregular), then history (spent in most months). Everything else stays &quot;not typed yet&quot; and counts as routine in a normal month, shown separately so you can see how much is a guess.
      </p>
      {message && <p className="field-note" role="status" data-testid="patterns-message">{message}</p>}
      {error && <p className="form-error" role="alert" data-testid="patterns-error">{error}</p>}
      {period.months.length === 0 ? (
        <p className="muted">No transactions yet.</p>
      ) : (
        <>
          <PeriodPicker period={period} testId="patterns-period" />
          <MethodPicker method={method} window={windowMonths} onMethod={setMethod} onWindow={setWindow} testId="patterns-method" />
          {!chosen ? (
            <p className="muted" data-testid="patterns-choose">Choose the months to use and how to find a typical month. Nothing is worked out until you choose: there is no default.</p>
          ) : reports.length === 0 ? (
            <p className="muted" data-testid="patterns-none">No spending in this period.</p>
          ) : (
            <div className="cards">
              {reports.map((r) => (
                <Report key={r.currency} r={r} />
              ))}
            </div>
          )}
          {reports.some((r) => r.items.length > 0) && (
            <>
              <h2>Predictable irregular and exceptional items</h2>
              <ItemsTable rows={reports.flatMap((r) => r.items)} busy={busy} onTag={tag} testId="patterns-items" />
            </>
          )}
          <h2>Not typed yet, or tagged by you</h2>
          {untyped.length === 0 ? (
            <p className="muted" data-testid="patterns-untyped-none">Nothing to tag in this period.</p>
          ) : (
            <>
              <p className="field-note">{plural(untyped.length, "row")}. The largest come first.</p>
              <ItemsTable rows={untyped.slice(0, 100)} busy={busy} onTag={tag} testId="patterns-untyped" />
            </>
          )}
        </>
      )}
      <h2>Payee tags</h2>
      {doc.spendingTypeRules.length === 0 ? (
        <p className="muted" data-testid="tag-rules-none">None yet. Tick &quot;every payment to this payee&quot; when tagging to add one.</p>
      ) : (
        <ul className="comments-list" data-testid="tag-rules">
          {doc.spendingTypeRules.map((r) => (
            <li key={r.id} data-testid="tag-rule">
              Payments {r.direction === "in" ? "from" : "to"} <strong>{r.payeeKey}</strong>: {PATTERN_LABELS[r.type]}{" "}
              <button type="button" className="button button-secondary" disabled={busy} onClick={() => run("Remove a payee tag", (d, now) => ({ doc: removeTagRule(d, r.id, now), value: null }), "Payee tag removed.")} data-testid="tag-rule-remove">
                Remove
              </button>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
