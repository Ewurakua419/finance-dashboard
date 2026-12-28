"use client";

import { useMemo, useState } from "react";
import { endOfMonth, formatMonthLabel, isLocalDate, type LocalDate } from "@/lib/dates";
import { accountLabel, deleteManualTransactions, filterTransactions, monthsWithTransactions, totalsByCurrency, type LedgerFilter } from "@/lib/ledger";
import type { Id } from "@/lib/ids";
import type { SessionSnapshot } from "@/lib/session/controller";
import { TREATMENTS, type Transaction, type Treatment } from "@/lib/workspace/schema";
import { BASIS_LABELS, classifyAll, linkTransactions, setTreatment, TREATMENT_LABELS, TREATMENT_SHORT, unlinkMatch } from "@/lib/reconcile";
import Link from "next/link";
import { useSessionController } from "@/components/session/SessionProvider";
import { formatDate, formatMagnitude, formatMinor, plural } from "@/components/common/format";
import { AddTransactionDialog } from "./AddTransactionDialog";

type OpenSnapshot = Extract<SessionSnapshot, { kind: "open" }>;
type Period = "all" | "custom" | string; // a "YYYY-MM" month key
type CountsAs = "all" | "matched" | "unresolved" | "owner" | Treatment;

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
  const [notice, setNotice] = useState<string | null>(null);
  const [countsAs, setCountsAs] = useState<CountsAs>("all");
  const [bulkTreatment, setBulkTreatment] = useState<string>("");
  const busy = session.busy !== null;
  const classes = useMemo(() => classifyAll(doc), [doc]);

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
  const rows = useMemo(() => {
    const listed = filterTransactions(doc, filter);
    if (countsAs === "all") return listed;
    return listed.filter((t) => {
      const c = classes.get(t.id);
      if (!c) return false;
      if (countsAs === "matched" || countsAs === "unresolved" || countsAs === "owner") return c.basis === countsAs;
      return c.treatment === countsAs;
    });
  }, [doc, filter, countsAs, classes]);
  const totals = useMemo(() => totalsByCurrency(rows), [rows]);
  const pages = Math.max(1, Math.ceil(rows.length / PAGE_SIZE));
  const current = Math.min(page, pages - 1);
  const shown = rows.slice(current * PAGE_SIZE, (current + 1) * PAGE_SIZE);
  const accounts = useMemo(() => new Map(doc.accounts.map((a) => [a.id as string, a])), [doc.accounts]);
  const statements = useMemo(() => new Map(doc.statements.map((s) => [s.id as string, s])), [doc.statements]);
  const selectedManual = rows.filter((t) => selected.has(t.id) && t.origin === "manual").map((t) => t.id);
  const selectedRows = rows.filter((t) => selected.has(t.id)).map((t) => t.id);
  const byId = useMemo(() => new Map(doc.transactions.map((t) => [t.id as string, t])), [doc.transactions]);

  function apply(label: string, change: Parameters<NonNullable<typeof controller>["apply"]>[1], done: string | null = null): boolean {
    if (!controller) return false;
    const result = controller.apply(label, change);
    setMessage(result.ok ? null : result.message);
    setNotice(result.ok ? done : null);
    return result.ok;
  }

  function linkSelected() {
    if (apply(`Link ${plural(selectedRows.length, "transaction")} as one payment`, (d, now) => ({ doc: linkTransactions(d, selectedRows, now).doc, value: null }), "Linked as one payment between your accounts: counted once, not as spending or income.")) setSelected(new Set());
  }

  function treatSelected() {
    if (bulkTreatment === "") return;
    const value = bulkTreatment === "automatic" ? null : (bulkTreatment as Treatment);
    if (apply(`Change how ${plural(selectedRows.length, "transaction")} count`, (d, now) => ({ doc: setTreatment(d, selectedRows, value, now), value: null }))) setSelected(new Set());
  }

  function matchedWith(t: Transaction): string {
    const c = classes.get(t.id);
    const link = c?.linkId ? doc.links.find((l) => l.id === c.linkId) : undefined;
    if (!link) return "";
    const others = [...link.outIds, ...link.inIds].filter((id) => id !== t.id).map((id) => byId.get(id)).filter((x): x is Transaction => x !== undefined);
    return others.map((o) => {
      const other = o.accountId ? accounts.get(o.accountId) : undefined;
      return `${other ? accountLabel(other) : "another account"} on ${formatDate(o.date)}`;
    }).join(", ");
  }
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
          <label className="inline-select">
            Counts as{" "}
            <select value={countsAs} onChange={(e) => change(setCountsAs)(e.target.value as CountsAs)} data-testid="filter-counts-as">
              <option value="all">Anything</option>
              <option value="matched">Matched between your accounts</option>
              <option value="unresolved">Other side not found yet</option>
              <option value="owner">Set by you</option>
              {TREATMENTS.map((t) => (
                <option key={t} value={t}>{TREATMENT_LABELS[t]}</option>
              ))}
            </select>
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
        <div className="toolbar" aria-label="Selected transactions">
          <span className="muted" data-testid="transactions-selected">{plural(selectedRows.length, "transaction")} selected</span>
          <button type="button" className="button button-secondary" disabled={busy || selectedRows.length < 2} onClick={linkSelected} data-testid="link-selected">
            Link as one payment between my accounts
          </button>
          <label className="inline-select">
            Set selected to{" "}
            <select value={bulkTreatment} onChange={(e) => setBulkTreatment(e.target.value)} data-testid="bulk-treatment">
              <option value="">Choose…</option>
              <option value="automatic">Automatic</option>
              {TREATMENTS.map((t) => (
                <option key={t} value={t}>{TREATMENT_LABELS[t]}</option>
              ))}
            </select>
          </label>
          <button type="button" className="button button-secondary" disabled={busy || selectedRows.length === 0 || bulkTreatment === ""} onClick={treatSelected} data-testid="apply-treatment">
            Apply
          </button>
          {selectedRows.length > 0 && (
            <button type="button" className="button button-secondary" onClick={() => setSelected(new Set())}>Clear selection</button>
          )}
        </div>
        {message && <p className="form-error" role="alert" data-testid="transactions-message">{message}</p>}
        {notice && !message && <p className="field-note" role="status" data-testid="transactions-notice">{notice}</p>}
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
                    <th scope="col">Counts as</th>
                    <th scope="col">Source</th>
                  </tr>
                </thead>
                <tbody>
                  {shown.map((t) => {
                    const a = t.accountId ? accounts.get(t.accountId) : undefined;
                    return (
                      <tr key={t.id} data-testid="transaction-row" className={t.duplicateOf ? "row-hidden" : undefined}>
                        <td>
                          {t.duplicateOf === null && <input type="checkbox" aria-label={`Select ${t.description}`} checked={selected.has(t.id)} onChange={() => toggle(t.id)} />}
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
                        <td data-testid="counts-as">
                          {t.duplicateOf === null && classes.get(t.id) && (() => {
                            const c = classes.get(t.id);
                            if (!c) return null;
                            const auto = c.basis === "owner" ? null : TREATMENT_SHORT[c.treatment];
                            return (
                              <>
                                <select
                                  aria-label={`How ${t.description} counts`}
                                  value={t.treatment ?? ""}
                                  disabled={busy}
                                  onChange={(e) => apply("Change how a transaction counts", (d, now) => ({ doc: setTreatment(d, [t.id], e.target.value === "" ? null : (e.target.value as Treatment), now), value: null }))}
                                >
                                  <option value="">{auto ? `Automatic: ${auto}` : "Automatic"}</option>
                                  {TREATMENTS.map((x) => (
                                    <option key={x} value={x}>{TREATMENT_SHORT[x]}</option>
                                  ))}
                                </select>
                                <div className="field-note">
                                  {c.basis === "unresolved" ? <Link href="/reconciliation/#matches">{BASIS_LABELS.unresolved}</Link> : BASIS_LABELS[c.basis]}
                                </div>
                                {c.linkId && (
                                  <div className="field-note">
                                    Matched with {matchedWith(t)}{" "}
                                    <button type="button" className="button button-secondary" disabled={busy} onClick={() => apply("Undo a match", (d, now) => ({ doc: unlinkMatch(d, c.linkId as never, now), value: null }), "Match undone.")}>
                                      Undo match
                                    </button>
                                  </div>
                                )}
                              </>
                            );
                          })()}
                        </td>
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
