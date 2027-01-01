"use client";

import { useId, useMemo, useState, type FormEvent } from "react";
import Link from "next/link";
import { localToday } from "@/lib/dates";
import { accountCoverage } from "@/lib/reconcile";
import type { LocalDate } from "@/lib/dates";
import {
  ACCOUNT_STATUS_LABELS,
  ACCOUNT_TYPE_LABELS,
  accountIdentity,
  accountLabel,
  addAccount,
  maskedNumber,
  ownerLabel,
  previewAccountRemoval,
  removeAccount,
  updateAccount,
  ValueError,
  type AccountInput,
} from "@/lib/ledger";
import type { Id } from "@/lib/ids";
import { allCurrencyCodes } from "@/lib/money";
import type { SessionSnapshot } from "@/lib/session/controller";
import { ACCOUNT_STATUSES, ACCOUNT_TYPES, type Account, type AccountIdentity, type AccountStatus, type AccountType, type WorkspaceDocument } from "@/lib/workspace/schema";
import { Dialog } from "@/components/session/Dialog";
import { useSessionController } from "@/components/session/SessionProvider";
import { formatDate, plural } from "@/components/common/format";

type OpenSnapshot = Extract<SessionSnapshot, { kind: "open" }>;
type NumberChoice = "keep" | "replace" | "remove";

