"use client";

import { useId, useMemo, useRef, useState, type DragEvent, type FormEvent } from "react";
import type { Id } from "@/lib/ids";
import { browserPdfReader } from "@/lib/pdf/browser";
import { MAX_PDF_BYTES, pdfPreviewFor } from "@/lib/pdf";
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
  type PdfText,
  type ReadFile,
  type ReadOptions,
  type StatementStatus,
} from "@/lib/ledger";
import type { SessionSnapshot } from "@/lib/session/controller";
import type { Link as MatchLink, PdfLayout, WorkspaceDocument } from "@/lib/workspace/schema";
import Link from "next/link";
import { confirmMatches, reconcileStatements } from "@/lib/reconcile";
import { ShowMore, useShowMore } from "@/components/common/ShowMore";
import { SecretInput } from "@/components/session/SecretInput";
import { linkKindLabel } from "@/components/reconciliation/shared";
import { useSessionController } from "@/components/session/SessionProvider";
import { downloadText, formatDate, plural } from "@/components/common/format";
import { ColumnMappingDialog } from "./ColumnMappingDialog";
import { LayoutReportDialog } from "./LayoutReportDialog";
import { PdfLayoutDialog } from "./PdfLayoutDialog";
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
      if (p.pdf) {
        const scanned = p.pdf.ocrPages
          ? ` ${plural(p.pdf.ocrPages, "scanned page")} ${p.pdf.ocrPages === 1 ? "was" : "were"} read with text recognition on this computer${p.pdf.ocrConfidence !== null ? ` (${p.pdf.ocrConfidence}% average confidence)` : ""}: check the figures.`
          : "";
        return `Ready: ${plural(p.rows.length, "transaction")} read from a ${plural(p.pdf.pages, "page")} PDF${p.pdf.provider ? ` (${p.pdf.provider})` : ""}${extra}.${scanned}`;
      }
      return `Ready: ${plural(p.rows.length, "transaction")} read with ${p.layoutName}${extra}.`;
    }
    case "blank-template":
      return "This is the blank template with no rows filled in, so there is nothing to import.";
    case "needs-layout":
      return "The app doesn't recognise this CSV layout yet. Match its columns once and it will be remembered.";
    case "needs-pdf-layout":
      return `${o.reason} Match its columns once and the layout will be remembered.`;
    case "needs-password":
      return o.incorrect
        ? "That password didn't open the statement. Check it and try again."
        : "This statement is protected with a password. Enter it to read the file; the password is used only to open this file and is never saved.";
    case "unreadable":
      return o.message;
  }
}

/** The PDF text of a staged file, if it has any (for corrections and the layout report). */
function pdfTextOf(item: Staged): PdfText | null {
  const o = item.read.outcome;
  if (o.kind === "parsed" || o.kind === "needs-pdf-layout") return o.pdf;
  return null;
}

/** Password entry for one protected PDF. The password lives only in this form until it is used. */
function PasswordForm({ item, disabled, onOpen }: { item: Staged; disabled: boolean; onOpen: (password: string) => Promise<void> }) {
  const id = useId();
  const [password, setPassword] = useState("");
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (password === "") return;
    const value = password;
    setPassword("");
    await onOpen(value);
  }
  return (
    <form className="password-row" onSubmit={(e) => void submit(e)}>
      <div>
        <label htmlFor={id}>Statement password for {item.fileName}</label>
        <SecretInput id={id} value={password} onChange={(e) => setPassword(e.target.value)} disabled={disabled} data-testid="pdf-password" />
      </div>
      <button type="submit" className="button" disabled={disabled || password === ""} data-testid="pdf-password-open">
        Open
      </button>
    </form>
  );
}

