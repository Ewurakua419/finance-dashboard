"use client";

import { useState, type ChangeEvent } from "react";
import {
  exportPackCsv,
  exportPackXlsx,
  importPack,
  MAX_PACK_BYTES,
  MEASURE_LABELS,
  MEASURE_USE,
  PACK_ROW_STATUS_LABELS,
  packChanges,
  packGuide,
  packScenarioNames,
  packTemplateCsv,
  packTemplateXlsx,
  readPack,
  referenceOnly,
  removePack,
  ROW_TYPE_LABELS,
  setPackEnabled,
  type PackPreview,
  type PackUse,
} from "@/lib/scenarios";
import type { AssumptionPack, PackRow, WorkspaceDocument } from "@/lib/workspace/schema";
import type { OpenSnapshot } from "@/components/categories/common";
import { downloadBytes, downloadText, formatDate, plural } from "@/components/common/format";
import { Feedback, today, useRun, type Run } from "@/components/plans/common";
import { XLSX_TYPE } from "./CompareTab";

/** A row's figure and dates, as plain text. */
function Figure({ row }: { row: PackRow }) {
  return (
    <>
      <strong>{MEASURE_LABELS[row.measure]}</strong>: {row.value}{row.unit.startsWith("%") ? "" : " "}{row.unit}
      {row.currency && ` ${row.currency}`}
      {row.place && `, ${row.place}`}
      <div className="field-note">
        {ROW_TYPE_LABELS[row.type]}
        {row.from && `, from ${formatDate(row.from)}`}
        {row.until && `, until ${formatDate(row.until)}`}
        {row.source ? `. Source: ${row.source}${row.sourceDate ? ` (${formatDate(row.sourceDate)})` : ""}` : ". No source given"}
        {row.reference && `. ${row.reference}`}
        {row.notes && `. ${row.notes}`}
      </div>
    </>
  );
}

