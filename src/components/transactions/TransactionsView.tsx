"use client";

import { useMemo, useState } from "react";
import { endOfMonth, formatMonthLabel, isLocalDate, type LocalDate } from "@/lib/dates";
import { accountLabel, deleteManualTransactions, filterTransactions, monthsWithTransactions, totalsByCurrency, type LedgerFilter } from "@/lib/ledger";
import type { Id } from "@/lib/ids";
import type { SessionSnapshot } from "@/lib/session/controller";
import { TREATMENTS, type Transaction, type Treatment } from "@/lib/workspace/schema";
import { acceptSuggestions } from "@/lib/categories";
import { BASIS_LABELS, CATEGORY_STATUSES, classifyAll, linkTransactions, STATUS_LABELS, TREATMENT_LABELS, TREATMENT_SHORT, unlinkMatch, type CategoryStatus } from "@/lib/reconcile";
import { CategoryDialog } from "@/components/categories/CategoryDialog";
import { categoryLabel, CategorySelect, StatusChip } from "@/components/categories/shared";
import Link from "next/link";
import { useSessionController } from "@/components/session/SessionProvider";
import { formatDate, formatMagnitude, formatMinor, plural } from "@/components/common/format";
import { AddTransactionDialog } from "./AddTransactionDialog";

type OpenSnapshot = Extract<SessionSnapshot, { kind: "open" }>;
type Period = "all" | "custom" | string; // a "YYYY-MM" month key
type CountsAs = "all" | "matched" | "unresolved" | "owner" | Treatment;
type StatusFilter = "all" | "attention" | CategoryStatus;
const ATTENTION_STATUSES: readonly CategoryStatus[] = ["suggested", "needs-purpose", "pending-transfer", "pending-card", "cash"];

export const PAGE_SIZE = 100;

