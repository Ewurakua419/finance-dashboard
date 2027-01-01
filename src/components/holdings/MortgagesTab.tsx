"use client";

import { useMemo, useState, type FormEvent } from "react";
import { daysInMonth, fromParts, isLocalDate, toParts, type LocalDate } from "@/lib/dates";
import {
  addDebtEvent,
  compareOptions,
  DEBT_TYPE_LABELS,
  effectiveValuations,
  HELP_SIGNPOST,
  instalmentSuggestions,
  positionAt,
  removeDebtEvent,
  schedule,
  seriesViews,
  stressTest,
  updateDebt,
  type DebtInput,
  type OptionResult,
  type PositionContext,
  type ScheduleRow,
  type StressResult,
} from "@/lib/holdings";
import type { DebtEventKind, Liability, WorkspaceDocument } from "@/lib/workspace/schema";
import type { OpenSnapshot } from "@/components/categories/common";
import { formatDate } from "@/components/common/format";
import { amountOrNull, Feedback, fmt, fmtOrDash, today, useContext, useRun } from "./common";
import { RatesEditor } from "./HoldingEditors";

type Run = ReturnType<typeof useRun>["run"];

const EVENT_LABELS: Record<DebtEventKind, string> = {
  overpayment: "Overpayment (lump sum)",
  "payment-holiday": "Payment holiday",
  "instalment-change": "New monthly payment",
  "fee-paid": "Fee paid separately",
  "fee-added": "Fee added to the balance",
};

const BASIS_LABELS: Record<ScheduleRow["paymentBasis"], string> = {
  actual: "Seen in statements",
  assumed: "Assumed paid",
  holiday: "Payment holiday",
  projected: "Projected",
};

const REPAYMENT_LABELS = { repayment: "Repayment", "interest-only": "Interest only", mixed: "Part repayment, part interest only" } as const;

function addMonths(date: LocalDate, months: number): LocalDate {
  const { year, month, day } = toParts(date);
  const total = year * 12 + (month - 1) + months;
  const y = Math.floor(total / 12);
  const m = (total % 12) + 1;
  return fromParts(y, m, Math.min(day, daysInMonth(y, m)));
}

const dateOr = (s: string, fallback: LocalDate): LocalDate => (isLocalDate(s) ? (s as LocalDate) : fallback);

/** The debt as its own input, so one field can change and every other detail is kept. */
export function debtInputOf(l: Liability, change: Partial<NonNullable<DebtInput["terms"]>>): DebtInput {
  const t = l.terms;
  return {
    type: l.type,
    nickname: l.nickname,
    provider: l.provider ?? "",
    currency: l.currency,
    ownerIds: l.ownerIds,
    accountId: l.accountId,
    inHousehold: l.inHousehold,
    status: l.status,
    openedOn: l.openedOn,
    closedOn: l.closedOn,
    propertyId: l.propertyId,
    terms: t
      ? {
          repayment: t.repayment,
          interestOnlyPart: t.interestOnlyPart,
          instalment: t.instalment,
          paymentDay: t.paymentDay,
          firstPaymentDate: t.firstPaymentDate,
          maturityDate: t.maturityDate,
          interestMethod: t.interestMethod,
          overpaymentAllowance: t.overpaymentAllowance,
          earlyRepaymentCharge: t.earlyRepaymentCharge,
          earlyRepaymentUntil: t.earlyRepaymentUntil,
          paymentSeriesId: t.paymentSeriesId,
          ...change,
        }
      : null,
  };
}

function Terms({ debt }: { debt: Liability }) {
  const t = debt.terms;
  if (!t) return <p className="callout" data-testid="terms-missing">No terms are recorded for this loan yet. Add them with Edit details on the Assets and debts tab to see its schedule.</p>;
  return (
    <dl className="facts" data-testid="loan-terms">
      <dt>Type</dt>
      <dd>{REPAYMENT_LABELS[t.repayment]}{t.interestOnlyPart !== null && ` (${fmt(t.interestOnlyPart, debt.currency)} interest only)`}</dd>
      <dt>Monthly payment</dt>
      <dd>{t.instalment !== null ? fmt(t.instalment, debt.currency) : "Worked out from balance, rate and term"}{t.paymentDay !== null && `, on day ${t.paymentDay}`}</dd>
      <dt>Ends</dt>
      <dd>{t.maturityDate ? formatDate(t.maturityDate) : "Not recorded"}</dd>
      <dt>Interest worked out</dt>
      <dd>{t.interestMethod === "monthly" ? "Monthly (rate ÷ 12)" : t.interestMethod === "daily" ? "Daily" : "Not known (monthly assumed)"}</dd>
      <dt>Early repayment</dt>
      <dd>{t.earlyRepaymentCharge ? `${t.earlyRepaymentCharge}% charge until ${formatDate(t.earlyRepaymentUntil)}` : "No charge recorded"}{t.overpaymentAllowance && `; ${t.overpaymentAllowance}% a year allowed without charge`}</dd>
    </dl>
  );
}

