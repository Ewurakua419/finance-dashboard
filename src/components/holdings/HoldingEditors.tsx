"use client";

import { useState, type FormEvent } from "react";
import { isLocalDate, type LocalDate } from "@/lib/dates";
import {
  ASSET_CLASS_LABELS,
  correctValue,
  effectiveValuations,
  recordValue,
  setInvestmentLines,
  setRates,
  VALUATION_SOURCE_LABELS,
  type HoldingId,
  type LineInput,
  type RateInput,
} from "@/lib/holdings";
import type { Asset, AssetClass, Liability, RateKind, RateSource, Valuation, ValuationSource, WorkspaceDocument } from "@/lib/workspace/schema";
import { formatDate } from "@/components/common/format";
import { amountOrNull, fmt, Options, today, toInput, type Change } from "./common";

type Run = (label: string | null, change: Change, done: string) => boolean;
const dateOr = (s: string): LocalDate => (isLocalDate(s) ? (s as LocalDate) : today());

/** "Update value / balance": a new dated observation, pre-filled with the latest amount. Or a correction of one. */
export function ValueForm({ holding, correcting, run, onDone, owed }: { holding: Asset | Liability; correcting: Valuation | null; run: Run; onDone: () => void; owed: boolean }) {
  const [amount, setAmount] = useState(toInput(correcting?.amount ?? null, holding.currency));
  const [date, setDate] = useState<string>(correcting?.date ?? today());
  const [source, setSource] = useState<ValuationSource>(correcting?.source ?? (owed ? "lender" : "owner"));
  const [note, setNote] = useState(correcting?.note ?? "");
  const [error, setError] = useState<string | null>(null);
  function submit(event: FormEvent) {
    event.preventDefault();
    try {
      const minor = amountOrNull(amount, holding.currency, owed ? "the balance owed" : "the value");
      if (minor === null) throw new Error(`Enter ${owed ? "the balance owed" : "the value"}.`);
      const input = { date: dateOr(date), amount: minor, source, note };
      const ok = correcting
        ? run("Correct a value", (d, now) => ({ doc: correctValue(d, correcting.id, input, now).doc, value: null }), "Value corrected. The original is kept in the history.")
        : run(owed ? "Update a balance" : "Update a value", (d, now) => ({ doc: recordValue(d, holding.id as HoldingId, input, now).doc, value: null }), `${owed ? "Balance" : "Value"} of ${holding.nickname} recorded for ${formatDate(input.date)}.`);
      if (ok) onDone();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }
  return (
    <form className="toolbar" onSubmit={submit} noValidate data-testid="value-form">
      {error && <p className="form-error" role="alert">{error}</p>}
      <label className="inline-select">{owed ? "Balance owed" : "Value"} <input inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} data-testid="value-amount" /></label>
      <label className="inline-select">On <input type="date" value={date} onChange={(e) => setDate(e.target.value)} data-testid="value-date" /></label>
      <label className="inline-select">From <select value={source} onChange={(e) => setSource(e.target.value as ValuationSource)} data-testid="value-source"><Options labels={VALUATION_SOURCE_LABELS} /></select></label>
      <label className="inline-select">Note <input value={note} maxLength={200} onChange={(e) => setNote(e.target.value)} /></label>
      <button type="submit" className="button button-secondary" data-testid="value-save">{correcting ? "Save correction" : "Save"}</button>
      <button type="button" className="button button-secondary" onClick={onDone}>Cancel</button>
    </form>
  );
}