/**
 * Transactions (PRD §4.3, §6.4, §14): actual dates, Money in and Money out
 * kept apart, never mixing currencies; each row's category, its status and
 * why, with a picker for one row or many.
 */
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
  const [status, setStatus] = useState<StatusFilter>("all");
  const [categoryFilter, setCategoryFilter] = useState<string>("");
  const [choosing, setChoosing] = useState<readonly Id<"transaction">[] | null>(null);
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
    if (countsAs === "all" && status === "all" && categoryFilter === "") return listed;
    const inCategory = (id: string | null) => {
      if (categoryFilter === "none") return id === null;
      if (id === null) return false;
      const c = doc.categories.find((x) => x.id === id);
      return id === categoryFilter || c?.parentId === categoryFilter;
    };
    return listed.filter((t) => {
      const c = classes.get(t.id);
      if (!c) return false;
      if (countsAs === "matched" || countsAs === "unresolved" || countsAs === "owner") {
        if (c.basis !== countsAs) return false;
      } else if (countsAs !== "all" && c.treatment !== countsAs) return false;
      if (status === "attention" ? !ATTENTION_STATUSES.includes(c.status) && !(c.status === "split" && c.parts?.some((p) => p.categoryId === null)) : status !== "all" && c.status !== status) return false;
      if (categoryFilter !== "" && !(c.parts ? c.parts.some((p) => inCategory(p.categoryId)) : inCategory(c.categoryId))) return false;
      return true;
    });
  }, [doc, filter, countsAs, status, categoryFilter, classes]);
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

  const selectedWithSuggestion = rows.filter((t) => selected.has(t.id) && t.suggestion !== null && t.splits === null && (t.category === null || t.category.source === "automatic")).map((t) => t.id);

  function acceptSelected() {
    if (apply(`Accept ${plural(selectedWithSuggestion.length, "suggestion")}`, (d, now) => ({ doc: acceptSuggestions(d, selectedWithSuggestion, now).doc, value: null }), `${plural(selectedWithSuggestion.length, "suggestion")} accepted.`)) setSelected(new Set());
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
          <label className="inline-select">
            Status{" "}
            <select value={status} onChange={(e) => change(setStatus)(e.target.value as StatusFilter)} data-testid="filter-status">
              <option value="all">Any status</option>
              <option value="attention">Needs attention</option>
              {CATEGORY_STATUSES.map((x) => (
                <option key={x} value={x}>{STATUS_LABELS[x]}</option>
              ))}
            </select>
          </label>
          <label className="inline-select">
            Category{" "}
            <CategorySelect doc={doc} amounts={[]} value={categoryFilter === "none" ? "" : categoryFilter} onChange={(v) => change(setCategoryFilter)(v)} label="Category" testId="filter-category" allowNone="Any category" />
          </label>
          <label className="checkbox">
            <input type="checkbox" checked={categoryFilter === "none"} onChange={(e) => change(setCategoryFilter)(e.target.checked ? "none" : "")} data-testid="filter-no-category" /> No category yet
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
          <button type="button" className="button button-secondary" disabled={busy || selectedRows.length === 0} onClick={() => setChoosing(selectedRows)} data-testid="bulk-category">
            Choose a category for selected
          </button>
          <button type="button" className="button button-secondary" disabled={busy || selectedWithSuggestion.length === 0} onClick={acceptSelected} data-testid="accept-suggestions">
            Accept suggestions ({selectedWithSuggestion.length})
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
                    <th scope="col">Category</th>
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
                        <td className="category-cell" data-testid="category-cell">
                          {t.duplicateOf === null && classes.get(t.id) && (() => {
                            const c = classes.get(t.id);
                            if (!c) return null;
                            const beneficiary = c.beneficiaryId ? doc.beneficiaries.find((b) => b.id === c.beneficiaryId)?.nickname : undefined;
                            return (
                              <>
                                {c.parts ? (
                                  <ul className="field-note" data-testid="split-summary">
                                    {c.parts.map((p, i) => (
                                      <li key={i}>{formatMagnitude(p.amount, t.currency)}: {p.categoryId ? categoryLabel(doc, p.categoryId) : "no category yet"}</li>
                                    ))}
                                  </ul>
                                ) : (
                                  <span className="category-name" data-testid="category-name">{c.categoryId ? categoryLabel(doc, c.categoryId) : "No category yet"}</span>
                                )}{" "}
                                <StatusChip status={c.status} />
                                {beneficiary && <div className="field-note">For {beneficiary}</div>}
                                {t.category?.note && <div className="field-note">{t.category.note}</div>}
                                {c.status === "suggested" && t.suggestion && (
                                  <div className="field-note" data-testid="row-suggestion">Suggested: {categoryLabel(doc, t.suggestion.categoryId)} ({t.suggestion.evidence})</div>
                                )}
                                {(c.status === "automatic" || c.status === "rule" || c.status === "cash") && t.category && <div className="field-note">Why: {t.category.evidence}</div>}
                                <button type="button" className="button button-secondary" disabled={busy} onClick={() => setChoosing([t.id])} aria-label={`Choose a category for ${t.description}`} data-testid="choose-category">
                                  {c.status === "suggested" || c.status === "needs-purpose" || c.status === "cash" ? "Choose…" : "Change…"}
                                </button>
                              </>
                            );
                          })()}
                        </td>
                        <td data-testid="counts-as">
                          {t.duplicateOf === null && classes.get(t.id) && (() => {
                            const c = classes.get(t.id);
                            if (!c) return null;
                            return (
                              <>
                                <span>{c.parts ? "Split" : TREATMENT_SHORT[c.treatment]}</span>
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
      {choosing && (
        <CategoryDialog
          doc={doc}
          ids={choosing}
          onClose={() => setChoosing(null)}
          onDone={(text) => {
            setChoosing(null);
            setSelected(new Set());
            setMessage(null);
            setNotice(text);
          }}
        />
      )}
      {adding && <AddTransactionDialog doc={doc} defaultAccount={filter.account && filter.account !== "unassigned" ? filter.account : null} onClose={() => setAdding(false)} />}
    </>
  );
}