function AccountDialog({ doc, account, onClose }: { doc: WorkspaceDocument; account: Account | null; onClose: () => void }) {
  const controller = useSessionController();
  const id = useId();
  const [nickname, setNickname] = useState(account?.nickname ?? "");
  const [provider, setProvider] = useState(account?.provider ?? "");
  const [type, setType] = useState<AccountType>(account?.type ?? "current");
  const [currency, setCurrency] = useState<string>(account?.currency ?? "GBP");
  const [owners, setOwners] = useState<readonly Id<"person">[]>(account?.ownerIds ?? []);
  const [inHousehold, setInHousehold] = useState(account?.inHousehold ?? true);
  const [status, setStatus] = useState<AccountStatus>(account?.status ?? "active");
  const [openedOn, setOpenedOn] = useState<string>(account?.openedOn ?? "");
  const [closedOn, setClosedOn] = useState<string>(account?.closedOn ?? "");
  const [numberChoice, setNumberChoice] = useState<NumberChoice>(account?.identity ? "keep" : "replace");
  const [number, setNumber] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [working, setWorking] = useState(false);

  function toggleOwner(personId: Id<"person">) {
    setOwners((prev) => (prev.includes(personId) ? prev.filter((p) => p !== personId) : [...prev, personId]));
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!controller) return;
    setError(null);
    let identity: AccountIdentity | null | undefined;
    if (numberChoice === "keep") identity = undefined;
    else if (numberChoice === "remove") identity = null;
    else if (number.trim() === "") identity = account ? undefined : null;
    else {
      setWorking(true);
      try {
        identity = await accountIdentity(doc.accountKey, number);
      } catch (e) {
        setWorking(false);
        setError(e instanceof ValueError ? `Account or card number: ${e.message}.` : "The account number couldn't be read.");
        return;
      }
      setWorking(false);
    }
    const input: AccountInput = {
      nickname,
      provider,
      type,
      currency,
      ownerIds: owners,
      inHousehold,
      status,
      openedOn: openedOn === "" ? null : (openedOn as LocalDate),
      closedOn: closedOn === "" ? null : (closedOn as LocalDate),
      ...(identity === undefined ? {} : { identity }),
    };
    const result = account
      ? controller.apply(`Change ${account.nickname}`, (d, now) => ({ doc: updateAccount(d, account.id, input, now), value: null }))
      : controller.apply(`Add ${nickname.trim() || "account"}`, (d, now) => ({ doc: addAccount(d, input, now).doc, value: null }));
    // The typed number leaves memory with the dialog either way.
    setNumber("");
    if (result.ok) onClose();
    else setError(result.message);
  }

  return (
    <Dialog
      title={account ? "Change account" : "Add an account"}
      description="Accounts are also created for you when a statement is uploaded, so adding them here is optional."
      onClose={onClose}
      testId="account-dialog"
    >
      <form onSubmit={(e) => void submit(e)} className="form" noValidate>
        <div className="field">
          <label htmlFor={`${id}-nickname`}>Account nickname</label>
          <input id={`${id}-nickname`} value={nickname} onChange={(e) => setNickname(e.target.value)} maxLength={80} autoComplete="off" data-testid="account-nickname" />
          <p className="field-note">For example &quot;Joint current&quot; or &quot;Sam&apos;s credit card&quot;.</p>
        </div>
        <div className="field">
          <label htmlFor={`${id}-provider`}>Bank or provider (optional)</label>
          <input id={`${id}-provider`} value={provider} onChange={(e) => setProvider(e.target.value)} maxLength={80} autoComplete="off" data-testid="account-provider" />
        </div>
        <div className="field">
          <label htmlFor={`${id}-type`}>Type</label>
          <select id={`${id}-type`} value={type} onChange={(e) => setType(e.target.value as AccountType)} data-testid="account-type">
            {ACCOUNT_TYPES.map((t) => (
              <option key={t} value={t}>{ACCOUNT_TYPE_LABELS[t]}</option>
            ))}
          </select>
        </div>
        <div className="field">
          <label htmlFor={`${id}-currency`}>Currency</label>
          <select id={`${id}-currency`} value={currency} onChange={(e) => setCurrency(e.target.value)}>
            {allCurrencyCodes().map((c) => (
              <option key={c} value={c}>{c}</option>
            ))}
          </select>
        </div>
        <fieldset className="radio-row radio-column">
          <legend>Owners</legend>
          {doc.persons.length === 0 ? (
            <p className="field-note">Add people in the People section to record who owns this account. Until then it shows as &quot;Owner not set yet&quot;.</p>
          ) : (
            <>
              {doc.persons.map((p) => (
                <label key={p.id}>
                  <input type="checkbox" checked={owners.includes(p.id)} onChange={() => toggleOwner(p.id)} data-testid="account-owner" /> {p.nickname}
                </label>
              ))}
              <p className="field-note">Tick two or more people for a joint account. Leave all unticked if you&apos;re not sure yet.</p>
            </>
          )}
        </fieldset>
        <label className="checkbox">
          <input type="checkbox" checked={inHousehold} onChange={(e) => setInHousehold(e.target.checked)} /> Count this account as part of the household&apos;s money
        </label>
        <div className="field">
          <label htmlFor={`${id}-status`}>Status</label>
          <select id={`${id}-status`} value={status} onChange={(e) => setStatus(e.target.value as AccountStatus)}>
            {ACCOUNT_STATUSES.map((s) => (
              <option key={s} value={s}>{ACCOUNT_STATUS_LABELS[s]}</option>
            ))}
          </select>
        </div>
        <div className="field">
          <label htmlFor={`${id}-opened`}>Opened on (optional)</label>
          <input id={`${id}-opened`} type="date" value={openedOn} onChange={(e) => setOpenedOn(e.target.value)} />
        </div>
        {status === "closed" && (
          <div className="field">
            <label htmlFor={`${id}-closed`}>Closed on (optional)</label>
            <input id={`${id}-closed`} type="date" value={closedOn} onChange={(e) => setClosedOn(e.target.value)} />
          </div>
        )}
        <fieldset className="radio-row radio-column">
          <legend>Account or card number (optional)</legend>
          <p className="field-note">
            Used only to match uploaded statements to this account. The app keeps a keyed fingerprint and the last four digits; the full number is never
            stored or shown.
          </p>
          {account?.identity && (
            <>
              <label>
                <input type="radio" name={`${id}-num`} checked={numberChoice === "keep"} onChange={() => setNumberChoice("keep")} /> Keep the stored number ({maskedNumber(account.identity)})
              </label>
              <label>
                <input type="radio" name={`${id}-num`} checked={numberChoice === "replace"} onChange={() => setNumberChoice("replace")} /> Enter a different number
              </label>
              <label>
                <input type="radio" name={`${id}-num`} checked={numberChoice === "remove"} onChange={() => setNumberChoice("remove")} data-testid="remove-number" /> Remove the stored number
              </label>
            </>
          )}
          {numberChoice === "replace" && (
            <input
              aria-label="Account or card number"
              value={number}
              onChange={(e) => setNumber(e.target.value)}
              inputMode="numeric"
              autoComplete="off"
              spellCheck={false}
              maxLength={40}
              data-testid="account-number"
            />
          )}
        </fieldset>
        {account && account.currency !== currency && <p className="field-note">The currency can only change while no statements or transactions use this account.</p>}
        {error && <p className="form-error" role="alert">{error}</p>}
        <div className="button-row">
          <button type="submit" className="button" disabled={working} data-testid="save-account">{account ? "Save changes" : "Add account"}</button>
          <button type="button" className="button button-secondary" onClick={onClose}>Cancel</button>
        </div>
      </form>
    </Dialog>
  );
}