function PaymentLink({ doc, debt, run }: { doc: WorkspaceDocument; debt: Liability; run: Run }) {
  const series = useMemo(() => seriesViews(doc, today()), [doc]);
  const forType = debt.type === "mortgage" || debt.type === "secured-loan" ? "mortgage" : "loan";
  const suggestions = useMemo(() => instalmentSuggestions(doc, series, forType), [doc, series, forType]);
  const t = debt.terms;
  if (!t) return null;
  const linked = t.paymentSeriesId ? series.find((s) => s.seriesId === t.paymentSeriesId) : undefined;
  if (linked) {
    return (
      <div className="callout" data-testid="payment-linked">
        Paid by the regular payment <strong>{linked.name}</strong>. Those bank payments count as paying this loan, not as a second expense.{" "}
        <button type="button" className="button button-secondary" onClick={() => run("Unlink a loan payment", (d, now) => ({ doc: updateDebt(d, debt.id, debtInputOf(debt, { paymentSeriesId: null }), now), value: null }), "Unlinked.")} data-testid="payment-unlink">Unlink</button>
      </div>
    );
  }
  const usable = suggestions.filter((s) => s.series.seriesId !== null && s.series.currency === debt.currency);
  if (usable.length === 0) return <p className="field-note" data-testid="payment-none">No regular payment that looks like this loan&apos;s instalment has been confirmed under Cash flow → Regular payments.</p>;
  return (
    <div data-testid="payment-suggestions">
      <p className="field-note">These confirmed regular payments look like this loan&apos;s instalment. Nothing is linked until you accept one.</p>
      <ul className="comments-list">
        {usable.map((s) => (
          <li key={s.series.key} data-testid="payment-suggestion">
            <strong>{s.series.name}</strong> {fmt(s.amount, debt.currency)} a month{s.paymentDay !== null && ` around day ${s.paymentDay}`} <span className="muted">({s.evidence})</span>{" "}
            <button
              type="button"
              className="button button-secondary"
              onClick={() =>
                run(
                  "Link a loan payment",
                  (d, now) => ({ doc: updateDebt(d, debt.id, debtInputOf(debt, { paymentSeriesId: s.series.seriesId, instalment: t.instalment ?? s.amount, paymentDay: t.paymentDay ?? s.paymentDay }), now), value: null }),
                  `${s.series.name} now pays ${debt.nickname}.`,
                )
              }
              data-testid="payment-accept"
            >
              This pays the loan
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

function Events({ debt, run }: { debt: Liability; run: Run }) {
  const [kind, setKind] = useState<DebtEventKind>("overpayment");
  const [date, setDate] = useState<string>(today());
  const [amount, setAmount] = useState("");
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  const t = debt.terms;
  if (!t) return null;
  function add(event: FormEvent) {
    event.preventDefault();
    try {
      const minor = kind === "payment-holiday" ? null : amountOrNull(amount, debt.currency, "the amount");
      if (kind !== "payment-holiday" && minor === null) throw new Error("Enter the amount.");
      const ok = run("Record a loan change", (d, now) => ({ doc: addDebtEvent(d, debt.id, { date: dateOr(date, today()), kind, amount: minor, note }, now), value: null }), `${EVENT_LABELS[kind]} recorded.`);
      if (ok) {
        setAmount("");
        setNote("");
        setError(null);
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }
  return (
    <div data-testid="loan-events">
      {t.events.length > 0 && (
        <table className="table table-compact">
          <thead>
            <tr><th scope="col">Date</th><th scope="col">Change</th><th scope="col" className="num">Amount</th><th scope="col"><span className="visually-hidden">Actions</span></th></tr>
          </thead>
          <tbody>
            {t.events.map((e) => (
              <tr key={e.id} data-testid="event-row">
                <td>{formatDate(e.date)}</td>
                <td>{EVENT_LABELS[e.kind]}{e.note && <div className="field-note">{e.note}</div>}</td>
                <td className="num">{fmtOrDash(e.amount, debt.currency)}</td>
                <td><button type="button" className="button button-secondary" onClick={() => run("Remove a loan change", (d, now) => ({ doc: removeDebtEvent(d, debt.id, e.id, now), value: null }), "Change removed.")} data-testid="event-remove">Remove</button></td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <form className="toolbar" onSubmit={add} noValidate>
        {error && <p className="form-error" role="alert">{error}</p>}
        <label className="inline-select">Change <select value={kind} onChange={(e) => setKind(e.target.value as DebtEventKind)} data-testid="event-kind">{(Object.keys(EVENT_LABELS) as DebtEventKind[]).map((k) => <option key={k} value={k}>{EVENT_LABELS[k]}</option>)}</select></label>
        <label className="inline-select">On <input type="date" value={date} onChange={(e) => setDate(e.target.value)} data-testid="event-date" /></label>
        {kind !== "payment-holiday" && <label className="inline-select">Amount <input inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} data-testid="event-amount" /></label>}
        <label className="inline-select">Note <input value={note} maxLength={200} onChange={(e) => setNote(e.target.value)} /></label>
        <button type="submit" className="button button-secondary" data-testid="event-add">Add change</button>
      </form>
    </div>
  );
}

type View = "monthly" | "annual";

function ScheduleView({ doc, debt, context }: { doc: WorkspaceDocument; debt: Liability; context: PositionContext }) {
  const [view, setView] = useState<View>("annual");
  const [full, setFull] = useState(false);
  const now = today();
  const paid = context.payments?.get(debt.id);
  const s = useMemo(() => {
    // One month past the end date, so a balance left at the end is reported rather than cut off.
    const until = full ? addMonths(debt.terms?.maturityDate ?? addMonths(now, 480), 1) : addMonths(now, 24);
    return schedule(debt, effectiveValuations(doc, debt.id), { until, today: now, payments: paid?.seen ?? [], paymentsCoverUntil: paid?.coverUntil ?? null, maxMonths: 600 });
  }, [doc, debt, full, now, paid]);
  const years = useMemo(() => {
    const map = new Map<string, { interest: number; payments: number; principal: number; closing: number; projected: boolean }>();
    for (const r of s.rows) {
      const y = r.date.slice(0, 4);
      const cur = map.get(y) ?? { interest: 0, payments: 0, principal: 0, closing: 0, projected: false };
      map.set(y, { interest: cur.interest + r.interest, payments: cur.payments + r.payment, principal: cur.principal + r.requiredPrincipal + r.overpayment, closing: r.closing, projected: cur.projected || r.paymentBasis === "projected" });
    }
    return [...map.entries()];
  }, [s]);
  const c = debt.currency;
  return (
    <div data-testid="schedule">
      <div className="toolbar">
        <label className="inline-select">Show <select value={view} onChange={(e) => setView(e.target.value as View)} data-testid="schedule-view"><option value="annual">By year</option><option value="monthly">Month by month</option></select></label>
        <label className="checkbox"><input type="checkbox" checked={full} onChange={(e) => setFull(e.target.checked)} data-testid="schedule-full" /> The whole term (otherwise the next two years)</label>
      </div>
      {s.anchor ? (
        <p className="field-note" data-testid="schedule-anchor">Starts from {fmt(s.anchor.amount, c)} on {formatDate(s.anchor.date)}. {s.method}. Figures after today are estimates until your lender confirms them.</p>
      ) : (
        <p className="callout" data-testid="schedule-no-anchor">Record a balance for this loan to see its schedule.</p>
      )}
      {s.stoppedReason && <p className="callout" data-testid="schedule-stopped">Stops here: {s.stoppedReason}</p>}
      {s.negativeAmortisation && <p className="callout" data-testid="schedule-negative">The payment doesn&apos;t cover the interest in some months, so the balance grows.</p>}
      {s.balanceDueAtEnd !== null && <p className="callout" data-testid="schedule-due-at-end">{fmt(s.balanceDueAtEnd, c)} is still owed at the end of the term on the interest-only part. Plan how it will be repaid.</p>}
      {s.reanchors.map((r) => (
        <p key={r.date} className="field-note" data-testid="schedule-reanchor">{formatDate(r.date)}: {r.explanation}</p>
      ))}
      {s.rows.length > 0 && (
        <div className="table-wrap">
          {view === "annual" ? (
            <table className="table table-compact" data-testid="schedule-annual">
              <thead><tr><th scope="col">Year</th><th scope="col" className="num">Paid</th><th scope="col" className="num">Interest</th><th scope="col" className="num">Off the balance</th><th scope="col" className="num">Balance at year end</th></tr></thead>
              <tbody>
                {years.map(([y, v]) => (
                  <tr key={y}><th scope="row">{y}{v.projected && <span className="muted"> (estimate)</span>}</th><td className="num">{fmt(v.payments, c)}</td><td className="num">{fmt(v.interest, c)}</td><td className="num">{fmt(v.principal, c)}</td><td className="num">{fmt(v.closing, c)}</td></tr>
                ))}
              </tbody>
            </table>
          ) : (
            <table className="table table-compact" data-testid="schedule-monthly">
              <thead><tr><th scope="col">Date</th><th scope="col" className="num">Opening</th><th scope="col" className="num">Rate</th><th scope="col" className="num">Interest</th><th scope="col" className="num">Payment</th><th scope="col" className="num">Closing</th><th scope="col">Basis</th></tr></thead>
              <tbody>
                {s.rows.map((r) => (
                  <tr key={r.date} data-testid="schedule-row" data-basis={r.paymentBasis}>
                    <th scope="row">{formatDate(r.date)}</th>
                    <td className="num">{fmt(r.opening, c)}</td>
                    <td className="num">{r.rate}%</td>
                    <td className="num">{fmt(r.interest, c)}</td>
                    <td className="num">{fmt(r.payment, c)}{r.overpayment > 0 && <div className="field-note">incl. {fmt(r.overpayment, c)} extra</div>}</td>
                    <td className="num">{fmt(r.closing, c)}</td>
                    <td>{BASIS_LABELS[r.paymentBasis]}{r.note && <div className="field-note">{r.note}</div>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      )}
      {s.rows.length > 0 && (
        <p className="stat-line" data-testid="schedule-totals">
          Over these dates: {fmt(s.totals.payments, c)} paid, {fmt(s.totals.interest, c)} interest{s.totals.feesAdded + s.totals.feesPaid > 0 && `, ${fmt(s.totals.feesAdded + s.totals.feesPaid, c)} fees`}.
          {s.payoffDate && ` Paid off ${formatDate(s.payoffDate)}.`}
        </p>
      )}
    </div>
  );
}

function Compare({ doc, debt, context }: { doc: WorkspaceDocument; debt: Liability; context: PositionContext }) {
  const [monthly, setMonthly] = useState("");
  const [lump, setLump] = useState("");
  const [lumpDate, setLumpDate] = useState<string>(today());
  const [rate, setRate] = useState("");
  const [term, setTerm] = useState("");
  const [fee, setFee] = useState("");
  const [feeAdded, setFeeAdded] = useState(false);
  const [refiFrom, setRefiFrom] = useState<string>("");
  const [invest, setInvest] = useState("");
  const [horizon, setHorizon] = useState("5");
  const [results, setResults] = useState<OptionResult[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const c = debt.currency;
  function compare(event: FormEvent) {
    event.preventDefault();
    try {
      const now = today();
      const paid = context.payments?.get(debt.id);
      const years = Number(horizon);
      if (!Number.isInteger(years) || years < 1 || years > 40) throw new Error("Compare over 1 to 40 years.");
      const cash = positionAt(doc, now, context).cash;
      const refinance = rate.trim()
        ? {
            from: dateOr(refiFrom, debt.terms?.ratePeriods.find((p) => p.until && p.until >= now)?.until ?? now),
            annualRate: rate.trim(),
            termMonths: term.trim() ? Math.round(Number(term) * 12) : null,
            fee: amountOrNull(fee, c, "the fee") ?? 0,
            feeAdded,
          }
        : null;
      if (refinance && refinance.termMonths !== null && !(refinance.termMonths > 0)) throw new Error("Enter the new term in years, like 20.");
      setResults(
        compareOptions(debt, effectiveValuations(doc, debt.id), {
          today: now,
          horizonMonths: years * 12,
          extraMonthly: amountOrNull(monthly, c, "the extra each month") ?? 0,
          lumpSum: amountOrNull(lump, c, "the lump sum") ?? 0,
          lumpSumDate: dateOr(lumpDate, now),
          refinance,
          investReturn: invest.trim() || null,
          cashAvailable: cash.uncommitted,
          payments: paid?.seen ?? [],
          paymentsCoverUntil: paid?.coverUntil ?? null,
        }),
      );
      setError(null);
    } catch (e) {
      setResults(null);
      setError(e instanceof Error ? e.message : String(e));
    }
  }
  return (
    <div data-testid="compare">
      <p className="field-note">Use the same money in each option and see where you&apos;d be. Returns on investing are your assumption, not a forecast. This is a comparison, not advice.</p>
      <form className="toolbar" onSubmit={compare} noValidate>
        <label className="inline-select">Extra each month <input className="input-short" inputMode="decimal" value={monthly} onChange={(e) => setMonthly(e.target.value)} data-testid="compare-monthly" /></label>
        <label className="inline-select">Lump sum <input className="input-short" inputMode="decimal" value={lump} onChange={(e) => setLump(e.target.value)} data-testid="compare-lump" /></label>
        <label className="inline-select">paid on <input type="date" value={lumpDate} onChange={(e) => setLumpDate(e.target.value)} /></label>
        <label className="inline-select">New rate % <input className="input-short" value={rate} onChange={(e) => setRate(e.target.value)} data-testid="compare-rate" /></label>
        <label className="inline-select">from <input type="date" value={refiFrom} onChange={(e) => setRefiFrom(e.target.value)} /></label>
        <label className="inline-select">New term (years) <input className="input-short" value={term} onChange={(e) => setTerm(e.target.value)} /></label>
        <label className="inline-select">Fee <input className="input-short" inputMode="decimal" value={fee} onChange={(e) => setFee(e.target.value)} /></label>
        <label className="checkbox"><input type="checkbox" checked={feeAdded} onChange={(e) => setFeeAdded(e.target.checked)} /> Fee added to the loan</label>
        <label className="inline-select">Assumed return % a year <input className="input-short" value={invest} onChange={(e) => setInvest(e.target.value)} data-testid="compare-invest" /></label>
        <label className="inline-select">Over (years) <input className="input-short" value={horizon} onChange={(e) => setHorizon(e.target.value)} data-testid="compare-horizon" /></label>
        <button type="submit" className="button" data-testid="compare-run">Compare</button>
      </form>
      {error && <p className="form-error" role="alert" data-testid="compare-error">{error}</p>}
      {results && (
        <div className="table-wrap">
          <table className="table table-compact" data-testid="compare-table">
            <thead><tr><th scope="col">Option</th><th scope="col" className="num">First payment</th><th scope="col" className="num">Interest</th><th scope="col" className="num">Charges and fees</th><th scope="col">Paid off</th><th scope="col" className="num">Net at the end</th><th scope="col" className="num">Uncommitted cash left</th></tr></thead>
            <tbody>
              {results.map((r) => (
                <tr key={r.key} data-testid="compare-row" data-key={r.key} data-available={r.available}>
                  <th scope="row">{r.label}{r.reason && <div className="field-note">{r.reason}</div>}{r.notes.map((n) => <div key={n} className="field-note">{n}</div>)}</th>
                  <td className="num">{r.available ? fmtOrDash(r.firstPayment, c) : "—"}</td>
                  <td className="num">{r.available ? fmt(r.interest, c) : "—"}{r.interestSaved !== null && r.interestSaved > 0 && <div className="field-note">{fmt(r.interestSaved, c)} less</div>}</td>
                  <td className="num">{r.available ? fmt(r.fees + r.earlyRepaymentCharges, c) : "—"}</td>
                  <td>{r.payoffDate ? formatDate(r.payoffDate) : "—"}{r.monthsSaved !== null && r.monthsSaved > 0 && <div className="field-note">{r.monthsSaved} months sooner</div>}</td>
                  <td className="num" data-testid="compare-net">{r.available ? fmtOrDash(r.netAtHorizon, c) : "—"}</td>
                  <td className="num">{r.available ? fmtOrDash(r.cashBuffer, c) : "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

function Stress({ doc, debt, context }: { doc: WorkspaceDocument; debt: Liability; context: PositionContext }) {
  const [rise, setRise] = useState("2");
  const [income, setIncome] = useState("");
  const [essentials, setEssentials] = useState("");
  const [drop, setDrop] = useState("0");
  const [extra, setExtra] = useState("");
  const [result, setResult] = useState<StressResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const c = debt.currency;
  function test(event: FormEvent) {
    event.preventDefault();
    try {
      if (!/^\d{1,2}(\.\d{1,2})?$/.test(rise.trim())) throw new Error("Enter the rise in percentage points, like 2 or 1.5.");
      const dropN = Number(drop || "0");
      if (!Number.isInteger(dropN) || dropN < 0 || dropN > 100) throw new Error("Enter the income drop as a whole percentage from 0 to 100.");
      const paid = context.payments?.get(debt.id);
      setResult(
        stressTest(debt, effectiveValuations(doc, debt.id), {
          today: today(),
          rateRise: rise.trim(),
          monthlyIncome: amountOrNull(income, c, "monthly take-home income"),
          monthlyEssentials: amountOrNull(essentials, c, "monthly essential spending"),
          incomeDropPercent: dropN,
          extraMonthlyCost: amountOrNull(extra, c, "the extra monthly cost") ?? 0,
          payments: paid?.seen ?? [],
          paymentsCoverUntil: paid?.coverUntil ?? null,
        }),
      );
      setError(null);
    } catch (e) {
      setResult(null);
      setError(e instanceof Error ? e.message : String(e));
    }
  }
  return (
    <div data-testid="stress">
      <form className="toolbar" onSubmit={test} noValidate>
        <label className="inline-select">Rate rise (points) <input className="input-short" value={rise} onChange={(e) => setRise(e.target.value)} data-testid="stress-rise" /></label>
        <label className="inline-select">Take-home a month <input className="input-short" inputMode="decimal" value={income} onChange={(e) => setIncome(e.target.value)} data-testid="stress-income" /></label>
        <label className="inline-select">Essentials a month <input className="input-short" inputMode="decimal" value={essentials} onChange={(e) => setEssentials(e.target.value)} data-testid="stress-essentials" /></label>
        <label className="inline-select">Income drop % <input className="input-short" value={drop} onChange={(e) => setDrop(e.target.value)} data-testid="stress-drop" /></label>
        <label className="inline-select">Extra costs a month <input className="input-short" inputMode="decimal" value={extra} onChange={(e) => setExtra(e.target.value)} /></label>
        <button type="submit" className="button" data-testid="stress-run">Test</button>
      </form>
      {error && <p className="form-error" role="alert" data-testid="stress-error">{error}</p>}
      {result && (
        <div data-testid="stress-result">
          {result.reason && <p className="callout">{result.reason}</p>}
          {result.text && <p className="stat-line" data-testid="stress-text">{result.text}</p>}
          {result.signpost && <p className="callout" data-testid="stress-signpost">{result.signpost}</p>}
        </div>
      )}
      {!result?.signpost && <p className="field-note">{HELP_SIGNPOST}</p>}
    </div>
  );
}

/** §10: each mortgage or loan's terms, payment link, rates, changes, schedule, options and stress tests. */
export function MortgagesTab({ session }: { session: OpenSnapshot }) {
  const doc = session.document;
  const context = useContext(doc);
  const { run, message, error } = useRun();
  const loans = doc.liabilities.filter((l) => l.type !== "credit-card" && l.type !== "overdraft");
  const [chosen, setChosen] = useState<string>(loans[0]?.id ?? "");
  const debt = loans.find((l) => l.id === chosen) ?? loans[0];
  return (
    <section aria-labelledby="mortgages-heading">
      <h2 id="mortgages-heading">Mortgages and loans</h2>
      {!debt ? (
        <p className="muted" data-testid="mortgages-empty">No mortgages or loans recorded yet. Add one on the Assets and debts tab.</p>
      ) : (
        <>
          <label className="inline-select">
            Loan{" "}
            <select value={debt.id} onChange={(e) => setChosen(e.target.value)} data-testid="mortgage-choose">
              {loans.map((l) => (
                <option key={l.id} value={l.id}>{l.nickname} ({DEBT_TYPE_LABELS[l.type]})</option>
              ))}
            </select>
          </label>
          <Feedback message={message} error={error} testId="mortgages" />
          <h3>Terms</h3>
          <Terms debt={debt} />
          <PaymentLink doc={doc} debt={debt} run={run} />
          {debt.terms && (
            <>
              <h3>Interest rates</h3>
              <RatesEditor key={`${debt.id}-${debt.updatedAt}`} holding={debt} run={run} />
              <h3>Overpayments, holidays and fees</h3>
              <Events key={debt.id} debt={debt} run={run} />
              <h3>Schedule</h3>
              <ScheduleView doc={doc} debt={debt} context={context} />
              <h3>Compare options</h3>
              <Compare key={`c-${debt.id}`} doc={doc} debt={debt} context={context} />
              <h3>What if rates rise or income falls?</h3>
              <Stress key={`s-${debt.id}`} doc={doc} debt={debt} context={context} />
            </>
          )}
        </>
      )}
    </section>
  );
}
