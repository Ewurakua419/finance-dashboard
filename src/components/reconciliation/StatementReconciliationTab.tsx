"use client";

import { Fragment, useMemo, useState } from "react";
import type { Id } from "@/lib/ids";
import { accountLabel, identityFor, readStatementFile, replaceStatement } from "@/lib/ledger";
import { browserPdfReader } from "@/lib/pdf/browser";
import {
  DEFAULT_RECONCILIATION_FILTER,
  filterReconciliations,
  ISSUE_LABELS,
  PRIVACY_NOTE,
  RECONCILIATION_STATUS_LABELS,
  reconcileStatements,
  reconciliationCounts,
  reconciliationCsv,
  reconciliationPdf,
  reconciliationXlsx,
  reportFileName,
  type IssueType,
  type ReconciliationFilter,
  type ReconciliationStatus,
  type StatementReconciliation,
} from "@/lib/reconcile";
import type { SessionSnapshot } from "@/lib/session/controller";
import { appendAudit } from "@/lib/workspace";
import { useSessionController } from "@/components/session/SessionProvider";
import { downloadBytes, downloadText, formatDate, plural } from "@/components/common/format";
import { ReconciliationDetail } from "./ReconciliationDetail";

type OpenSnapshot = Extract<SessionSnapshot, { kind: "open" }>;

function directionCell(r: StatementReconciliation) {
  return (
    <ul className="comments-list" aria-label="Reconciliation balance">
      <li>
        <span className="field-note">Credit discrepancy: </span>
        {r.credit.text}
      </li>
      <li>
        <span className="field-note">Debit discrepancy: </span>
        {r.debit.text}
      </li>
    </ul>
  );
}

