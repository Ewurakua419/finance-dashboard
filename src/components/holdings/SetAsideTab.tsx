"use client";

import { useState, type FormEvent } from "react";
import { isLocalDate, type LocalDate } from "@/lib/dates";
import { accountLabel } from "@/lib/ledger/accounts";
import { addEarmark, EARMARK_KIND_LABELS, EARMARK_STATUS_LABELS, removeEarmark, setEarmarkStatus, updateEarmark, type EarmarkInput } from "@/lib/holdings";
import { isCurrencyCode, type CurrencyCode } from "@/lib/money";
import type { Id } from "@/lib/ids";
import type { Earmark, EarmarkKind, EarmarkStatus, WorkspaceDocument } from "@/lib/workspace/schema";
import type { OpenSnapshot } from "@/components/categories/common";
import { formatDate } from "@/components/common/format";
import { amountOrNull, Feedback, fmt, Options, today, toInput, useRun } from "./common";

type Run = ReturnType<typeof useRun>["run"];

function EarmarkForm({ doc, earmark, run, onDone }: { doc: WorkspaceDocument; earmark: Earmark | null; run: Run; onDone: () => void }) {
  const [accountId, setAccountId] = useState<string>(earmark?.accountId ?? "");
  const [currency, setCurrency] = useState<string>(earmark?.currency ?? doc.household.reportingCurrency);
  const [amount, setAmount] = useState(toInput(earmark?.amount ?? null, earmark?.currency ?? doc.household.reportingCurrency));
  const [purpose, setPurpose] = useState(earmark?.purpose ?? "");
  const [kind, setKind] = useState<EarmarkKind>(earmark?.kind ?? "goal");
  const [from, setFrom] = useState<string>(earmark?.from ?? today());
  const [until, setUntil] = useState<string>(earmark?.until ?? "");
  const [error, setError] = useState<string | null>(null);
  const account = doc.accounts.find((a) => a.id === accountId);
  const cur = account?.currency ?? currency;

  function submit(event: FormEvent) {
    event.preventDefault();
    try {
      if (!isCurrencyCode(cur)) throw new Error("Choose the currency.");
      const minor = amountOrNull(amount, cur, "the amount set aside");
      if (minor === null) throw new Error("Enter the amount set aside.");
      if (!isLocalDate(from)) throw new Error("Enter the date it was set aside.");
      const input: EarmarkInput = {
        accountId: account ? account.id : null,
        currency: cur as CurrencyCode,
        amount: minor,
        purpose,
        kind,
        from: from as LocalDate,
        until: isLocalDate(until) ? (until as LocalDate) : null,
      };
      const ok = earmark
        ? run("Change money set aside", (d, now) => ({ doc: updateEarmark(d, earmark.id, input, now), value: null }), "Saved.")
        : run("Set money aside", (d, now) => ({ doc: addEarmark(d, input, now).doc, value: null }), `${fmt(minor, cur)} set aside for ${purpose.trim()}.`);
      if (ok) onDone();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }

  const currencies = [...new Set([doc.household.reportingCurrency, ...doc.accounts.map((a) => a.currency)])];
  return (
    <form className="card" onSubmit={submit} noValidate data-testid="earmark-form">
      {error && <p className="form-error" role="alert" data-testid="earmark-error">{error}</p>}
      <div className="field">
        <label>
          What it&apos;s for
          <input value={purpose} maxLength={200} onChange={(e) => setPurpose(e.target.value)} data-testid="earmark-purpose" />
        </label>
      </div>
      <div className="field">
        <label>
          Kind
          <select value={kind} onChange={(e) => setKind(e.target.value as EarmarkKind)} data-testid="earmark-kind">
            <Options labels={EARMARK_KIND_LABELS} />
          </select>
        </label>
      </div>
      <div className="field">
        <label>
          Held in
          <select value={accountId} onChange={(e) => setAccountId(e.target.value)} data-testid="earmark-account">
            <option value="">Any accessible account</option>
            {doc.accounts.map((a) => (
              <option key={a.id} value={a.id}>{accountLabel(a)}</option>
            ))}
          </select>
        </label>
      </div>
      {!account && (
        <div className="field">
          <label>
            Currency
            <select value={currency} onChange={(e) => setCurrency(e.target.value)}>
              {currencies.map((c) => (
                <option key={c} value={c}>{c}</option>
              ))}
            </select>
          </label>
        </div>
      )}
      <div className="field">
        <label>
          Amount ({cur})
          <input inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} data-testid="earmark-amount" />
        </label>
      </div>
      <div className="field">
        <label>
          Set aside from
          <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} data-testid="earmark-from" />
        </label>
      </div>
      <div className="field">
        <label>
          Planned release (optional)
          <input type="date" value={until} onChange={(e) => setUntil(e.target.value)} data-testid="earmark-until" />
        </label>
      </div>
      <div className="button-row">
        <button type="submit" className="button" data-testid="earmark-save">{earmark ? "Save" : "Set aside"}</button>
        <button type="button" className="button button-secondary" onClick={onDone}>Cancel</button>
      </div>
    </form>
  );
}