function Preview({ preview, onImport, onCancel }: { preview: PackPreview; onImport: () => void; onCancel: () => void }) {
  const { counts } = preview;
  const good = counts.new + counts.changed + counts.unchanged;
  const bad = counts.error + counts.conflict;
  return (
    <div className="card" data-testid="pack-preview">
      <h3>{preview.pack ? `${preview.pack.name}, version ${preview.pack.version}` : preview.fileName}</h3>
      {preview.refused ? (
        <p className="form-error" role="alert" data-testid="pack-refused">{preview.refused}</p>
      ) : (
        <p data-testid="pack-counts">
          {plural(good, "figure")} can be imported{counts.changed > 0 && `, ${counts.changed} changed since the last version`}.{bad > 0 && ` ${plural(bad, "row")} can't be. Cancel and fix the file, or carry on without ${bad === 1 ? "it" : "them"}.`}
        </p>
      )}
      {preview.warnings.map((w) => <p className="callout" key={w}>{w}</p>)}
      {preview.rows.length > 0 && (
        <div className="table-wrap">
          <table className="table table-compact" data-testid="pack-rows">
            <thead>
              <tr>
                <th scope="col" className="num">Row</th>
                <th scope="col">Scenario</th>
                <th scope="col">Figure</th>
                <th scope="col">Result</th>
                <th scope="col">What it can change</th>
              </tr>
            </thead>
            <tbody>
              {preview.rows.map((r) => (
                <tr key={r.row} data-testid="pack-row" data-status={r.status}>
                  <td className="num">{r.row}</td>
                  <td>{r.data?.scenario ?? ""}</td>
                  <td>{r.data ? <Figure row={r.data} /> : r.label}</td>
                  <td>
                    <span className={r.data ? "badge" : "badge badge-problems"}>{PACK_ROW_STATUS_LABELS[r.status]}</span>
                    {r.messages.map((m) => <div className="field-note" key={m}>{m}</div>)}
                  </td>
                  <td>{r.use ?? "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <div className="button-row">
        {!preview.refused && <button type="button" className="button" onClick={onImport} data-testid="pack-import">Import {plural(good, "figure")}</button>}
        <button type="button" className="button button-secondary" onClick={onCancel} data-testid="pack-cancel">{preview.refused ? "Close" : "Cancel"}</button>
      </div>
    </div>
  );
}

function PackCard({ doc, pack, run, onUse }: { doc: WorkspaceDocument; pack: AssumptionPack; run: Run; onUse: (name: string, use: PackUse) => void }) {
  const names = packScenarioNames(pack);
  const [choice, setChoice] = useState(names[0] ?? "");
  const [error, setError] = useState<string | null>(null);
  const file = `${pack.packKey.replace(/[^A-Za-z0-9_-]+/g, "-").slice(0, 60)}-${pack.version.replace(/[^A-Za-z0-9_-]+/g, "-").slice(0, 30)}`;

  function start() {
    try {
      const use = packChanges(doc, pack, choice, today());
      if (use.changes.length === 0) return setError(`Nothing in "${choice}" can be used with your plan. ${[...new Set(use.unused.map((u) => u.reason))].join(" ")}`);
      setError(null);
      onUse(choice, use);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }

  return (
    <article className="card" data-testid="pack-card">
      <h4>{pack.name}, version {pack.version} <span className={pack.enabled ? "badge badge-checked" : "badge"} data-testid="pack-status">{pack.enabled ? "On" : "Off"}</span></h4>
      <p className="field-note">{plural(pack.rows.length, "figure")} from {pack.fileName}, imported {formatDate(pack.importedAt.slice(0, 10))}.</p>
      {error && <p className="form-error" role="alert" data-testid="pack-error">{error}</p>}
      {pack.enabled ? (
        <div className="toolbar">
          <label className="inline-select">
            Scenario in the pack{" "}
            <select value={choice} onChange={(e) => setChoice(e.target.value)} data-testid="pack-scenario">
              {names.map((n) => <option key={n} value={n}>{n}</option>)}
            </select>
          </label>
          <button type="button" className="button" onClick={start} data-testid="pack-use">Start a scenario from it</button>
        </div>
      ) : (
        <p className="field-note">Switch it on to start scenarios from it.</p>
      )}
      <details>
        <summary>See its figures</summary>
        <ul className="comments-list">
          {pack.rows.map((r) => (
            <li key={r.rowKey}>
              {r.scenario}: <Figure row={r} />
              <div className="field-note">{referenceOnly(r) ?? `Can change: ${MEASURE_USE[r.measure]?.affects}`}</div>
            </li>
          ))}
        </ul>
      </details>
      <div className="button-row">
        <button type="button" className="button button-secondary" onClick={() => run(pack.enabled ? "Switch pack off" : "Switch pack on", (d, now) => ({ doc: setPackEnabled(d, pack.id, !pack.enabled, now), value: null }), pack.enabled ? `"${pack.name}" is off. Scenarios already made from it stay as they are.` : `"${pack.name}" is on. Nothing changes until you start a scenario from it.`)} data-testid="pack-toggle">{pack.enabled ? "Switch off" : "Switch on"}</button>
        <button type="button" className="button button-secondary" onClick={() => downloadBytes(`${file}.xlsx`, exportPackXlsx(pack, new Date()), XLSX_TYPE)} data-testid="pack-export-xlsx">Export to Excel</button>
        <button type="button" className="button button-secondary" onClick={() => downloadText(`${file}.csv`, exportPackCsv(pack))} data-testid="pack-export-csv">Export as CSV</button>
        <button
          type="button"
          className="button button-secondary"
          onClick={() => {
            if (window.confirm(`Remove "${pack.name}", version ${pack.version}? Scenarios made from it stay. You can undo this.`)) run("Remove pack", (d, now) => ({ doc: removePack(d, pack.id, now), value: null }), "Removed.");
          }}
          data-testid="pack-remove"
        >
          Remove
        </button>
      </div>
    </article>
  );
}

/** §13: templates, a checked and previewed import, and the packs kept here. */
export function PacksTab({ session, onUse }: { session: OpenSnapshot; onUse: (name: string, use: PackUse) => void }) {
  const doc = session.document;
  const { run, message, error } = useRun();
  const [preview, setPreview] = useState<PackPreview | null>(null);
  const [busy, setBusy] = useState(false);
  const packs = [...doc.assumptionPacks].reverse();

  async function choose(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    setPreview(null);
    if (!file) return;
    setBusy(true);
    try {
      // Oversized files are refused from their size alone, without reading them in.
      const bytes = file.size > MAX_PACK_BYTES ? new Uint8Array(MAX_PACK_BYTES + 1) : new Uint8Array(await file.arrayBuffer());
      setPreview(await readPack(doc, bytes, file.name, today()));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section aria-labelledby="packs-heading">
      <h2 id="packs-heading">Assumption packs</h2>
      <p>
        A pack is a file of planning figures, such as inflation, mortgage rates or exchange rates, each with its source and dates. Fill one in yourself or with another
        tool, then import it. Importing changes nothing: you choose when to start a scenario from it.
      </p>
      <p className="callout">Put only public or made-up figures in a pack. Never give another tool your statements, balances or personal details.</p>
      <Feedback message={message} error={error} testId="packs" />

      <h3>Import a pack</h3>
      <div className="field">
        <label>
          Choose an Excel (.xlsx) or CSV file
          <input type="file" accept=".xlsx,.csv,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" onChange={choose} disabled={busy} data-testid="pack-file" />
        </label>
        <p className="field-note">The file is read on this device only. Formulas are never run and links are never opened.</p>
      </div>
      <div className="button-row">
        <button type="button" className="button button-secondary" onClick={() => downloadBytes("AssumptionPack_BlankTemplate.xlsx", packTemplateXlsx(new Date()), XLSX_TYPE)} data-testid="pack-template-xlsx">Download blank Excel template</button>
        <button type="button" className="button button-secondary" onClick={() => downloadText("AssumptionPack_BlankTemplate.csv", packTemplateCsv())} data-testid="pack-template-csv">Download blank CSV template</button>
        <button type="button" className="button button-secondary" onClick={() => downloadText("AssumptionPack_Guide.txt", packGuide(), "text/plain;charset=utf-8")} data-testid="pack-guide">Download the format guide</button>
      </div>
      {busy && <p className="muted" role="status">Checking the file…</p>}
      {preview && (
        <Preview
          preview={preview}
          onCancel={() => setPreview(null)}
          onImport={() => {
            if (run("Import assumption pack", (d, now) => ({ doc: importPack(d, preview, now).doc, value: null }), `"${preview.pack?.name}" imported, switched off. Your plan hasn't changed.`)) setPreview(null);
          }}
        />
      )}

      <h3>Your packs</h3>
      {packs.length === 0 ? <p className="muted" data-testid="packs-empty">None imported yet.</p> : packs.map((p) => <PackCard key={p.id} doc={doc} pack={p} run={run} onUse={onUse} />)}
    </section>
  );
}
