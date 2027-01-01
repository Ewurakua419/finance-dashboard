"use client";

import { useState, type ChangeEvent } from "react";
import {
  exportTaxYearCsv,
  exportTaxYearXlsx,
  importTaxYear,
  knownYears,
  MAX_TAX_FILE_BYTES,
  parameter,
  readTaxYear,
  removeTaxYear,
  ratesFor,
  ratesNote,
  TAX_PARAMETERS,
  TAX_STATUS_LABELS,
  TAX_YEAR_INSTRUCTIONS,
  taxYearLabel,
  taxYearStart,
  taxYearTemplateCsv,
  taxYearTemplateXlsx,
  type TaxParameter,
  type TaxYearPreview,
} from "@/lib/tax";
import type { OpenSnapshot } from "@/components/categories/common";
import { downloadBytes, downloadText, formatDate, plural } from "@/components/common/format";
import { Feedback, today, useRun } from "@/components/plans/common";
import { XLSX_TYPE } from "@/components/scenarios/CompareTab";
import { Notes } from "./fields";

const number = new Intl.NumberFormat("en-GB", { maximumFractionDigits: 4 });
const pounds = new Intl.NumberFormat("en-GB", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
/** A figure as the owner would read it on GOV.UK: £12,570, £12.71, 20%. */
function shown(p: TaxParameter, value: string | null | undefined): string {
  if (value === null || value === undefined) return "—";
  const n = Number(value);
  return p.unit === "%" ? `${number.format(n)}%` : `£${Number.isInteger(n) ? number.format(n) : pounds.format(n)}`;
}

function Preview({ preview, onImport, onCancel }: { preview: TaxYearPreview; onImport: () => void; onCancel: () => void }) {
  const filled = preview.rows.filter((r) => r.value !== null).length;
  return (
    <div className="card" data-testid="tax-preview">
      <h4>{preview.facts ? `${preview.facts.year}: ${TAX_STATUS_LABELS[preview.facts.status].toLowerCase()}` : preview.fileName}</h4>
      {preview.refused ? <p className="form-error" role="alert" data-testid="tax-refused">{preview.refused}</p> : <p data-testid="tax-counts">{plural(filled, "figure")} filled in, {TAX_PARAMETERS.length - filled} blank. Check them before you import.</p>}
      {preview.facts?.source && <p className="field-note">Source: {preview.facts.source}{preview.facts.checkedOn && `, checked ${formatDate(preview.facts.checkedOn)}`}</p>}
      <Notes items={preview.warnings} testId="tax-preview-warnings" />
      {preview.rows.length > 0 && (
        <div className="table-wrap">
          <table className="table table-compact" data-testid="tax-preview-rows">
            <thead>
              <tr><th scope="col">Figure</th><th scope="col" className="num">{preview.facts?.year ?? "New"}</th><th scope="col" className="num">{preview.comparedWith === null ? "Before" : preview.comparedWith === preview.facts?.year ? "In use now" : preview.comparedWith}</th><th scope="col">Check</th></tr>
            </thead>
            <tbody>
              {preview.rows.map((r) => {
                const p = parameter(r.key);
                const changed = r.value !== null && r.before !== null && Number(r.value) !== Number(r.before);
                return (
                  <tr key={r.key} data-testid="tax-preview-row" data-changed={changed ? "yes" : "no"}>
                    <th scope="row">{p.group}: {p.label}</th>
                    <td className="num">{changed ? <strong>{shown(p, r.value)}</strong> : shown(p, r.value)}</td>
                    <td className="num">{shown(p, r.before)}</td>
                    <td>{r.problem ? <span className="badge badge-problems">{`This figure ${r.problem}`}</span> : (r.check ?? (changed ? "Changed" : ""))}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      <div className="button-row">
        {!preview.refused && <button type="button" className="button" onClick={onImport} data-testid="tax-import">Import these figures</button>}
        <button type="button" className="button button-secondary" onClick={onCancel} data-testid="tax-cancel">{preview.refused ? "Close" : "Cancel"}</button>
      </div>
    </div>
  );
}

/** §11.3: the dated figures every pay and retirement estimate uses, and how to add a year. */
export function TaxYearsTab({ session }: { session: OpenSnapshot }) {
  const doc = session.document;
  const { run, message, error } = useRun();
  const [preview, setPreview] = useState<TaxYearPreview | null>(null);
  const [busy, setBusy] = useState(false);
  const now = taxYearStart(today());
  const notes = [now, now + 1].flatMap((y) => {
    const r = ratesFor(doc, y);
    const note = r ? ratesNote(r) : null;
    return note ? [note] : [];
  });

  async function choose(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    setPreview(null);
    if (!file) return;
    setBusy(true);
    try {
      // Oversized files are refused from their size alone, without reading them in.
      const bytes = file.size > MAX_TAX_FILE_BYTES ? new Uint8Array(MAX_TAX_FILE_BYTES + 1) : new Uint8Array(await file.arrayBuffer());
      setPreview(await readTaxYear(doc, bytes, file.name, today()));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section aria-labelledby="years-heading">
      <h2 id="years-heading">Tax years</h2>
      <p>Tax bands, National Insurance, pension limits and other figures change each April. These are the ones your estimates use, with where they came from.</p>
      <Feedback message={message} error={error} testId="years" />
      <Notes items={notes} testId="years-notes" />
      {knownYears(doc).map(({ year, own, builtIn }) => {
        const values = own ? new Map(own.values.map((x) => [x.key, x.value])) : new Map(Object.entries(builtIn?.values ?? {}));
        const file = `TaxYear_${year.replace("/", "-")}`;
        return (
          <article className="card" key={year} data-testid="tax-year">
            <h3>
              {year} {year === taxYearLabel(now) && <span className="badge badge-checked">Now</span>} <span className="badge">{own ? "Imported by you" : "Built in"}</span>{" "}
              {own && own.status !== "official" && <span className="badge badge-warn">{TAX_STATUS_LABELS[own.status]}</span>}
            </h3>
            <p className="field-note">Source: {(own ? own.source : builtIn?.source) || "not given"}{(own?.checkedOn ?? builtIn?.checkedOn) && `. Checked ${formatDate(own ? own.checkedOn : (builtIn?.checkedOn ?? null))}`}.</p>
            <details>
              <summary>See its figures</summary>
              <div className="table-wrap">
                <table className="table table-compact" data-testid="tax-year-figures">
                  <thead><tr><th scope="col">Figure</th><th scope="col" className="num">Value</th><th scope="col">What it is</th></tr></thead>
                  <tbody>
                    {TAX_PARAMETERS.filter((p) => values.has(p.key) || !p.optional).map((p) => (
                      <tr key={p.key}><th scope="row">{p.group}: {p.label}</th><td className="num">{shown(p, values.get(p.key))}</td><td>{p.help}</td></tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </details>
            <div className="button-row">
              <button type="button" className="button button-secondary" onClick={() => downloadBytes(`${file}.xlsx`, exportTaxYearXlsx(doc, year, new Date()), XLSX_TYPE)} data-testid="tax-export-xlsx">Export to Excel</button>
              <button type="button" className="button button-secondary" onClick={() => downloadText(`${file}.csv`, exportTaxYearCsv(doc, year))} data-testid="tax-export-csv">Export as CSV</button>
              {own && (
                <button
                  type="button"
                  className="button button-secondary"
                  onClick={() => {
                    if (window.confirm(`Remove your ${year} figures?${builtIn ? " The built-in ones are used again." : " Earlier figures are used instead."} You can undo this.`)) run("Remove tax year", (d, at) => ({ doc: removeTaxYear(d, year, at), value: null }), "Removed.");
                  }}
                  data-testid="tax-remove"
                >
                  Remove
                </button>
              )}
            </div>
          </article>
        );
      })}

      <h3>Add or correct a year</h3>
      <ol>{TAX_YEAR_INSTRUCTIONS.map((x) => <li key={x}>{x}</li>)}</ol>
      <p className="field-note">The quickest way: export the latest year above, change the tax year and the figures that moved, and import it.</p>
      <div className="button-row">
        <button type="button" className="button button-secondary" onClick={() => downloadBytes("TaxYear_BlankTemplate.xlsx", taxYearTemplateXlsx(new Date()), XLSX_TYPE)} data-testid="tax-template-xlsx">Download blank Excel template</button>
        <button type="button" className="button button-secondary" onClick={() => downloadText("TaxYear_BlankTemplate.csv", taxYearTemplateCsv())} data-testid="tax-template-csv">Download blank CSV template</button>
      </div>
      <div className="field">
        <label>
          Choose an Excel (.xlsx) or CSV file
          <input type="file" accept=".xlsx,.csv,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" onChange={choose} disabled={busy} data-testid="tax-file" />
        </label>
        <p className="field-note">The file is read on this device only. You&apos;ll see every figure next to the year before, and nothing is saved until you choose.</p>
      </div>
      {busy && <p className="muted" role="status">Checking the file…</p>}
      {preview && (
        <Preview
          preview={preview}
          onCancel={() => setPreview(null)}
          onImport={() => {
            if (run("Import tax year", (d, at) => ({ doc: importTaxYear(d, preview, at).doc, value: null }), `Figures for ${preview.facts?.year} imported. Estimates for that year and later now use them.`)) setPreview(null);
          }}
        />
      )}
    </section>
  );
}
