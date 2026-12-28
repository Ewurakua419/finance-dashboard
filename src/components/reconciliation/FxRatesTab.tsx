"use client";

import { useState, type FormEvent } from "react";
import { allCurrencyCodes } from "@/lib/money";
import { removeFxRate, saveFxRate, FX_TOLERANCE_PERCENT } from "@/lib/reconcile";
import type { SessionSnapshot } from "@/lib/session/controller";
import { useSessionController } from "@/components/session/SessionProvider";
import { formatDate } from "@/components/common/format";

type OpenSnapshot = Extract<SessionSnapshot, { kind: "open" }>;

/** Exchange rates the owner enters, used only to suggest matches across currencies. */
export function FxRatesTab({ session }: { session: OpenSnapshot }) {
  const controller = useSessionController();
  const doc = session.document;
  const used = [...new Set([...doc.accounts.map((a) => a.currency), doc.household.reportingCurrency])].sort();
  const [from, setFrom] = useState<string>(used.find((c) => c !== doc.household.reportingCurrency) ?? "EUR");
  const [to, setTo] = useState<string>(doc.household.reportingCurrency);
  const [rate, setRate] = useState("");
  const [date, setDate] = useState("");
  const [note, setNote] = useState("");
  const [message, setMessage] = useState<string | null>(null);
  const codes = allCurrencyCodes();

  function submit(event: FormEvent) {
    event.preventDefault();
    if (!controller) return;
    const result = controller.apply("Save an exchange rate", (d, now) => ({ doc: saveFxRate(d, { from, to, rate, date, note }, now).doc, value: null }));
    setMessage(result.ok ? "Rate saved. Matches it suggests appear on the Matches tab." : result.message);
    if (result.ok) {
      setRate("");
      setNote("");
    }
  }

  return (
    <section aria-labelledby="fx-heading" data-testid="fx-tab">
      <h2 id="fx-heading">Exchange rates</h2>
      <p className="field-note">
        Rates you enter are used only to suggest matches between accounts in different currencies, when the amounts agree within {FX_TOLERANCE_PERCENT}%.
        Nothing is linked automatically across currencies, amounts are never converted in totals, and each currency is always totalled on its own.
      </p>
      {doc.fxRates.length === 0 ? (
        <p className="muted" data-testid="no-rates">No rates entered.</p>
      ) : (
        <div className="table-wrap">
          <table className="table table-compact" data-testid="rates-table">
            <thead>
              <tr>
                <th scope="col">Rate</th>
                <th scope="col">For date</th>
                <th scope="col">Note</th>
                <th scope="col"><span className="visually-hidden">Actions</span></th>
              </tr>
            </thead>
            <tbody>
              {doc.fxRates.map((r) => (
                <tr key={r.id}>
                  <td>1 {r.from} = {r.rate} {r.to}</td>
                  <td>{r.date ? formatDate(r.date) : "Any date"}</td>
                  <td className="cell-wrap">{r.note}</td>
                  <td>
                    <button type="button" className="button button-secondary" onClick={() => controller?.apply("Remove an exchange rate", (d, now) => ({ doc: removeFxRate(d, r.id, now), value: null }))}>
                      Remove
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <form className="form" onSubmit={submit}>
        <div className="field-row">
          <div className="field">
            <label htmlFor="fx-from">From currency</label>
            <select id="fx-from" value={from} onChange={(e) => setFrom(e.target.value)}>
              {codes.map((c) => <option key={c} value={c}>{c}</option>)}
            </select>
          </div>
          <div className="field">
            <label htmlFor="fx-to">To currency</label>
            <select id="fx-to" value={to} onChange={(e) => setTo(e.target.value)}>
              {codes.map((c) => <option key={c} value={c}>{c}</option>)}
            </select>
          </div>
          <div className="field">
            <label htmlFor="fx-rate">Units of the second per one of the first</label>
            <input id="fx-rate" inputMode="decimal" value={rate} onChange={(e) => setRate(e.target.value)} placeholder="for example 0.86" autoComplete="off" data-testid="fx-rate" />
          </div>
          <div className="field">
            <label htmlFor="fx-date">For date (optional)</label>
            <input id="fx-date" type="date" value={date} onChange={(e) => setDate(e.target.value)} />
          </div>
        </div>
        <div className="field">
          <label htmlFor="fx-note">Where the rate came from (optional)</label>
          <input id="fx-note" value={note} maxLength={200} onChange={(e) => setNote(e.target.value)} autoComplete="off" />
        </div>
        <button type="submit" className="button" data-testid="fx-save">Save rate</button>
      </form>
      {message && <p role="status" className="status-line" data-testid="fx-message">{message}</p>}
    </section>
  );
}
