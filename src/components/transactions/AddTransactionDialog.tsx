"use client";

import { useId, useState, type FormEvent } from "react";
import { localToday } from "@/lib/dates";
import { accountLabel, addManualTransaction, possibleDuplicates, type ManualTransactionInput } from "@/lib/ledger";
import type { Id } from "@/lib/ids";
import type { Transaction, WorkspaceDocument } from "@/lib/workspace/schema";
import { Dialog } from "@/components/session/Dialog";
import { useSessionController } from "@/components/session/SessionProvider";
import { formatDate, formatMinor } from "@/components/common/format";

/** Manual entry with a duplicate check before saving (PRD §4.4 "Manual entries use … duplicate review"). */
export function AddTransactionDialog({ doc, defaultAccount, onClose }: { doc: WorkspaceDocument; defaultAccount: Id<"account"> | null; onClose: () => void }) {
  const controller = useSessionController();
  const id = useId();
  const [accountId, setAccountId] = useState<string>(defaultAccount ?? doc.accounts[0]?.id ?? "");
  const [date, setDate] = useState<string>(localToday());
  const [description, setDescription] = useState("");
  const [direction, setDirection] = useState<"in" | "out">("out");
  const [amount, setAmount] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [warning, setWarning] = useState<readonly Transaction[] | null>(null);

  const input = (): ManualTransactionInput => ({ accountId: accountId === "" ? null : (accountId as Id<"account">), date, description, direction, amount });

  function save(confirmed: boolean) {
    if (!controller) return;
    setError(null);
    if (!confirmed) {
      const matches = possibleDuplicates(doc, input());
      if (matches.length > 0) {
        setWarning(matches);
        return;
      }
    }
    const result = controller.apply(`Add transaction "${description.trim().slice(0, 40)}"`, (d, now) => ({ doc: addManualTransaction(d, input(), now).doc, value: null }));
    if (result.ok) onClose();
    else {
      setWarning(null);
      setError(result.message);
    }
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    save(false);
  }

  if (doc.accounts.length === 0) {
    return (
      <Dialog title="Add a transaction" onClose={onClose} testId="add-transaction-dialog">
        <p>Add an account first, on the Statements &amp; accounts page. Every transaction belongs to an account.</p>
        <button type="button" className="button" onClick={onClose}>Close</button>
      </Dialog>
    );
  }

  return (
    <Dialog title="Add a transaction" description="For something not on any uploaded statement, such as a cash payment." onClose={onClose} testId="add-transaction-dialog">
      <form onSubmit={submit} className="form" noValidate>
        <div className="field">
          <label htmlFor={`${id}-account`}>Account</label>
          <select id={`${id}-account`} value={accountId} onChange={(e) => { setAccountId(e.target.value); setWarning(null); }} data-testid="txn-account">
            {doc.accounts.map((a) => (
              <option key={a.id} value={a.id}>{accountLabel(a)}</option>
            ))}
          </select>
        </div>
        <div className="field">
          <label htmlFor={`${id}-date`}>Date it happened</label>
          <input id={`${id}-date`} type="date" value={date} onChange={(e) => { setDate(e.target.value); setWarning(null); }} data-testid="txn-date" />
        </div>
        <div className="field">
          <label htmlFor={`${id}-desc`}>Description</label>
          <input id={`${id}-desc`} value={description} onChange={(e) => setDescription(e.target.value)} maxLength={500} autoComplete="off" data-testid="txn-description" />
        </div>
        <fieldset className="radio-row">
          <legend>Direction</legend>
          <label>
            <input type="radio" name={`${id}-dir`} checked={direction === "out"} onChange={() => { setDirection("out"); setWarning(null); }} /> Money out
          </label>
          <label>
            <input type="radio" name={`${id}-dir`} checked={direction === "in"} onChange={() => { setDirection("in"); setWarning(null); }} data-testid="txn-money-in" /> Money in
          </label>
        </fieldset>
        <div className="field">
          <label htmlFor={`${id}-amount`}>Amount</label>
          <input id={`${id}-amount`} value={amount} onChange={(e) => { setAmount(e.target.value); setWarning(null); }} inputMode="decimal" autoComplete="off" data-testid="txn-amount" />
          <p className="field-note">Without a + or − sign, for example 12.50.</p>
        </div>
        {warning && (
          <div className="callout callout-stack" role="alert" data-testid="duplicate-warning">
            <p><strong>This might already be recorded.</strong> The same account already has:</p>
            <ul>
              {warning.slice(0, 5).map((t) => (
                <li key={t.id}>{formatDate(t.date)}: {t.description}, {formatMinor(Math.abs(t.amount), t.currency)} {t.amount > 0 ? "in" : "out"} ({t.origin === "manual" ? "added by hand" : "from a statement"})</li>
              ))}
            </ul>
            <p>Add it anyway only if it is a separate payment.</p>
            <div className="button-row">
              <button type="button" className="button" onClick={() => save(true)} data-testid="add-anyway">Add anyway</button>
              <button type="button" className="button button-secondary" onClick={onClose}>Don&apos;t add it</button>
            </div>
          </div>
        )}
        {error && <p className="form-error" role="alert">{error}</p>}
        {!warning && (
          <div className="button-row">
            <button type="submit" className="button" data-testid="save-transaction">Add transaction</button>
            <button type="button" className="button button-secondary" onClick={onClose}>Cancel</button>
          </div>
        )}
      </form>
    </Dialog>
  );
}