/** One row per statement, exceptions first, with every check and where each difference is (PRD §7.2). */
export function StatementReconciliationTab({ session }: { session: OpenSnapshot }) {
  const controller = useSessionController();
  const doc = session.document;
  const all = useMemo(() => reconcileStatements(doc), [doc]);
  const [filter, setFilter] = useState<ReconciliationFilter>(() => ({
    ...DEFAULT_RECONCILIATION_FILTER,
    // With nothing to look into, show every statement, so the page isn't empty and the reports can be exported.
    scope: filterReconciliations(all, DEFAULT_RECONCILIATION_FILTER).length === 0 ? "all" : DEFAULT_RECONCILIATION_FILTER.scope,
  }));
  const [open, setOpen] = useState<Set<string>>(new Set());
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const shown = useMemo(() => filterReconciliations(all, filter), [all, filter]);
  const counts = useMemo(() => reconciliationCounts(all), [all]);
  const currencies = [...new Set(all.map((r) => r.currency))].sort();
  const set = (over: Partial<ReconciliationFilter>) => setFilter((f) => ({ ...f, ...over }));

  if (doc.statements.length === 0) {
    return <p className="muted" data-testid="no-reconciliation">No statements uploaded yet. Upload statements on the Statements &amp; accounts page to check them here.</p>;
  }

  function exportAs(kind: "csv" | "xlsx" | "pdf") {
    if (!controller) return;
    if (!window.confirm(`${PRIVACY_NOTE}\n\nExport ${plural(shown.length, "statement")} as ${kind.toUpperCase()}?`)) return;
    const generatedAt = new Date();
    const meta = { generatedAt, householdName: doc.household.nickname, scope: filter.scope === "all" ? "All statements shown" : "Statements needing attention" };
    const name = reportFileName(generatedAt, kind);
    if (kind === "csv") downloadText(name, reconciliationCsv(shown));
    else if (kind === "xlsx") downloadBytes(name, reconciliationXlsx(shown, meta), "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
    else downloadBytes(name, reconciliationPdf(shown, meta), "application/pdf");
    // Recorded in the audit trail; not an undoable change.
    const notUndoable = null;
    controller.apply(notUndoable, (d, now) => ({ doc: appendAudit(d, "report.exported", `Statement reconciliation exported as ${kind.toUpperCase()} (${shown.length} statement(s)).`, now), value: null }));
    setMessage(`${name} was offered as a download. It is not encrypted: keep it somewhere private.`);
  }

  async function replace(statementId: Id<"statement">, file: File) {
    if (!controller) return;
    setBusy(true);
    setMessage(`Reading ${file.name}…`);
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      const read = await readStatementFile(doc, file.name, bytes, { pdfReader: browserPdfReader });
      if (read.outcome.kind !== "parsed") {
        setMessage(
          read.outcome.kind === "unreadable"
            ? read.outcome.message
            : "This file needs a password or its columns matched first. Upload it on the Statements & accounts page, then delete the old statement there.",
        );
        return;
      }
      const parsed = read.outcome.parsed;
      const identity = await identityFor(doc, parsed);
      const outcome = controller.apply("Replace a statement with a corrected file", (d, now) => {
        const r = replaceStatement(d, statementId, { fileName: file.name, sha256: read.sha256, parsed, identity }, now);
        return { doc: r.doc, value: r.result };
      });
      setMessage(outcome.ok ? outcome.value.message : outcome.message);
    } catch {
      setMessage("The file couldn't be read from your computer. Check it isn't open in another program, then try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section aria-labelledby="statement-recon-heading" data-testid="statement-reconciliation">
      <h2 id="statement-recon-heading">Statement reconciliation</h2>
      <p data-testid="reconciliation-summary">
        {counts.discrepantStatements === 0
          ? `All ${plural(counts.total, "statement")} checked: ${counts.reconciled} reconciled, ${counts.transactionsOnly} with transactions only (nothing to check against)${counts.unassigned ? `, ${counts.unassigned} without an account` : ""}.`
          : `${plural(counts.discrepantStatements, "statement")} ${counts.discrepantStatements === 1 ? "needs" : "need"} reconciliation of ${counts.total}.`}
      </p>
      {counts.byCurrency.length > 0 && (
        <ul className="field-note" data-testid="reconciliation-counts">
          {counts.byCurrency.map((c) => (
            <li key={c.currency}>
              {c.currency}: {plural(c.creditIssues, "credit check")} and {plural(c.debitIssues, "debit check")} failed
              {c.closingIssues ? `, ${plural(c.closingIssues, "closing balance check")}` : ""}
              {c.runningIssues ? `, ${plural(c.runningIssues, "running balance check")}` : ""}. Each statement is listed on its own; differences are never added together.
            </li>
          ))}
        </ul>
      )}

      <div className="toolbar">
        <label className="inline-select">
          Show{" "}
          <select value={filter.scope} onChange={(e) => set({ scope: e.target.value as ReconciliationFilter["scope"] })} data-testid="recon-scope">
            <option value="exceptions">Statements needing attention</option>
            <option value="all">All statements</option>
          </select>
        </label>
        <label className="inline-select">
          Account{" "}
          <select value={filter.accountId ?? ""} onChange={(e) => set({ accountId: e.target.value || null })}>
            <option value="">All accounts</option>
            {doc.accounts.map((a) => (
              <option key={a.id} value={a.id}>{accountLabel(a)}</option>
            ))}
          </select>
        </label>
        <label className="inline-select">
          Status{" "}
          <select value={filter.status ?? ""} onChange={(e) => set({ status: (e.target.value || null) as ReconciliationStatus | null })}>
            <option value="">Any status</option>
            {(Object.keys(RECONCILIATION_STATUS_LABELS) as ReconciliationStatus[]).map((s) => (
              <option key={s} value={s}>{RECONCILIATION_STATUS_LABELS[s]}</option>
            ))}
          </select>
        </label>
        <label className="inline-select">
          Issue{" "}
          <select value={filter.issue ?? ""} onChange={(e) => set({ issue: (e.target.value || null) as IssueType | null })}>
            <option value="">Any issue</option>
            {(Object.keys(ISSUE_LABELS) as IssueType[]).map((s) => (
              <option key={s} value={s}>{ISSUE_LABELS[s]}</option>
            ))}
          </select>
        </label>
        {currencies.length > 1 && (
          <label className="inline-select">
            Currency{" "}
            <select value={filter.currency ?? ""} onChange={(e) => set({ currency: (e.target.value || null) as ReconciliationFilter["currency"] })}>
              <option value="">All</option>
              {currencies.map((c) => (
                <option key={c} value={c}>{c}</option>
              ))}
            </select>
          </label>
        )}
        <label className="inline-select">
          From <input type="date" value={filter.from ?? ""} onChange={(e) => set({ from: (e.target.value || null) as ReconciliationFilter["from"] })} />
        </label>
        <label className="inline-select">
          To <input type="date" value={filter.to ?? ""} onChange={(e) => set({ to: (e.target.value || null) as ReconciliationFilter["to"] })} />
        </label>
      </div>
      <div className="toolbar" aria-label="Export">
        <span className="field-note">{shown.length === 0 ? "No statements are shown, so there is nothing to export. Change what is shown above." : "Export what is shown:"}</span>
        <button type="button" className="button button-secondary" disabled={shown.length === 0} onClick={() => exportAs("xlsx")} data-testid="export-xlsx">Excel (XLSX)</button>
        <button type="button" className="button button-secondary" disabled={shown.length === 0} onClick={() => exportAs("pdf")} data-testid="export-pdf">PDF</button>
        <button type="button" className="button button-secondary" disabled={shown.length === 0} onClick={() => exportAs("csv")} data-testid="export-csv">CSV (evidence)</button>
      </div>
      {message && <p role="status" className="status-line" data-testid="recon-message">{message}</p>}

      {shown.length === 0 ? (
        <p className="muted" data-testid="no-exceptions">
          {filter.scope === "exceptions" ? "No statement needs attention. " : "No statements match. "}
          {filter.scope === "exceptions" && (
            <button type="button" className="button button-secondary" onClick={() => set({ scope: "all" })}>Show all statements</button>
          )}
        </p>
      ) : (
        <div className="table-wrap">
          <table className="table table-compact table-fit" data-testid="reconciliation-table">
            <thead>
              <tr>
                <th scope="col">Account and file</th>
                <th scope="col">Period</th>
                <th scope="col">Reconciliation status</th>
                <th scope="col">Reconciliation balance</th>
                <th scope="col">Closing balance check</th>
                <th scope="col">Comments</th>
                <th scope="col"><span className="visually-hidden">Actions</span></th>
              </tr>
            </thead>
            <tbody>
              {shown.map((r) => {
                const id = r.statement.id;
                const expanded = open.has(id);
                return (
                  <Fragment key={id}>
                    <tr data-testid="reconciliation-row">
                      <td className="cell-wrap">
                        {r.account ? accountLabel(r.account) : <span className="badge badge-warn">Unassigned</span>}
                        <div className="field-note">{r.statement.fileName}</div>
                      </td>
                      <td>{r.period.from ? formatDate(r.period.from) : "?"} to {r.period.to ? formatDate(r.period.to) : "?"}</td>
                      <td className="cell-status"><span className={`badge badge-${r.status}`}>{RECONCILIATION_STATUS_LABELS[r.status]}</span></td>
                      <td>{directionCell(r)}</td>
                      <td>{r.closing.text}</td>
                      <td className="cell-wrap cell-comments">
                        <ul className="comments-list">{r.comments.map((c) => <li key={c}>{c}</li>)}</ul>
                      </td>
                      <td>
                        <div className="button-row">
                          <button
                            type="button"
                            className="button button-secondary"
                            aria-expanded={expanded}
                            onClick={() => setOpen((prev) => { const next = new Set(prev); if (next.has(id)) next.delete(id); else next.add(id); return next; })}
                            data-testid="recon-toggle"
                          >
                            {expanded ? "Hide checks" : "Show checks"}
                          </button>
                          <label className={`button button-secondary${busy ? " button-disabled" : ""}`}>
                            Replace with a corrected file
                            <input type="file" className="visually-hidden" accept=".pdf,.csv,.txt,application/pdf,text/csv" disabled={busy} onChange={(e) => { const f = e.target.files?.[0]; if (f) void replace(id, f); e.target.value = ""; }} data-testid="replace-file" />
                          </label>
                        </div>
                      </td>
                    </tr>
                    {expanded && (
                      <tr>
                        <td colSpan={7}><ReconciliationDetail r={r} /></td>
                      </tr>
                    )}
                  </Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