/** Accounts list (PRD §4.1, Appendix A "Accounts"). */
export function AccountsSection({ session }: { session: OpenSnapshot }) {
  const controller = useSessionController();
  const doc = session.document;
  const [editing, setEditing] = useState<Account | "new" | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const busy = session.busy !== null;

  function remove(account: Account) {
    if (!controller) return;
    const p = previewAccountRemoval(doc, account.id);
    const extra = p.statements || p.transactions ? ` This also removes ${plural(p.statements, "statement")} and ${plural(p.transactions, "transaction")} recorded for it.` : "";
    if (!window.confirm(`Remove ${account.nickname}?${extra} Your files are not changed, and you can undo this.`)) return;
    const result = controller.apply(`Remove ${account.nickname}`, (d, now) => ({ doc: removeAccount(d, account.id, now), value: null }));
    setMessage(result.ok ? null : result.message);
  }

  const counts = (account: Account) => ({
    statements: doc.statements.filter((s) => s.accountId === account.id).length,
    transactions: doc.transactions.filter((t) => t.accountId === account.id && t.duplicateOf === null).length,
  });

  const coverage = useMemo(() => new Map(accountCoverage(doc, localToday()).map((c) => [c.account.id as string, c])), [doc]);

  return (
    <section className="card" aria-labelledby="accounts-heading" data-testid="accounts-section">
      <h2 id="accounts-heading">Accounts</h2>
      {doc.accounts.length === 0 ? (
        <p className="muted" data-testid="no-accounts">No accounts yet. They are created when you upload a statement, or you can add one now.</p>
      ) : (
        <div className="table-wrap">
          <table className="table" data-testid="accounts-table">
            <thead>
              <tr>
                <th scope="col">Account</th>
                <th scope="col">Type</th>
                <th scope="col">Owner</th>
                <th scope="col">Status</th>
                <th scope="col">Statements</th>
                <th scope="col">Transactions</th>
                <th scope="col">Comments</th>
                <th scope="col"><span className="visually-hidden">Actions</span></th>
              </tr>
            </thead>
            <tbody>
              {doc.accounts.map((a) => {
                const c = counts(a);
                return (
                  <tr key={a.id} data-testid="account-row">
                    <td>
                      {accountLabel(a)}
                      <div className="field-note">
                        {a.currency}
                        {!a.inHousehold && " · outside the household"}
                        {a.origin === "import" && " · created from a statement"}
                        {a.identityAliases.length > 0 && ` · also recognises ${a.identityAliases.map((x) => `••${x.last4}`).join(", ")}`}
                      </div>
                    </td>
                    <td>{ACCOUNT_TYPE_LABELS[a.type]}</td>
                    <td>{ownerLabel(doc, a)}</td>
                    <td>
                      {ACCOUNT_STATUS_LABELS[a.status]}
                      {a.closedOn && <div className="field-note">since {formatDate(a.closedOn)}</div>}
                    </td>
                    <td>{c.statements}</td>
                    <td>{c.transactions.toLocaleString("en-GB")}</td>
                    <td className="cell-wrap cell-comments" data-testid="account-comments">
                      <ul className="comments-list">
                        {(coverage.get(a.id)?.comments ?? []).map((line) =>
                          line.endsWith("View details") ? (
                            <li key={line}>
                              {line.replace(/ — View details$/, "")} — <Link href="/reconciliation/">View details</Link>
                            </li>
                          ) : (
                            <li key={line}>{line}</li>
                          ),
                        )}
                      </ul>
                    </td>
                    <td>
                      <div className="button-row">
                        <button type="button" className="button button-secondary" disabled={busy} onClick={() => setEditing(a)} data-testid="edit-account">Change</button>
                        <button type="button" className="button button-secondary" disabled={busy} onClick={() => remove(a)}>Remove</button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {message && <p className="form-error" role="alert" data-testid="accounts-message">{message}</p>}
      <div className="button-row">
        <button type="button" className="button button-secondary" disabled={busy} onClick={() => setEditing("new")} data-testid="add-account">Add an account</button>
      </div>
      {editing && <AccountDialog doc={doc} account={editing === "new" ? null : editing} onClose={() => setEditing(null)} />}
    </section>
  );
}
