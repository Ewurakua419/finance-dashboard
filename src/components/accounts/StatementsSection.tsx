"use client";

import { useId, useMemo, useRef, useState, type DragEvent } from "react";
import { MAX_CSV_BYTES } from "@/lib/csv/parse";
import type { Id } from "@/lib/ids";
import {
  STATEMENT_STATUS_LABELS,
  TEMPLATE_FILE_NAME,
  TEMPLATE_GUIDE_FILE_NAME,
  accountLabel,
  blankTemplateCsv,
  checkStatement,
  deleteStatements,
  describeResult,
  identityFor,
  importStatements,
  MAX_FILES_PER_BATCH,
  previewStatementDeletion,
  readStatementFile,
  reassignStatements,
  statementPeriod,
  statementStatus,
  templateGuide,
  type ImportRequest,
  type ImportResult,
  type KnownLayout,
  type ReadFile,
  type StatementStatus,
} from "@/lib/ledger";
import type { SessionSnapshot } from "@/lib/session/controller";
import type { WorkspaceDocument } from "@/lib/workspace/schema";
import { useSessionController } from "@/components/session/SessionProvider";
import { downloadText, formatDate, plural } from "@/components/common/format";
import { ColumnMappingDialog } from "./ColumnMappingDialog";
import { StatementDetailsDialog } from "./StatementDetailsDialog";

type OpenSnapshot = Extract<SessionSnapshot, { kind: "open" }>;

interface Staged {
  readonly key: string;
  readonly fileName: string;
  readonly bytes: Uint8Array;
  readonly read: ReadFile;
  readonly chosenAccountId: Id<"account"> | null;
}

let stagedCounter = 0;

function stagedMessage(item: Staged): string {
  const o = item.read.outcome;
  switch (o.kind) {
    case "parsed": {
      const p = o.parsed;
      const extra = p.skippedCount ? `, ${plural(p.skippedCount, "row")} can't be read` : "";
      return `Ready: ${plural(p.rows.length, "transaction")} read with ${p.layoutName}${extra}.`;
    }
    case "blank-template":
      return "This is the blank template with no rows filled in, so there is nothing to import.";
    case "needs-layout":
      return "The app doesn't recognise this CSV layout yet. Match its columns once and it will be remembered.";
    case "unreadable":
      return o.message;
  }
}