export function StatementsSection({ session }: { session: OpenSnapshot }) {
  const controller = useSessionController();
  const doc = session.document;
  const inputRef = useRef<HTMLInputElement>(null);
  const inputId = useId();
  const [staged, setStaged] = useState<Staged[]>([]);
  const [results, setResults] = useState<string[]>([]);
  const [matched, setMatched] = useState<readonly MatchLink[]>([]);
  const [progress, setProgress] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const [mapping, setMapping] = useState<Staged | null>(null);
  const [pdfMapping, setPdfMapping] = useState<Staged | null>(null);
  const [report, setReport] = useState<PdfText | null>(null);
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
    const outcome = controller.apply<{ results: ImportResult[]; matched: readonly MatchLink[] }>(label, (d, now) => {
      const r = importStatements(d, requests, now);
      return { doc: r.doc, value: { results: r.results, matched: r.matched } };
    });
    if (!outcome.ok) {
      setMessage(outcome.message);
      return;
    }
    const done = new Set(items.map((i) => i.key));
    setStaged((prev) => prev.filter((s) => !done.has(s.key)));
    setResults((prev) => [...outcome.value.results.map(describeResult), ...prev].slice(0, 200));
    if (outcome.value.matched.length > 0) setMatched((prev) => [...outcome.value.matched, ...prev]);
  }

  async function read(fileName: string, bytes: Uint8Array, options: ReadOptions, label: string): Promise<ReadFile> {
    return readStatementFile(doc, fileName, bytes, { pdfReader: browserPdfReader, onProgress: (step) => setProgress(`${label}: ${step}`), ...options });
  }

  async function handleFiles(list: FileList | File[]) {
    setMessage(null);
    const files = Array.from(list);
    if (files.length === 0) return;
    if (files.length > MAX_FILES_PER_BATCH) {
      setMessage(`Choose up to ${MAX_FILES_PER_BATCH} files at a time.`);
      return;
    }
    const staged: Staged[] = [];
    for (const [index, file] of files.entries()) {
      const label = `Reading file ${index + 1} of ${files.length}: ${file.name}`;
      setProgress(label);
      let item: Staged;
      if (file.size > MAX_PDF_BYTES) {
        item = { key: `s${stagedCounter++}`, fileName: file.name, bytes: new Uint8Array(), read: { fileName: file.name, sha256: "", outcome: { kind: "unreadable", message: `The file is larger than ${MAX_PDF_BYTES / 1024 / 1024} MB.` } }, chosenAccountId: null };
      } else {
        try {
          const bytes = new Uint8Array(await file.arrayBuffer());
          item = { key: `s${stagedCounter++}`, fileName: file.name, bytes, read: await read(file.name, bytes, {}, label), chosenAccountId: null };
        } catch {
          item = { key: `s${stagedCounter++}`, fileName: file.name, bytes: new Uint8Array(), read: { fileName: file.name, sha256: "", outcome: { kind: "unreadable", message: "The file couldn't be read from your computer. Check it isn't open in another program, then try again." } }, chosenAccountId: null };
        }
      }
      staged.push(item);
    }
    setProgress(null);
    setStaged((prev) => [...prev, ...staged]);
    if (automatic) await importItems(staged.filter((s) => s.read.outcome.kind === "parsed"), doc);
    if (inputRef.current) inputRef.current.value = "";
  }

  async function replaceStaged(item: Staged, read: ReadFile) {
    const updated: Staged = { ...item, read };
    setStaged((prev) => prev.map((s) => (s.key === item.key ? updated : s)));
    if (automatic && updated.read.outcome.kind === "parsed") await importItems([updated], doc);
  }

  async function openWithPassword(item: Staged, password: string) {
    const label = `Opening ${item.fileName}`;
    setProgress(label);
    try {
      await replaceStaged(item, await read(item.fileName, item.bytes, { password }, label));
    } finally {
      setProgress(null);
    }
  }

  async function afterLayoutSaved(item: Staged, known: KnownLayout) {
    setMapping(null);
    await replaceStaged(item, await readStatementFile(doc, item.fileName, item.bytes, { layout: known }));
  }

  async function afterPdfLayoutSaved(item: Staged, layout: PdfLayout) {
    setPdfMapping(null);
    const pdf = pdfTextOf(item);
    if (!pdf) return;
    await replaceStaged(item, await readStatementFile(doc, item.fileName, item.bytes, { pdfPages: pdf.pages, pdfLayout: layout }));
  }

  function onDrop(event: DragEvent) {
    event.preventDefault();
    setDragging(false);
    if (!busy) void handleFiles(event.dataTransfer.files);
  }

  // ── Statement list ─────────────────────────────────────────────────────────
  const reconciliations = useMemo(() => new Map(reconcileStatements(doc).map((r) => [r.statement.id as string, r])), [doc]);
  const toCheck = [...reconciliations.values()].filter((r) => r.status === "needs-reconciliation").length;
  const rows = useMemo(
    () =>
      doc.statements
        .map((statement) => {
          const checks = checkStatement(doc, statement);
          return { statement, checks, status: statementStatus(statement, checks), period: statementPeriod(doc, statement), account: doc.accounts.find((a) => a.id === statement.accountId) ?? null, comments: reconciliations.get(statement.id)?.comments ?? [] };
        })
        .sort((a, b) => ((b.period.to ?? "") === (a.period.to ?? "") ? (b.statement.importedAt < a.statement.importedAt ? -1 : 1) : (b.period.to ?? "") < (a.period.to ?? "") ? -1 : 1)),
    [doc, reconciliations],
  );
  const visible = rows.filter(
    (r) => (accountFilter === "all" || (accountFilter === "unassigned" ? r.statement.accountId === null : r.statement.accountId === accountFilter)) && (statusFilter === "all" || r.status === statusFilter),
  );
  const more = useShowMore(visible.length, 25);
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
        Choose one or more PDF statements from your bank (CSV exports work too). Usable transactions are added straight away; anything that needs
        your attention is listed below. Scanned statements are read with text recognition on this computer, and nothing is sent anywhere.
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
            accept=".pdf,.csv,.txt,application/pdf,text/csv"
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
        <p className="field-note">Or drag files here. PDF statements up to {MAX_PDF_BYTES / 1024 / 1024} MB and CSV files up to 20 MB, up to {MAX_FILES_PER_BATCH} at a time.</p>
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

      {matched.filter((l) => doc.links.some((x) => x.id === l.id && !x.confirmed)).length > 0 && (
        <div className="callout callout-stack" role="status" data-testid="auto-match-notice">
          {(() => {
            const pending = matched.filter((l) => doc.links.some((x) => x.id === l.id && !x.confirmed));
            return (
              <>
                <p>
                  <strong>{plural(pending.length, "payment")} matched automatically between your accounts.</strong> {pending.length === 1 ? "It is" : "They are"} counted once, as{" "}
                  {[...new Set(pending.map((l) => linkKindLabel(doc, l).toLowerCase()))].join(" or ")}, not as spending or income.
                </p>
                <div className="button-row">
                  <button
                    type="button"
                    className="button"
                    disabled={busy}
                    onClick={() => {
                      const ids = pending.map((l) => l.id);
                      const r = controller?.apply(ids.length === 1 ? "Keep a match" : `Keep ${ids.length} matches`, (d, now) => ({ doc: confirmMatches(d, ids, now), value: null }));
                      if (r && !r.ok) setMessage(r.message);
                      else setMatched([]);
                    }}
                    data-testid="keep-auto-matches"
                  >
                    Looks right: keep {pending.length === 1 ? "it" : "them"}
                  </button>
                  <Link className="button button-secondary" href="/reconciliation/#matches" data-testid="review-auto-matches">
                    Review or change
                  </Link>
                </div>
              </>
            );
          })()}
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
                  <p className="field-note" data-testid="staged-message">{stagedMessage(item)}</p>
                  {item.read.outcome.kind === "needs-password" && <PasswordForm item={item} disabled={busy} onOpen={(password) => openWithPassword(item, password)} />}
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
                  {item.read.outcome.kind === "needs-pdf-layout" && (
                    <button type="button" className="button" onClick={() => setPdfMapping(item)} data-testid="match-pdf-columns">
                      Match columns
                    </button>
                  )}
                  {item.read.outcome.kind === "parsed" && item.read.outcome.parsed.format === "pdf" && (
                    <button type="button" className="button button-secondary" onClick={() => setPdfMapping(item)} data-testid="change-pdf-columns">
                      Change column matching
                    </button>
                  )}
                  {pdfTextOf(item) && (
                    <button type="button" className="button button-secondary" onClick={() => setReport(pdfTextOf(item))} data-testid="layout-report">
                      Layout report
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
      {toCheck > 0 && (
        <p data-testid="statements-to-check">
          <Link href="/reconciliation/">{plural(toCheck, "statement")} to check</Link> — their figures don&apos;t all agree. View details on the Reconciliation page.
        </p>
      )}
      {doc.statements.length === 0 ? (
        <p className="muted" data-testid="no-statements">No statements uploaded yet.</p>
      ) : (
        <>
          <div className="toolbar">
            <label className="inline-select">
              Account{" "}
              <select value={accountFilter} onChange={(e) => { setAccountFilter(e.target.value); more.reset(); }}>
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
              <select value={statusFilter} onChange={(e) => { setStatusFilter(e.target.value); more.reset(); }}>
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
            <button type="button" className="button button-secondary" onClick={() => setSelected(new Set(visible.slice(0, more.shown).map((r) => r.statement.id)))}>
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
            <table className="table table-compact" data-testid="statement-table">
              <thead>
                <tr>
                  <th scope="col"><span className="visually-hidden">Select</span></th>
                  <th scope="col">File</th>
                  <th scope="col">Account</th>
                  <th scope="col">Dates covered</th>
                  <th scope="col">Transactions</th>
                  <th scope="col">Status</th>
                  <th scope="col">Comments</th>
                  <th scope="col"><span className="visually-hidden">Actions</span></th>
                </tr>
              </thead>
              <tbody>
                {visible.slice(0, more.shown).map(({ statement, checks, status, period, account, comments }) => (
                  <tr key={statement.id} data-testid="statement-row">
                    <td>
                      <input type="checkbox" aria-label={`Select ${statement.fileName}`} checked={selected.has(statement.id)} onChange={() => toggle(statement.id)} />
                    </td>
                    <td className="cell-wrap">
                      {statement.fileName}
                      {statement.pdf && statement.pdf.ocrPages > 0 && (
                        <>
                          {" "}
                          <span className="badge badge-scanned">Scanned</span>
                        </>
                      )}
                    </td>
                    <td>{account ? accountLabel(account) : <span className="badge badge-warn">Unassigned</span>}</td>
                    <td>
                      {period.from && period.to ? `${formatDate(period.from)} to ${formatDate(period.to)}` : "Not known"}
                      {!period.reported && period.from && <div className="field-note">first to last transaction</div>}
                    </td>
                    <td>
                      {(checks.rows - checks.hiddenDuplicates).toLocaleString("en-GB")}
                      {checks.hiddenDuplicates > 0 && <div className="field-note">{plural(checks.hiddenDuplicates, "row")} already recorded</div>}
                    </td>
                    <td className="cell-status">
                      <span className={`badge badge-${status}`}>{STATEMENT_STATUS_LABELS[status]}</span>
                    </td>
                    <td className="cell-wrap cell-comments" data-testid="statement-comments">
                      <ul className="comments-list">
                        {comments.map((c) => (
                          <li key={c}>{c}</li>
                        ))}
                      </ul>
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
          <ShowMore more={more} noun="statements" testId="statements-show" />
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
      {pdfMapping && pdfTextOf(pdfMapping) && (
        <PdfLayoutDialog
          fileName={pdfMapping.fileName}
          preview={pdfMapping.read.outcome.kind === "needs-pdf-layout" ? pdfMapping.read.outcome.preview : pdfPreviewFor(pdfTextOf(pdfMapping)?.pages ?? [])}
          pages={pdfTextOf(pdfMapping)?.pages ?? []}
          provider={pdfMapping.read.outcome.kind === "needs-pdf-layout" ? pdfMapping.read.outcome.provider : pdfMapping.read.outcome.kind === "parsed" ? (pdfMapping.read.outcome.parsed.pdf?.provider ?? null) : null}
          onClose={() => setPdfMapping(null)}
          onSaved={(layout) => void afterPdfLayoutSaved(pdfMapping, layout)}
        />
      )}
      {report && <LayoutReportDialog pdf={report} onClose={() => setReport(null)} />}
      {details && <StatementDetailsDialog statementId={details} onClose={() => setDetails(null)} />}
    </section>
  );
}
