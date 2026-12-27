"use client";

import { useMemo, useState } from "react";
import { endOfMonth, formatMonthLabel, isLocalDate, type LocalDate } from "@/lib/dates";
import { accountLabel, deleteManualTransactions, filterTransactions, monthsWithTransactions, totalsByCurrency, type LedgerFilter } from "@/lib/ledger";
import type { Id } from "@/lib/ids";
import type { SessionSnapshot } from "@/lib/session/controller";
import type { Transaction } from "@/lib/workspace/schema";
import { useSessionController } from "@/components/session/SessionProvider";
import { formatDate, formatMagnitude, formatMinor, plural } from "@/components/common/format";
import { AddTransactionDialog } from "./AddTransactionDialog";

type OpenSnapshot = Extract<SessionSnapshot, { kind: "open" }>;
type Period = "all" | "custom" | string; // a "YYYY-MM" month key

export const PAGE_SIZE = 100;

/** Transactions (PRD §4.3, §14): actual dates, Money in and Money out kept apart, never mixing currencies. */
export function TransactionsView({ session }: { session: OpenSnapshot }) {
  const controller = useSessionController();
  const doc = session.document;
  const [account, setAccount] = useState<string>("all");
  const [period, setPeriod] = useState<Period>("all");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [search, setSearch] = useState("");
  const [showHidden, setShowHidden] = useState(false);
  const [page, setPage] = useState(0);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [adding, setAdding] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const busy = session.busy !== null;

  const months = useMemo(() => monthsWithTransactions(doc), [doc]);
  const filter: LedgerFilter = useMemo(() => {
    let rangeFrom: LocalDate | null = null;
    let rangeTo: LocalDate | null = null;
    if (period === "custom") {
      rangeFrom = isLocalDate(from) ? from : null;
      rangeTo = isLocalDate(to) ? to : null;
    } else if (period !== "all") {
      rangeFrom = `${period}-01` as LocalDate;
      rangeTo = endOfMonth(rangeFrom);
    }
    return {
      account: account === "all" ? null : account === "unassigned" ? "unassigned" : (account as Id<"account">),
      from: rangeFrom,
      to: rangeTo,
      search,
      includeHiddenDuplicates: showHidden,
    };
  }, [account, period, from, to, search, showHidden]);
  const rows = useMemo(() => filterTransactions(doc, filter), [doc, filter]);
  const totals = useMemo(() => totalsByCurrency(rows), [rows]);
  const pages = Math.max(1, Math.ceil(rows.length / PAGE_SIZE));
  const current = Math.min(page, pages - 1);
  const shown = rows.slice(current * PAGE_SIZE, (current + 1) * PAGE_SIZE);
  const accounts = useMemo(() => new Map(doc.accounts.map((a) => [a.id as string, a])), [doc.accounts]);
  const statements = useMemo(() => new Map(doc.statements.map((s) => [s.id as string, s])), [doc.statements]);
  const selectedManual = rows.filter((t) => selected.has(t.id) && t.origin === "manual").map((t) => t.id);
  const rangeBad = period === "custom" && isLocalDate(from) && isLocalDate(to) && to < from;

  function change<T>(set: (v: T) => void) {
    return (v: T) => {
      set(v);
      setPage(0);
    };
  }

  function toggle(id: string) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function deleteSelected() {
    if (!controller || selectedManual.length === 0) return;
    if (!window.confirm(`Delete ${plural(selectedManual.length, "transaction")} you added by hand? You can undo this.`)) return;
    const result = controller.apply(`Delete ${plural(selectedManual.length, "transaction")}`, (d, now) => ({ doc: deleteManualTransactions(d, selectedManual, now), value: null }));
    setMessage(result.ok ? null : result.message);
    if (result.ok) setSelected(new Set());
  }

  function source(t: Transaction): string {
    if (t.origin === "manual") return "Added by hand";
    const statement = t.statementId ? statements.get(t.statementId) : undefined;
    const where = statement ? `${statement.fileName}, row ${t.sourceRow ?? "?"}` : "Statement";
    return t.sourcePage ? `${where}, page ${t.sourcePage}` : where;
  }

  return (
    <>
      <section className="card" aria-labelledby="filters-heading">
        <h2 id="filters-heading" className="visually-hidden">Filters</h2>
        <div className="toolbar">
          <label className="inline-select">
            Account{" "}
            <select value={account} onChange={(e) => change(setAccount)(e.target.value)} data-testid="filter-account">
              <option value="all">All accounts</option>
              {doc.accounts.map((a) => (
                <option key={a.id} value={a.id}>{accountLabel(a)}</option>
              ))}
              {doc.transactions.some((t) => t.accountId === null) && <option value="unassigned">Unassigned statements</option>}
            </select>
          </label>
          <label className="inline-select">
            Dates{" "}
            <select value={period} onChange={(e) => change(setPeriod)(e.target.value)} data-testid="filter-period">
              <option value="all">All dates</option>
              {months.map((m) => (
                <option key={m} value={m}>{formatMonthLabel(`${m}-01` as LocalDate)}</option>
              ))}
              <option value="custom">Choose dates…</option>
            </select>
          </label>
          {period === "custom" && (
            <>
              <label className="inline-select">
                From <input type="date" value={from} onChange={(e) => change(setFrom)(e.target.value)} data-testid="filter-from" />
              </label>
              <label className="inline-select">
                To <input type="date" value={to} onChange={(e) => change(setTo)(e.target.value)} data-testid="filter-to" />
              </label>
            </>
          )}
          <label className="inline-select">
            Search <input type="search" value={search} onChange={(e) => change(setSearch)(e.target.value)} placeholder="Description or reference" data-testid="filter-search" />
          </label>
          <label className="checkbox">
            <input type="checkbox" checked={showHidden} onChange={(e) => change(setShowHidden)(e.target.checked)} data-testid="show-hidden" /> Show rows already counted from another statement
          </label>
        </div>
        {rangeBad && <p className="form-error" role="alert">The end date is before the start date.</p>}
        <p className="field-note">Dates are when each transaction happened. Where a statement only gave a posting date, the row says so.</p>
      </section>

      <section className="card" aria-labelledby="totals-heading" data-testid="transaction-totals">
        <h2 id="totals-heading">Totals for what is shown</h2>
        {totals.length === 0 ? (
          <p className="muted">No transactions match.</p>
        ) : (
          <dl className="facts">
            {totals.map((t) => (
              <div key={t.currency} className="facts-group">
                <dt>{t.currency} · {plural(t.count, "transaction")}</dt>
                <dd>
                  Money in <strong>{formatMinor(t.moneyIn, t.currency)}</strong> · Money out <strong>{formatMinor(t.moneyOut, t.currency)}</strong>
                </dd>
              </div>
            ))}
          </dl>
        )}
        {totals.length > 1 && <p className="field-note">Each currency is totalled separately. Amounts in different currencies are never added together.</p>}
      </section>

      <section className="card" aria-labelledby="list-heading">
        <h2 id="list-heading">Transactions</h2>
        <div className="toolbar">
          <button type="button" className="button" disabled={busy} onClick={() => setAdding(true)} data-testid="add-transaction">Add a transaction</button>
          <button type="button" className="button button-danger" disabled={busy || selectedManual.length === 0} onClick={deleteSelected} data-testid="delete-transactions">
            Delete selected ({selectedManual.length})
          </button>
          <span className="field-note">Only transactions added by hand can be deleted here. To remove imported ones, delete their statement.</span>
        </div>
        {message && <p className="form-error" role="alert" data-testid="transactions-message">{message}</p>}
        {doc.transactions.length === 0 ? (
          <p className="muted" data-testid="no-transactions">No transactions yet. Upload a statement on the Statements &amp; accounts page, or add one by hand.</p>
        ) : (
          <>
            <div className="table-wrap">
              <table className="table" data-testid="transaction-table">
                <thead>
                  <tr>
                    <th scope="col"><span className="visually-hidden">Select</span></th>
                    <th scope="col">Date</th>
                    <th scope="col">Account</th>
                    <th scope="col">Description</th>
                    <th scope="col" className="num">Money in</th>
                    <th scope="col" className="num">Money out</th>
                    <th scope="col" className="num">Balance</th>
                    <th scope="col">Source</th>
                  </tr>
                </thead>
                <tbody>
                  {shown.map((t) => {
                    const a = t.accountId ? accounts.get(t.accountId) : undefined;
                    return (
                      <tr key={t.id} data-testid="transaction-row" className={t.duplicateOf ? "row-hidden" : undefined}>
                        <td>
                          {t.origin === "manual" && <input type="checkbox" aria-label={`Select ${t.description}`} checked={selected.has(t.id)} onChange={() => toggle(t.id)} />}
                        </td>
                        <td>
                          {formatDate(t.date)}
                          {t.dateBasis === "posting" && <div className="field-note">posting date (no transaction date given)</div>}
                          {t.postedDate && t.postedDate !== t.date && <div className="field-note">posted {formatDate(t.postedDate)}</div>}
                        </td>
                        <td>{a ? accountLabel(a) : <span className="badge badge-warn">Unassigned</span>}</td>
                        <td className="cell-wrap">
                          {t.description}
                          {t.typeCode && <span className="badge">{t.typeCode}</span>}
                          {t.reference && <div className="field-note">Ref {t.reference}</div>}
                          {t.duplicateOf && <div className="field-note">Already counted from another statement, so not counted again</div>}
                        </td>
                        <td className="num">{t.amount > 0 ? formatMagnitude(t.amount, t.currency) : ""}</td>
                        <td className="num">{t.amount < 0 ? formatMagnitude(t.amount, t.currency) : ""}</td>
                        <td className="num">{t.balance === null ? "" : formatMinor(t.balance, t.currency)}</td>
                        <td className="cell-wrap field-note">{source(t)}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            {pages > 1 && (
              <div className="toolbar" aria-label="Pages">
                <button type="button" className="button button-secondary" disabled={current === 0} onClick={() => setPage(current - 1)}>Previous</button>
                <span data-testid="page-info">Page {current + 1} of {pages} ({rows.length.toLocaleString("en-GB")} transactions)</span>
                <button type="button" className="button button-secondary" disabled={current >= pages - 1} onClick={() => setPage(current + 1)} data-testid="next-page">Next</button>
              </div>
            )}
          </>
        )}
      </section>
      {adding && <AddTransactionDialog doc={doc} defaultAccount={filter.account && filter.account !== "unassigned" ? filter.account : null} onClose={() => setAdding(false)} />}
    </>
  );
}