function EarmarkRow({ doc, earmark, run }: { doc: WorkspaceDocument; earmark: Earmark; run: Run }) {
  const [editing, setEditing] = useState(false);
  const [on, setOn] = useState<string>(today());
  const account = earmark.accountId ? doc.accounts.find((a) => a.id === earmark.accountId) : undefined;
  const id = earmark.id as Id<"earmark">;
  function status(next: EarmarkStatus, done: string) {
    const date = next === "active" ? null : isLocalDate(on) ? (on as LocalDate) : today();
    run("Change money set aside", (d, now) => ({ doc: setEarmarkStatus(d, id, next, date, now), value: null }), done);
  }
  function remove() {
    if (!window.confirm(`Remove "${earmark.purpose}"? Past positions will no longer show it. To keep the history, mark it released or used instead.`)) return;
    run("Remove money set aside", (d, now) => ({ doc: removeEarmark(d, id, now), value: null }), "Removed. Use Undo to bring it back.");
  }
  return (
    <>
      <tr data-testid="earmark-row" data-status={earmark.status}>
        <th scope="row">
          {earmark.purpose}
          <div className="field-note">{EARMARK_KIND_LABELS[earmark.kind]} · {account ? accountLabel(account) : "Any accessible account"}</div>
        </th>
        <td className="num">{fmt(earmark.amount, earmark.currency)}</td>
        <td>
          {formatDate(earmark.from)}
          {earmark.until && <div className="field-note">Planned release {formatDate(earmark.until)}</div>}
        </td>
        <td data-testid="earmark-status">
          {EARMARK_STATUS_LABELS[earmark.status]}
          {earmark.statusDate && <div className="field-note">{formatDate(earmark.statusDate)}</div>}
        </td>
        <td>
          <div className="button-row">
            {earmark.status === "active" ? (
              <>
                <label className="inline-select">
                  On <input type="date" value={on} onChange={(e) => setOn(e.target.value)} aria-label={`Date for ${earmark.purpose}`} />
                </label>
                <button type="button" className="button button-secondary" onClick={() => status("fulfilled", "Marked as used for its purpose.")} data-testid="earmark-fulfil">Used</button>
                <button type="button" className="button button-secondary" onClick={() => status("released", "Released back to uncommitted cash.")} data-testid="earmark-release">Release</button>
              </>
            ) : (
              <button type="button" className="button button-secondary" onClick={() => status("active", "Set aside again.")} data-testid="earmark-reopen">Set aside again</button>
            )}
            <button type="button" className="button button-secondary" onClick={() => setEditing(!editing)} data-testid="earmark-edit">Edit</button>
            <button type="button" className="button button-secondary" onClick={remove} data-testid="earmark-remove">Remove</button>
          </div>
        </td>
      </tr>
      {editing && (
        <tr>
          <td colSpan={5}>
            <EarmarkForm doc={doc} earmark={earmark} run={run} onDone={() => setEditing(false)} />
          </td>
        </tr>
      )}
    </>
  );
}

/** §9.3: money set aside within accessible cash. It lowers uncommitted cash and essential cover, never net worth. */
export function SetAsideTab({ session }: { session: OpenSnapshot }) {
  const doc = session.document;
  const { run, message, error } = useRun();
  const [adding, setAdding] = useState(false);
  const earmarks = [...doc.earmarks].sort((a, b) => (a.status === b.status ? (a.from < b.from ? 1 : -1) : a.status === "active" ? -1 : 1));
  return (
    <section aria-labelledby="set-aside-heading">
      <h2 id="set-aside-heading">Money set aside</h2>
      <p className="field-note">
        Record cash you&apos;ve set aside for a goal, a bill or your own reserve. It stays in your net worth but comes off uncommitted cash and your essential spending
        cover. Each record is dated, so past positions show what was set aside then.
      </p>
      <Feedback message={message} error={error} testId="set-aside" />
      {!adding && (
        <button type="button" className="button" onClick={() => setAdding(true)} data-testid="earmark-add">Set money aside</button>
      )}
      {adding && <EarmarkForm doc={doc} earmark={null} run={run} onDone={() => setAdding(false)} />}
      {earmarks.length === 0 ? (
        <p className="muted" data-testid="earmarks-empty">Nothing set aside yet.</p>
      ) : (
        <div className="table-wrap">
          <table className="table" data-testid="earmarks-table">
            <thead>
              <tr><th scope="col">For</th><th scope="col" className="num">Amount</th><th scope="col">From</th><th scope="col">Status</th><th scope="col"><span className="visually-hidden">Actions</span></th></tr>
            </thead>
            <tbody>
              {earmarks.map((e) => (
                <EarmarkRow key={e.id} doc={doc} earmark={e} run={run} />
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