/** Every recorded value, newest first; corrected ones stay visible, marked. */
export function History({ doc, holding, run }: { doc: WorkspaceDocument; holding: Asset | Liability; run: Run }) {
  const [correcting, setCorrecting] = useState<Valuation | null>(null);
  const effective = new Set(effectiveValuations(doc, holding.id as HoldingId).map((v) => v.id));
  const all = doc.valuations.filter((v) => v.holdingId === holding.id).sort((a, b) => (a.date === b.date ? (a.createdAt < b.createdAt ? 1 : -1) : a.date < b.date ? 1 : -1));
  if (all.length === 0) return <p className="muted">No values recorded yet.</p>;
  return (
    <div data-testid="value-history">
      <table className="table table-compact">
        <thead>
          <tr><th scope="col">Date</th><th scope="col" className="num">Amount</th><th scope="col">Source</th><th scope="col">Status</th><th scope="col"><span className="visually-hidden">Actions</span></th></tr>
        </thead>
        <tbody>
          {all.map((v) => (
            <tr key={v.id} data-testid="history-row" data-in-use={effective.has(v.id)}>
              <td>{formatDate(v.date)}</td>
              <td className="num">{fmt(v.amount, holding.currency)}</td>
              <td>{VALUATION_SOURCE_LABELS[v.source]}{v.note && <div className="field-note">{v.note}</div>}</td>
              <td>{effective.has(v.id) ? (v.corrects ? "In use (a correction)" : "In use") : "Corrected"}</td>
              <td>{effective.has(v.id) && <button type="button" className="button button-secondary" onClick={() => setCorrecting(v)} data-testid="history-correct">Correct</button>}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {correcting && <ValueForm holding={holding} correcting={correcting} run={run} onDone={() => setCorrecting(null)} owed={"terms" in holding} />}
    </div>
  );
}

interface RateDraft {
  readonly key: string;
  readonly from: string;
  readonly until: string;
  readonly kind: RateKind;
  readonly annualRate: string;
  readonly source: RateSource;
  readonly note: string;
}

/** Dated rate periods: a rate is never assumed to last for ever; an unknown later rate stays blank. */
export function RatesEditor({ holding, run }: { holding: Asset | Liability; run: Run }) {
  const periods = "rates" in holding ? holding.rates : (holding.terms?.ratePeriods ?? []);
  const [rows, setRows] = useState<RateDraft[]>(periods.map((p) => ({ key: p.id, from: p.from, until: p.until ?? "", kind: p.kind, annualRate: p.annualRate ?? "", source: p.source, note: p.note })));
  const set = (key: string, patch: Partial<RateDraft>) => setRows(rows.map((r) => (r.key === key ? { ...r, ...patch } : r)));
  function save(event: FormEvent) {
    event.preventDefault();
    const input: RateInput[] = rows.map((r) => ({ from: dateOr(r.from), until: isLocalDate(r.until) ? (r.until as LocalDate) : null, kind: r.kind, annualRate: r.annualRate.trim() || null, source: r.source, note: r.note }));
    run("Change interest rates", (d, now) => ({ doc: setRates(d, holding.id as HoldingId, input, now), value: null }), `Rates for ${holding.nickname} saved.`);
  }
  return (
    <form onSubmit={save} noValidate data-testid="rates-editor">
      <p className="field-note">Each rate has a start date and, when known, an end date (for example when a fix ends). Leave the rate blank for a period whose rate isn&apos;t known yet; schedules stop there rather than guess. Mark your own assumptions.</p>
      {rows.map((r) => (
        <div key={r.key} className="toolbar" data-testid="rate-row">
          <label className="inline-select">From <input type="date" value={r.from} onChange={(e) => set(r.key, { from: e.target.value })} data-testid="rate-from" /></label>
          <label className="inline-select">Until <input type="date" value={r.until} onChange={(e) => set(r.key, { until: e.target.value })} data-testid="rate-until" /></label>
          <label className="inline-select">Kind <select value={r.kind} onChange={(e) => set(r.key, { kind: e.target.value as RateKind })}><option value="fixed">Fixed</option><option value="variable">Variable</option><option value="tracker">Tracker</option></select></label>
          <label className="inline-select">% a year <input className="input-short" value={r.annualRate} onChange={(e) => set(r.key, { annualRate: e.target.value })} data-testid="rate-value" /></label>
          <label className="inline-select">Source <select value={r.source} onChange={(e) => set(r.key, { source: e.target.value as RateSource })} data-testid="rate-source"><option value="supplied">From the lender or provider</option><option value="assumed">My assumption</option></select></label>
          <button type="button" className="button button-secondary" onClick={() => setRows(rows.filter((x) => x.key !== r.key))}>Remove</button>
        </div>
      ))}
      <div className="button-row">
        <button type="button" className="button button-secondary" onClick={() => setRows([...rows, { key: `new-${Date.now()}`, from: today(), until: "", kind: "fixed", annualRate: "", source: "supplied", note: "" }])} data-testid="rate-add">Add a rate period</button>
        <button type="submit" className="button" data-testid="rates-save">Save rates</button>
      </div>
    </form>
  );
}

interface LineDraft {
  readonly key: string;
  readonly name: string;
  readonly assetClass: AssetClass;
  readonly units: string;
  readonly value: string;
}

/** Optional: individual funds, shares or bonds on one date. Their total becomes the account's value. */
export function LinesEditor({ asset, run }: { asset: Asset; run: Run }) {
  const latest = [...asset.lines].sort((a, b) => (a.date < b.date ? 1 : -1))[0]?.date ?? null;
  const [date, setDate] = useState<string>(latest ?? today());
  const [rows, setRows] = useState<LineDraft[]>(asset.lines.filter((l) => l.date === latest).map((l) => ({ key: l.id, name: l.name, assetClass: l.assetClass, units: l.units ?? "", value: toInput(l.value, asset.currency) })));
  const [error, setError] = useState<string | null>(null);
  const set = (key: string, patch: Partial<LineDraft>) => setRows(rows.map((r) => (r.key === key ? { ...r, ...patch } : r)));
  function save(event: FormEvent) {
    event.preventDefault();
    try {
      const lines: LineInput[] = rows.map((r) => ({ name: r.name, assetClass: r.assetClass, units: r.units || null, value: amountOrNull(r.value, asset.currency, `the value of ${r.name || "each line"}`) ?? 0 }));
      run("Record investment lines", (d, now) => ({ doc: setInvestmentLines(d, asset.id, dateOr(date), lines, now), value: null }), `Lines saved. Their total is ${asset.nickname}'s value on ${formatDate(dateOr(date))}.`);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }
  return (
    <form onSubmit={save} noValidate data-testid="lines-editor">
      <p className="field-note">Optional. If you list the individual holdings, their total becomes the account&apos;s value on that date.</p>
      {error && <p className="form-error" role="alert">{error}</p>}
      <label className="inline-select">Valued on <input type="date" value={date} onChange={(e) => setDate(e.target.value)} /></label>
      {rows.map((r) => (
        <div key={r.key} className="toolbar" data-testid="line-row">
          <label className="inline-select">Name <input value={r.name} maxLength={80} onChange={(e) => set(r.key, { name: e.target.value })} data-testid="line-name" /></label>
          <label className="inline-select">Kind <select value={r.assetClass} onChange={(e) => set(r.key, { assetClass: e.target.value as AssetClass })}><Options labels={ASSET_CLASS_LABELS} /></select></label>
          <label className="inline-select">Units <input className="input-short" value={r.units} onChange={(e) => set(r.key, { units: e.target.value })} /></label>
          <label className="inline-select">Value <input inputMode="decimal" value={r.value} onChange={(e) => set(r.key, { value: e.target.value })} data-testid="line-value" /></label>
          <button type="button" className="button button-secondary" onClick={() => setRows(rows.filter((x) => x.key !== r.key))}>Remove</button>
        </div>
      ))}
      <div className="button-row">
        <button type="button" className="button button-secondary" onClick={() => setRows([...rows, { key: `new-${Date.now()}`, name: "", assetClass: "global-shares", units: "", value: "" }])} data-testid="line-add">Add a line</button>
        <button type="submit" className="button" data-testid="lines-save">Save lines</button>
      </div>
    </form>
  );
}
