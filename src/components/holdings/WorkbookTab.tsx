"use client";

import { useState, type ChangeEvent } from "react";
import { isLocalDate, type LocalDate } from "@/lib/dates";
import { applyImport, blankTemplate, exportWorkbook, parseWorkbook, previewImport, workbookFileName, type ImportPreview, type ParsedWorkbook, type RowAction } from "@/lib/holdings";
import { MAX_XLSX_BYTES } from "@/lib/export/xlsx-read";
import { PRIVACY_NOTE } from "@/lib/reconcile";
import { appendAudit } from "@/lib/workspace/document";
import type { OpenSnapshot } from "@/components/categories/common";
import { downloadBytes } from "@/components/common/format";
import { useSessionController } from "@/components/session/SessionProvider";
import { Feedback, today, useContext } from "./common";

const XLSX_TYPE = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

const ACTION_LABELS: Record<RowAction, string> = {
  add: "New",
  update: "Changes",
  unchanged: "No change",
  conflict: "Needs a decision",
  error: "Can't import",
};

/** §9.5: the valuation workbook — export, blank template and a previewed, undoable re-import. */
export function WorkbookTab({ session }: { session: OpenSnapshot }) {
  const doc = session.document;
  const controller = useSessionController();
  const context = useContext(doc);
  const [asOf, setAsOf] = useState<string>(today());
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [parsed, setParsed] = useState<ParsedWorkbook | null>(null);
  const [preview, setPreview] = useState<ImportPreview | null>(null);
  const [busy, setBusy] = useState(false);

  function download(kind: "export" | "template") {
    if (!controller) return;
    const now = new Date();
    if (kind === "export" && !window.confirm(`${PRIVACY_NOTE}\n\nExport your assets, debts and valuations as an Excel workbook?`)) return;
    try {
      const bytes = kind === "export" ? exportWorkbook(doc, { asOf: (isLocalDate(asOf) ? asOf : today()) as LocalDate, context, now }) : blankTemplate(now);
      const name = workbookFileName(kind, now);
      downloadBytes(name, bytes, XLSX_TYPE);
      if (kind === "export") {
        const notUndoable = null;
        controller.apply(notUndoable, (d, at) => ({ doc: appendAudit(d, "report.exported", "Valuation workbook exported.", at), value: null }));
        setMessage(`${name} was offered as a download. It is not encrypted: keep it somewhere private.`);
      } else {
        setMessage(`${name} was offered as a download. It holds no data until you fill it in.`);
      }
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }

  async function choose(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    setParsed(null);
    setPreview(null);
    setMessage(null);
    setError(null);
    if (!file) return;
    if (file.size > MAX_XLSX_BYTES) {
      setError(`That file is larger than ${Math.round(MAX_XLSX_BYTES / 1_000_000)} MB; a valuation workbook is much smaller. Check it's the right file.`);
      return;
    }
    setBusy(true);
    try {
      const p = await parseWorkbook(new Uint8Array(await file.arrayBuffer()), file.name);
      setParsed(p);
      setPreview(previewImport(doc, p));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  function apply() {
    if (!controller || !parsed) return;
    const result = controller.apply("Import valuation workbook", (d, now) => ({ doc: applyImport(d, parsed, now).doc, value: null }));
    if (result.ok) {
      const c = preview?.counts;
      setMessage(`Imported${c ? `: ${c.add} new, ${c.update} updated` : ""}. Use Undo to reverse the whole import.`);
      setError(null);
      setParsed(null);
      setPreview(null);
    } else {
      setError(result.message);
    }
  }

  const importable = preview && !preview.refused && preview.counts.add + preview.counts.update > 0;
  return (
    <section aria-labelledby="workbook-heading">
      <h2 id="workbook-heading">Valuation workbook</h2>
      <p className="field-note">
        Keep your valuations in Excel if you prefer. The export has every asset, debt, value, rate and amount set aside, with totals worked out by formulas you can
        check. Fill in the yellow cells, then import it back: you see every change first, and the import can be undone. Grey cells are worked out and never imported.
      </p>
      <Feedback message={message} error={error} testId="workbook" />
      <div className="toolbar">
        <label className="inline-select">
          Position on <input type="date" value={asOf} onChange={(e) => setAsOf(e.target.value)} data-testid="workbook-asof" />
        </label>
        <button type="button" className="button" onClick={() => download("export")} data-testid="workbook-export">Export my valuations</button>
        <button type="button" className="button button-secondary" onClick={() => download("template")} data-testid="workbook-template">Download a blank template</button>
      </div>

      <h3>Import a workbook</h3>
      <div className="field">
        <label>
          Choose an .xlsx file
          <input type="file" accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" onChange={choose} disabled={busy} data-testid="workbook-file" />
        </label>
        <p className="field-note">The file is read on this device only. Formulas are never run; values you typed are checked one by one.</p>
      </div>
      {busy && <p className="muted" role="status">Reading the workbook…</p>}
      {preview && (
        <div data-testid="workbook-preview">
          {preview.refused ? (
            <p className="form-error" role="alert" data-testid="workbook-refused">{preview.refused}</p>
          ) : (
            <p className="stat-line" data-testid="workbook-counts">
              {preview.counts.add} new, {preview.counts.update} changed, {preview.counts.unchanged} unchanged, {preview.counts.conflict} needing a decision, {preview.counts.error} that can&apos;t be imported.
            </p>
          )}
          {preview.warnings.map((w) => (
            <p key={w} className="callout" data-testid="workbook-warning">{w}</p>
          ))}
          {preview.rows.some((r) => r.action !== "unchanged") && (
            <div className="table-wrap">
              <table className="table table-compact" data-testid="workbook-rows">
                <thead><tr><th scope="col">Sheet</th><th scope="col" className="num">Row</th><th scope="col">Item</th><th scope="col">Result</th><th scope="col">Details</th></tr></thead>
                <tbody>
                  {preview.rows.filter((r) => r.action !== "unchanged").map((r) => (
                    <tr key={`${r.sheet}-${r.row}-${r.label}`} data-testid="workbook-row" data-action={r.action}>
                      <td>{r.sheet}</td>
                      <td className="num">{r.row}</td>
                      <td>{r.label}</td>
                      <td>{r.action === "conflict" || r.action === "error" ? <span className="badge">{ACTION_LABELS[r.action]}</span> : ACTION_LABELS[r.action]}</td>
                      <td>{r.messages.join(" ")}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {!preview.refused && (preview.counts.conflict > 0 || preview.counts.error > 0) && (
            <p className="field-note">Rows needing a decision or that can&apos;t be imported are skipped. Fix them in the workbook (or here in the app) and import again.</p>
          )}
          <div className="button-row">
            <button type="button" className="button" onClick={apply} disabled={!importable} data-testid="workbook-apply">Import these changes</button>
            <button type="button" className="button button-secondary" onClick={() => { setParsed(null); setPreview(null); }} data-testid="workbook-cancel">Cancel</button>
          </div>
        </div>
      )}
    </section>
  );
}
