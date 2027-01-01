"use client";

import { useMemo, useState, type FormEvent } from "react";
import {
  decideSeries,
  draftOf,
  forgetSeries,
  FREQUENCY_LABELS,
  mergeIntoSeries,
  setChangeThreshold,
  STATUS_TEXT,
  updateSeries,
  upcoming,
  type SeriesDraft,
  type SeriesView,
} from "@/lib/cashflow";
import { addDays, localToday } from "@/lib/dates";
import { readPositiveAmount } from "@/lib/ledger/values";
import { money, toDecimalString, type CurrencyCode } from "@/lib/money";
import { FREQUENCIES, type Frequency, type RecurringState } from "@/lib/workspace/schema";
import { Dialog } from "@/components/session/Dialog";
import { useSessionController } from "@/components/session/SessionProvider";
import { formatDate, plural } from "@/components/common/format";
import type { OpenSnapshot } from "@/components/categories/common";
import { fmt, useFlow } from "./common";

const FLAG_TEXT = { new: "New", changed: "Amount changed", missing: "Expected date passed", "possibly-ended": "Possibly ended" } as const;
const decimal = (minor: number | null, currency: CurrencyCode) => (minor === null ? "" : toDecimalString(money(minor, currency)));

function SeriesDialog({ s, onClose, onSave }: { s: SeriesView; onClose: () => void; onSave: (draft: SeriesDraft) => string | null }) {
  const [name, setName] = useState(s.seriesId ? s.name : s.name.toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase()));
  const [frequency, setFrequency] = useState<Frequency | "">(s.frequencySource === "yours" && s.frequency ? s.frequency : "");
  const [essential, setEssential] = useState(s.essential);
  const [min, setMin] = useState(decimal(s.amountMin, s.currency));
  const [max, setMax] = useState(decimal(s.amountMax, s.currency));
  const [error, setError] = useState<string | null>(null);

  function save(event: FormEvent) {
    event.preventDefault();
    let amountMin: number | null = null;
    let amountMax: number | null = null;
    try {
      amountMin = min.trim() ? readPositiveAmount(min, s.currency) : null;
      amountMax = max.trim() ? readPositiveAmount(max, s.currency) : null;
    } catch {
      setError("Enter amounts as numbers, like 9.99, or leave them empty.");
      return;
    }
    setError(onSave({ ...draftOf(s), name, frequency: frequency === "" ? null : frequency, essential, amountMin, amountMax }));
  }

  return (
    <Dialog title={s.seriesId ? `Change "${s.name}"` : "Confirm a regular payment"} description="The app keeps following this payment and tells you when it changes or is late. Nothing is ever cancelled or added to your statements." onClose={onClose} testId="series-dialog">
      <form className="form" onSubmit={save} noValidate>
        <div className="field">
          <label>
            Name <input type="text" value={name} maxLength={80} onChange={(e) => setName(e.target.value)} data-testid="series-name" />
          </label>
        </div>
        <div className="field">
          <label>
            How often
            <select value={frequency} onChange={(e) => setFrequency(e.target.value as Frequency | "")} data-testid="series-frequency">
              <option value="">{s.frequency && s.frequencySource !== "yours" ? `As detected (${FREQUENCY_LABELS[s.frequency].toLowerCase()})` : "As detected"}</option>
              {FREQUENCIES.map((f) => (
                <option key={f} value={f}>{FREQUENCY_LABELS[f]}</option>
              ))}
            </select>
          </label>
        </div>
        <div className="field-row">
          <div className="field">
            <label>
              Only amounts from <input type="text" inputMode="decimal" value={min} onChange={(e) => setMin(e.target.value)} data-testid="series-min" />
            </label>
          </div>
          <div className="field">
            <label>
              to <input type="text" inputMode="decimal" value={max} onChange={(e) => setMax(e.target.value)} data-testid="series-max" />
            </label>
          </div>
        </div>
        <p className="field-note">Use an amount range to tell apart two payments to the same payee (for example two subscriptions).</p>
        {s.direction === "out" && (
          <label className="checkbox">
            <input type="checkbox" checked={essential} onChange={(e) => setEssential(e.target.checked)} data-testid="series-essential" /> An essential commitment (counted in essential spending cover)
          </label>
        )}
        {error && <p className="form-error" role="alert" data-testid="series-error">{error}</p>}
        <div className="button-row">
          <button type="submit" className="button" data-testid="series-save">{s.seriesId ? "Save" : "Confirm"}</button>
          <button type="button" className="button button-secondary" onClick={onClose}>Cancel</button>
        </div>
      </form>
    </Dialog>
  );
}