export function StatementsSection({ session }: { session: OpenSnapshot }) {
  const controller = useSessionController();
  const doc = session.document;
  const inputRef = useRef<HTMLInputElement>(null);
  const inputId = useId();
  const [staged, setStaged] = useState<Staged[]>([]);
  const [results, setResults] = useState<string[]>([]);
  const [progress, setProgress] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const [mapping, setMapping] = useState<Staged | null>(null);
  const [details, setDetails] = useState<Id<"statement"> | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [accountFilter, setAccountFilter] = useState<string>("all");
  const [statusFilter, setStatusFilter] = useState<string>("all");
  const [moveTo, setMoveTo] = useState<string>("");
  const busy = session.busy !== null || progress !== null;
  const automatic = doc.settings.importMode === "automatic";

  async function importItems(items: readonly Staged[], current: WorkspaceDocument) {
    if (!controller || items.length === 0) return;
    const requests: ImportRequest[] = [];
    for (const item of items) {
      if (item.read.outcome.kind !== "parsed") continue;
      const parsed = item.read.outcome.parsed;
      requests.push({ fileName: item.fileName, sha256: item.read.sha256, parsed, identity: await identityFor(current, parsed), chosenAccountId: item.chosenAccountId });
    }
    const label = `Import ${plural(requests.length, "file")}`;
    const outcome = controller.apply<ImportResult[]>(label, (d, now) => {
      const r = importStatements(d, requests, now);
      return { doc: r.doc, value: r.results };
    });
    if (!outcome.ok) {
      setMessage(outcome.message);
      return;
    }
    const done = new Set(items.map((i) => i.key));
    setStaged((prev) => prev.filter((s) => !done.has(s.key)));
    setResults((prev) => [...outcome.value.map(describeResult), ...prev].slice(0, 200));
  }

  async function handleFiles(list: FileList | File[]) {
    setMessage(null);
    const files = Array.from(list);
    if (files.length === 0) return;
    if (files.length > MAX_FILES_PER_BATCH) {
      setMessage(`Choose up to ${MAX_FILES_PER_BATCH} files at a time.`);
      return;
    }
    const read: Staged[] = [];
    for (const [index, file] of files.entries()) {
      setProgress(`Reading file ${index + 1} of ${files.length}: ${file.name}`);
      let item: Staged;
      if (file.size > MAX_CSV_BYTES) {
        item = { key: `s${stagedCounter++}`, fileName: file.name, bytes: new Uint8Array(), read: { fileName: file.name, sha256: "", outcome: { kind: "unreadable", message: "The file is larger than 20 MB. Export a shorter date range." } }, chosenAccountId: null };
      } else {
        try {
          const bytes = new Uint8Array(await file.arrayBuffer());
          item = { key: `s${stagedCounter++}`, fileName: file.name, bytes, read: await readStatementFile(doc, file.name, bytes), chosenAccountId: null };
        } catch {
          item = { key: `s${stagedCounter++}`, fileName: file.name, bytes: new Uint8Array(), read: { fileName: file.name, sha256: "", outcome: { kind: "unreadable", message: "The file couldn't be read from your computer. Check it isn't open in another program, then try again." } }, chosenAccountId: null };
        }
      }
      read.push(item);
    }
    setProgress(null);
    if (automatic) {
      setStaged((prev) => [...prev, ...read]);
      await importItems(read.filter((s) => s.read.outcome.kind === "parsed"), doc);
    } else {
      setStaged((prev) => [...prev, ...read]);
    }
    if (inputRef.current) inputRef.current.value = "";
  }

  async function afterLayoutSaved(item: Staged, known: KnownLayout) {
    setMapping(null);
    const reread: Staged = { ...item, read: await readStatementFile(doc, item.fileName, item.bytes, known) };
    setStaged((prev) => prev.map((s) => (s.key === item.key ? reread : s)));
    if (automatic && reread.read.outcome.kind === "parsed") await importItems([reread], doc);
  }

  function onDrop(event: DragEvent) {
    event.preventDefault();
    setDragging(false);
    if (!busy) void handleFiles(event.dataTransfer.files);
  }

  // ── Statement list ─────────────────────────────────────────────────────────
  const rows = useMemo(
    () =>
      doc.statements
        .map((statement) => {
          const checks = checkStatement(doc, statement);
          return { statement, checks, status: statementStatus(statement, checks), period: statementPeriod(doc, statement), account: doc.accounts.find((a) => a.id === statement.accountId) ?? null };
        })
        .sort((a, b) => ((b.period.to ?? "") === (a.period.to ?? "") ? (b.statement.importedAt < a.statement.importedAt ? -1 : 1) : (b.period.to ?? "") < (a.period.to ?? "") ? -1 : 1)),
    [doc],
  );
  const visible = rows.filter(
    (r) => (accountFilter === "all" || (accountFilter === "unassigned" ? r.statement.accountId === null : r.statement.accountId === accountFilter)) && (statusFilter === "all" || r.status === statusFilter),
  );
  const selectedIds = visible.map((r) => r.statement.id).filter((id) => selected.has(id));

  function toggle(id: string) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function deleteSelected() {
    if (!controller || selectedIds.length === 0) return;
    const preview = previewStatementDeletion(doc, selectedIds);
    const restored = preview.restoredFromOtherStatements ? ` ${plural(preview.restoredFromOtherStatements, "row")} recorded in other statements will count again.` : "";
    if (!window.confirm(`Delete ${plural(preview.statements, "statement")} and ${plural(preview.transactions, "transaction")} recorded from them?${restored} Your files are not changed, and you can undo this.`)) return;
    const result = controller.apply(`Delete ${plural(selectedIds.length, "statement")}`, (d, now) => ({ doc: deleteStatements(d, selectedIds, now), value: null }));
    setMessage(result.ok ? null : result.message);
    if (result.ok) setSelected(new Set());
  }

  function moveSelected() {
    if (!controller || selectedIds.length === 0 || moveTo === "") return;
    const target = moveTo === "unassigned" ? null : (moveTo as Id<"account">);
    const result = controller.apply(`Move ${plural(selectedIds.length, "statement")}`, (d, now) => ({ doc: reassignStatements(d, selectedIds, target, now), value: null }));
    setMessage(result.ok ? null : result.message);
    if (result.ok) setSelected(new Set());
  }

  const hasUnassigned = doc.statements.some((s) => s.accountId === null);

  return (
    <section className="card" aria-labelledby="statements-heading" data-testid="statements-section">
      <h2 id="statements-heading">Statements</h2>
      <p className="field-note">
        Choose one or more statement files. Usable transactions are added straight away; anything that needs your attention is listed below.
        Reading PDF statements comes in the next build: for now use your bank&apos;s CSV export or the blank statement-data template.
      </p>

      <div className={`drop-zone${dragging ? " drop-zone-active" : ""}`} onDragOver={(e) => { e.preventDefault(); setDragging(true); }} onDragLeave={() => setDragging(false)} onDrop={onDrop} data-testid="drop-zone">
        <div className="button-row">
          <label htmlFor={inputId} className={`button${busy ? " button-disabled" : ""}`}>
            Upload statements / Choose files
          </label>
          <input
            id={inputId}
            ref={inputRef}
            type="file"
            multiple
            accept=".csv,.txt,text/csv"
            className="visually-hidden"
            disabled={busy}
            data-testid="statement-file-input"
            onChange={(e) => e.target.files && void handleFiles(e.target.files)}
          />
          <button type="button" className="button button-secondary" onClick={() => downloadText(TEMPLATE_FILE_NAME, blankTemplateCsv())} data-testid="download-template">
            Download blank template
          </button>
          <button type="button" className="button button-secondary" onClick={() => downloadText(TEMPLATE_GUIDE_FILE_NAME, templateGuide(), "text/plain;charset=utf-8")}>
            Template guide
          </button>
        </div>
        <p className="field-note">Or drag files here. CSV files up to 20 MB, up to {MAX_FILES_PER_BATCH} at a time.</p>
      </div>

      <fieldset className="radio-row">
        <legend>When files are chosen</legend>
        <label>
          <input type="radio" name="import-mode" checked={automatic} disabled={busy} onChange={() => controller?.setImportMode("automatic")} /> Import usable transactions automatically (recommended)
        </label>
        <label>
          <input type="radio" name="import-mode" checked={!automatic} disabled={busy} onChange={() => controller?.setImportMode("review")} data-testid="review-mode" /> Let me review each file before importing
        </label>
      </fieldset>

      {progress && <p role="status" className="tone-busy status-line">{progress}</p>}
      {message && <p role="alert" className="form-error" data-testid="statements-message">{message}</p>}

      {results.length > 0 && (
        <div className="results" aria-live="polite">
          <h3>Results</h3>
          <ul data-testid="import-results">
            {results.map((line, i) => (
              <li key={`${i}-${line}`}>{line}</li>
            ))}
          </ul>
          <button type="button" className="button button-secondary" onClick={() => setResults([])}>
            Clear results
          </button>
        </div>
      )}

      {staged.length > 0 && (
        <div className="staged">
          <h3>Files waiting</h3>
          <ul className="staged-list" data-testid="staged-files">
            {staged.map((item) => (
              <li key={item.key} className="staged-item">
                <div>
                  <strong>{item.fileName}</strong>
                  <p className="field-note">{stagedMessage(item)}</p>
                </div>
                <div className="button-row">
                  {item.read.outcome.kind === "parsed" && (
                    <label className="inline-select">
                      Account{" "}
                      <select
                        value={item.chosenAccountId ?? ""}
                        onChange={(e) => {
                          const value = e.target.value === "" ? null : (e.target.value as Id<"account">);
                          setStaged((prev) => prev.map((s) => (s.key === item.key ? { ...s, chosenAccountId: value } : s)));
                        }}
                      >
                        <option value="">Work it out from the file</option>
                        {doc.accounts.map((a) => (
                          <option key={a.id} value={a.id}>
                            {accountLabel(a)}
                          </option>
                        ))}
                      </select>
                    </label>
                  )}
                  {item.read.outcome.kind === "needs-layout" && (
                    <button type="button" className="button" onClick={() => setMapping(item)} data-testid="match-columns">
                      Match columns
                    </button>
                  )}
                  {item.read.outcome.kind === "parsed" && item.read.outcome.parsed.format === "csv-layout" && (
                    <button type="button" className="button button-secondary" onClick={() => setMapping(item)}>
                      Change column matching
                    </button>
                  )}
                  {item.read.outcome.kind === "parsed" && (
                    <button type="button" className="button" disabled={busy} onClick={() => void importItems([item], doc)} data-testid="import-staged">
                      Import
                    </button>
                  )}
                  <button type="button" className="button button-secondary" onClick={() => setStaged((prev) => prev.filter((s) => s.key !== item.key))}>
                    Remove
                  </button>
                </div>
              </li>
            ))}
          </ul>
          {staged.filter((s) => s.read.outcome.kind === "parsed").length > 1 && (
            <button type="button" className="button" disabled={busy} onClick={() => void importItems(staged.filter((s) => s.read.outcome.kind === "parsed"), doc)}>
              Import all ready files
            </button>
          )}
        </div>
      )}

      <h3>Uploaded statements</h3>
      {doc.statements.length === 0 ? (
        <p className="muted" data-testid="no-statements">No statements uploaded yet.</p>
      ) : (
        <>
          <div className="toolbar">
            <label className="inline-select">
              Account{" "}
              <select value={accountFilter} onChange={(e) => setAccountFilter(e.target.value)}>
                <option value="all">All accounts</option>
                {hasUnassigned && <option value="unassigned">Unassigned</option>}
                {doc.accounts.map((a) => (
                  <option key={a.id} value={a.id}>
                    {accountLabel(a)}
                  </option>
                ))}
              </select>
            </label>
            <label className="inline-select">
              Status{" "}
              <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
                <option value="all">Any status</option>
                {(Object.keys(STATEMENT_STATUS_LABELS) as StatementStatus[]).map((s) => (
                  <option key={s} value={s}>
                    {STATEMENT_STATUS_LABELS[s]}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <div className="toolbar" aria-label="Bulk actions">
            <button type="button" className="button button-secondary" onClick={() => setSelected(new Set(visible.map((r) => r.statement.id)))}>
              Select all shown
            </button>
            <button type="button" className="button button-secondary" disabled={selectedIds.length === 0} onClick={() => setSelected(new Set())}>
              Clear selection
            </button>
            <span className="muted" data-testid="selected-count">{plural(selectedIds.length, "statement")} selected</span>
            <button type="button" className="button button-danger" disabled={selectedIds.length === 0 || busy} onClick={deleteSelected} data-testid="delete-statements">
              Delete selected
            </button>
            <label className="inline-select">
              Move selected to{" "}
              <select value={moveTo} onChange={(e) => setMoveTo(e.target.value)} data-testid="move-to">
                <option value="">Choose…</option>
                {doc.accounts.map((a) => (
                  <option key={a.id} value={a.id}>
                    {accountLabel(a)}
                  </option>
                ))}
                <option value="unassigned">Unassigned</option>
              </select>
            </label>
            <button type="button" className="button button-secondary" disabled={selectedIds.length === 0 || moveTo === "" || busy} onClick={moveSelected} data-testid="move-statements">
              Move
            </button>
          </div>
          <div className="table-wrap">
            <table className="table" data-testid="statement-table">
              <thead>
                <tr>
                  <th scope="col"><span className="visually-hidden">Select</span></th>
                  <th scope="col">File</th>
                  <th scope="col">Account</th>
                  <th scope="col">Dates covered</th>
                  <th scope="col">Transactions</th>
                  <th scope="col">Status</th>
                  <th scope="col"><span className="visually-hidden">Actions</span></th>
                </tr>
              </thead>
              <tbody>
                {visible.map(({ statement, checks, status, period, account }) => (
                  <tr key={statement.id} data-testid="statement-row">
                    <td>
                      <input type="checkbox" aria-label={`Select ${statement.fileName}`} checked={selected.has(statement.id)} onChange={() => toggle(statement.id)} />
                    </td>
                    <td className="cell-wrap">{statement.fileName}</td>
                    <td>{account ? accountLabel(account) : <span className="badge badge-warn">Unassigned</span>}</td>
                    <td>
                      {period.from && period.to ? `${formatDate(period.from)} to ${formatDate(period.to)}` : "Not known"}
                      {!period.reported && period.from && <div className="field-note">first to last transaction</div>}
                    </td>
                    <td>
                      {(checks.rows - checks.hiddenDuplicates).toLocaleString("en-GB")}
                      {checks.hiddenDuplicates > 0 && <div className="field-note">{plural(checks.hiddenDuplicates, "row")} already recorded</div>}
                    </td>
                    <td>
                      <span className={`badge badge-${status}`}>{STATEMENT_STATUS_LABELS[status]}</span>
                    </td>
                    <td>
                      <button type="button" className="button button-secondary" onClick={() => setDetails(statement.id)}>
                        Details
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}

      {mapping && (
        <ColumnMappingDialog
          fileName={mapping.fileName}
          bytes={mapping.bytes}
          onClose={() => setMapping(null)}
          onSaved={(known) => void afterLayoutSaved(mapping, known)}
        />
      )}
      {details && <StatementDetailsDialog statementId={details} onClose={() => setDetails(null)} />}
    </section>
  );
}