/** §8.4: regular payments and receipts the app detected, and the owner's decisions. */
export function RegularTab({ session }: { session: OpenSnapshot }) {
  const doc = session.document;
  const controller = useSessionController();
  const flow = useFlow(doc);
  const [editing, setEditing] = useState<SeriesView | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [threshold, setThreshold] = useState(String(doc.cashflow.changeThresholdPercent));
  const [showStopped, setShowStopped] = useState(false);
  const busy = session.busy !== null;
  const today = localToday();
  const ahead = useMemo(() => upcoming(flow.series, today, addDays(today, 60)), [flow.series, today]);
  const confirmed = flow.series.filter((s) => s.seriesId && s.status === "confirmed");

  function run(label: string, change: Parameters<NonNullable<typeof controller>["apply"]>[1], done: string): string | null {
    if (!controller) return "The workspace is locked.";
    const result = controller.apply(label, change);
    setError(result.ok ? null : result.message);
    setMessage(result.ok ? done : null);
    return result.ok ? null : result.message;
  }

  const decide = (s: SeriesView, state: RecurringState, draft: SeriesDraft = draftOf(s)) =>
    s.seriesId
      ? run("Change a regular payment", (d, now) => ({ doc: updateSeries(d, s.seriesId as NonNullable<SeriesView["seriesId"]>, draft, state, now), value: null }), `"${draft.name}" ${STATUS_TEXT[state].toLowerCase()}.`)
      : run("Decide about a regular payment", (d, now) => ({ doc: decideSeries(d, draft, state, now).doc, value: null }), `"${draft.name}" ${STATUS_TEXT[state].toLowerCase()}.`);

  const list = flow.series.filter((s) => showStopped || (s.status !== "stopped" && s.status !== "one-off"));
  return (
    <>
      <p className="field-note">
        Found from repeated payments to the same payee at a steady rhythm. A regular payment keeps its category: the rhythm never decides what it is for. When the statements stop before the next date, it is shown as unknown, never as missed.
      </p>
      {message && <p className="field-note" role="status" data-testid="regular-message">{message}</p>}
      {error && <p className="form-error" role="alert" data-testid="regular-error">{error}</p>}
      <div className="toolbar">
        <form
          className="toolbar"
          onSubmit={(e) => {
            e.preventDefault();
            run("Set the change threshold", (d, now) => ({ doc: setChangeThreshold(d, Number(threshold), now), value: null }), "Threshold saved.");
          }}
        >
          <label className="inline-select">
            Call an amount changed when it moves by more than <input type="number" min={1} max={100} value={threshold} onChange={(e) => setThreshold(e.target.value)} className="input-short" data-testid="regular-threshold" />%
          </label>
          <button type="submit" className="button button-secondary" disabled={busy}>Save</button>
        </form>
        <label className="checkbox">
          <input type="checkbox" checked={showStopped} onChange={(e) => setShowStopped(e.target.checked)} data-testid="regular-show-stopped" /> Show ones not monitored or marked one-off
        </label>
      </div>
      {list.length === 0 ? (
        <p className="muted" data-testid="regular-none">No regular payments found yet. They appear after three payments at a steady rhythm (two for yearly ones).</p>
      ) : (
        <div className="table-wrap">
          <table className="table" data-testid="regular-table">
            <thead>
              <tr>
                <th scope="col">Payment</th>
                <th scope="col">How often</th>
                <th scope="col" className="num">Typical</th>
                <th scope="col">Latest</th>
                <th scope="col">Next (estimated)</th>
                <th scope="col" className="num">A year</th>
                <th scope="col"><span className="visually-hidden">Actions</span></th>
              </tr>
            </thead>
            <tbody>
              {list.map((s) => (
                <tr key={s.key} data-testid="regular-row" data-status={s.status}>
                  <th scope="row" className="cell-wrap">
                    {s.name}
                    <div className="field-note">
                      {STATUS_TEXT[s.status]} · {s.direction === "in" ? "money in" : "money out"}
                      {s.category && ` · ${s.category}`}
                      {s.essential && " · essential"}
                      {s.amountMin !== null && ` · ${fmt(s.amountMin, s.currency)}–${fmt(s.amountMax ?? s.amountMin, s.currency)}`}
                    </div>
                    {s.flags.map((f) => (
                      <span key={f} className="badge" data-testid={`flag-${f}`}>{FLAG_TEXT[f]}</span>
                    ))}
                    {s.notes.length > 0 && <div className="field-note">{s.notes.join(". ")}.</div>}
                  </th>
                  <td>{s.frequency ? FREQUENCY_LABELS[s.frequency] : "No steady rhythm"}{s.frequencySource === "yours" && " (yours)"}</td>
                  <td className="num">
                    {fmt(s.typical, s.currency)}
                    {s.variable && <div className="field-note">{fmt(s.low, s.currency)}–{fmt(s.high, s.currency)}</div>}
                  </td>
                  <td>
                    {s.latest ? `${formatDate(s.latest.date)} · ${fmt(s.latest.amount, s.currency)}` : "None seen"}
                    {s.previousAmount !== null && s.latest && s.previousAmount !== s.latest.amount && <div className="field-note">Before: {fmt(s.previousAmount, s.currency)}</div>}
                    <div className="field-note">{plural(s.occurrences.length, "payment")}</div>
                  </td>
                  <td>{s.expectedNext ? formatDate(s.expectedNext) : "—"}</td>
                  <td className="num">{s.annualised === null ? "—" : fmt(s.annualised, s.currency)}</td>
                  <td className="button-row">
                    {s.status !== "confirmed" && (
                      <button type="button" className="button button-secondary" disabled={busy} onClick={() => setEditing(s)} data-testid="regular-confirm">
                        Confirm…
                      </button>
                    )}
                    {s.status === "confirmed" && (
                      <button type="button" className="button button-secondary" disabled={busy} onClick={() => setEditing(s)} data-testid="regular-edit">
                        Change…
                      </button>
                    )}
                    {s.status !== "one-off" && (
                      <button type="button" className="button button-secondary" disabled={busy} onClick={() => decide(s, "one-off")} data-testid="regular-one-off">
                        Not regular
                      </button>
                    )}
                    {s.status !== "stopped" && (
                      <button type="button" className="button button-secondary" disabled={busy} onClick={() => decide(s, "stopped")} data-testid="regular-stop">
                        Stop following
                      </button>
                    )}
                    {!s.seriesId && confirmed.length > 0 && (
                      <select
                        aria-label={`Add ${s.name} to a confirmed regular payment`}
                        value=""
                        disabled={busy}
                        onChange={(e) => {
                          const target = confirmed.find((c) => c.seriesId === e.target.value);
                          if (target?.seriesId) run("Merge regular payments", (d, now) => ({ doc: mergeIntoSeries(d, target.seriesId as NonNullable<SeriesView["seriesId"]>, s.payeeKey, now), value: null }), `Payments to ${s.payeeKey} are now part of "${target.name}".`);
                        }}
                        data-testid="regular-merge"
                      >
                        <option value="">Same as…</option>
                        {confirmed.filter((c) => c.direction === s.direction && c.currency === s.currency).map((c) => (
                          <option key={c.key} value={c.seriesId ?? ""}>{c.name}</option>
                        ))}
                      </select>
                    )}
                    {s.seriesId && (
                      <button type="button" className="button button-secondary" disabled={busy} onClick={() => run("Forget a decision", (d, now) => ({ doc: forgetSeries(d, s.seriesId as NonNullable<SeriesView["seriesId"]>, now), value: null }), `Your decision about "${s.name}" was removed.`)} data-testid="regular-forget">
                        Forget my decision
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <h2>Expected in the next 60 days</h2>
      <p className="field-note">Estimates from the regular payments above, kept apart from what actually happened.</p>
      {ahead.length === 0 ? (
        <p className="muted" data-testid="upcoming-none">Nothing expected.</p>
      ) : (
        <ul className="comments-list" data-testid="upcoming-list">
          {ahead.slice(0, 40).map((u) => (
            <li key={`${u.key}-${u.date}`}>
              {formatDate(u.date)}: {u.name}, about {fmt(u.amount, u.currency)} {u.direction === "in" ? "in" : "out"}
            </li>
          ))}
        </ul>
      )}
      {editing && (
        <SeriesDialog
          s={editing}
          onClose={() => setEditing(null)}
          onSave={(draft) => {
            const problem = decide(editing, "confirmed", draft);
            if (!problem) setEditing(null);
            return problem;
          }}
        />
      )}
    </>
  );
}
