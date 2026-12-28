"use client";

import { useId, useMemo, useState, type FormEvent } from "react";
import { buildPdfLayout, headerSignature, PDF_ROLE_LABELS, readPdfStatement, savePdfLayout, type PageText, type PdfPreview } from "@/lib/pdf";
import { PDF_COLUMN_ROLES, type CsvAmountSign, type CsvDateOrder, type PdfColumnRole, type PdfLayout } from "@/lib/workspace/schema";
import { Dialog } from "@/components/session/Dialog";
import { useSessionController } from "@/components/session/SessionProvider";
import { formatDate, formatMinor, plural } from "@/components/common/format";

/**
 * One-time column matching for a PDF statement the app couldn't read on its
 * own, or read wrongly (PRD §4.1 "configurable/adaptive local layouts", §4.2
 * "retained when corrected"). The owner says what each column band holds;
 * a live preview shows the rows as they will be read. The layout is saved in
 * the encrypted workspace and used automatically for statements with the same
 * column headings (or, without headings, from the same bank).
 */
export function PdfLayoutDialog({
  fileName,
  preview,
  pages,
  provider,
  onClose,
  onSaved,
}: {
  fileName: string;
  preview: PdfPreview;
  pages: readonly PageText[];
  provider: string | null;
  onClose: () => void;
  onSaved: (layout: PdfLayout) => void;
}) {
  const controller = useSessionController();
  const id = useId();
  const [roles, setRoles] = useState<PdfColumnRole[]>(() => preview.bands.map((b) => b.suggested));
  const [headingKey, setHeadingKey] = useState<string>(preview.headingKey ?? "");
  const [kind, setKind] = useState<"deposit" | "card">(preview.suggestedKind);
  const [amountSign, setAmountSign] = useState<CsvAmountSign>("positive-in");
  const [dateOrder, setDateOrder] = useState<CsvDateOrder>("dmy");
  const [decimal, setDecimal] = useState<"." | ",">(preview.decimalSeparator);
  const [name, setName] = useState(`${provider ?? "Bank"} PDF statement`);
  const [error, setError] = useState<string | null>(null);
  const headingChoices = preview.lines.filter((l) => l.kind !== "row" && l.cells.length >= 2).slice(0, 60);
  const heading = preview.lines.find((l) => l.key === headingKey) ?? null;
  const single = roles.includes("amount");

  const input = useMemo(
    () => ({
      name,
      provider,
      headerSignature: heading ? headerSignature(heading.cells) : "",
      bands: preview.bands.map((b, i) => ({ from: b.from, to: b.to, role: roles[i] ?? "ignore" })),
      kind,
      amountSign,
      dateOrder,
      decimalSeparator: decimal,
    }),
    [name, provider, heading, preview.bands, roles, kind, amountSign, dateOrder, decimal],
  );

  // Live preview: read the statement with the layout as currently chosen.
  const trial = useMemo(() => {
    try {
      const layout = buildPdfLayout(input);
      const outcome = readPdfStatement(pages, { layouts: [], forceLayout: layout });
      if (outcome.kind !== "parsed") return { error: outcome.kind === "unreadable" ? outcome.message : outcome.reason, rows: [], skipped: 0, currency: "GBP" as const };
      return { error: null, rows: outcome.parsed.rows.slice(0, 8), skipped: outcome.parsed.skippedCount, total: outcome.parsed.rows.length, currency: outcome.parsed.currency, firstSkip: outcome.parsed.skipped[0]?.reason };
    } catch (e) {
      return { error: e instanceof Error ? e.message : "This choice can't be used.", rows: [], skipped: 0, currency: "GBP" as const };
    }
  }, [input, pages]);

  function submit(event: FormEvent) {
    event.preventDefault();
    if (!controller) return;
    try {
      const layout = buildPdfLayout(input);
      const result = controller.apply(`Save PDF layout "${layout.name}"`, (d, now) => ({ doc: savePdfLayout(d, layout, now), value: null }));
      if (!result.ok) {
        setError(result.message);
        return;
      }
      onSaved(layout);
    } catch (e) {
      setError(e instanceof Error ? e.message : "The layout couldn't be saved.");
    }
  }

  return (
    <Dialog
      title="Match the PDF columns"
      description={`Tell the app what each column in ${fileName} holds. This is saved in your workspace and used automatically for statements laid out the same way.`}
      onClose={onClose}
      testId="pdf-layout-dialog"
    >
      <form onSubmit={submit} className="form" noValidate>
        <div className="table-wrap">
          <table className="table table-compact" aria-label="Columns found in the statement">
            <thead>
              <tr>
                {preview.bands.map((band, i) => (
                  <th key={`${band.from}-${band.to}`} scope="col">
                    <label className="visually-hidden" htmlFor={`${id}-band-${i}`}>
                      Column {i + 1} holds
                    </label>
                    <select
                      id={`${id}-band-${i}`}
                      value={roles[i] ?? "ignore"}
                      data-testid={`pdf-band-${i}`}
                      onChange={(e) => setRoles((prev) => prev.map((r, k) => (k === i ? (e.target.value as PdfColumnRole) : r)))}
                    >
                      {PDF_COLUMN_ROLES.map((role) => (
                        <option key={role} value={role}>
                          {PDF_ROLE_LABELS[role]}
                        </option>
                      ))}
                    </select>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {[0, 1, 2, 3].map((r) => (
                <tr key={r}>
                  {preview.bands.map((band) => (
                    <td key={`${band.from}-${r}`} className="cell-wrap">
                      {band.samples[r] ?? ""}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="field-note">Each column shows up to four values found in it. Choose &ldquo;Not used&rdquo; for anything that isn&apos;t a transaction detail.</p>

        <label htmlFor={`${id}-heading`}>Row with the column headings</label>
        <select id={`${id}-heading`} value={headingKey} onChange={(e) => setHeadingKey(e.target.value)} data-testid="pdf-heading">
          <option value="">There is no heading row</option>
          {headingChoices.map((line) => (
            <option key={line.key} value={line.key}>
              Page {line.page}: {line.cells.map((c) => c.text).join(" | ").slice(0, 90)}
            </option>
          ))}
        </select>
        <p className="field-note">The app recognises this statement layout next time by its heading row{provider ? `, or by the bank name (${provider}) if there is none` : ""}.</p>

        <fieldset className="radio-row">
          <legend>What kind of statement is this?</legend>
          <label>
            <input type="radio" name={`${id}-kind`} checked={kind === "deposit"} onChange={() => setKind("deposit")} /> Bank or savings account
          </label>
          <label>
            <input type="radio" name={`${id}-kind`} checked={kind === "card"} onChange={() => setKind("card")} data-testid="pdf-kind-card" /> Credit card
          </label>
        </fieldset>

        {single && kind === "deposit" && (
          <>
            <label htmlFor={`${id}-sign`}>In the single amount column</label>
            <select id={`${id}-sign`} value={amountSign} onChange={(e) => setAmountSign(e.target.value as CsvAmountSign)}>
              <option value="positive-in">Money out has a minus sign or DR</option>
              <option value="positive-out">Money in has a minus sign or CR is money out</option>
            </select>
          </>
        )}
        {single && kind === "card" && <p className="field-note">On a card statement, plain amounts are purchases and amounts marked CR or with a minus are payments and refunds.</p>}

        <div className="field-row">
          <div>
            <label htmlFor={`${id}-order`}>Dates are written</label>
            <select id={`${id}-order`} value={dateOrder} onChange={(e) => setDateOrder(e.target.value as CsvDateOrder)}>
              <option value="dmy">Day first (31/03/2026)</option>
              <option value="mdy">Month first (03/31/2026)</option>
              <option value="ymd">Year first (2026-03-31)</option>
            </select>
          </div>
          <div>
            <label htmlFor={`${id}-decimal`}>Pence are separated by</label>
            <select id={`${id}-decimal`} value={decimal} onChange={(e) => setDecimal(e.target.value as "." | ",")}>
              <option value=".">A point (1,234.56)</option>
              <option value=",">A comma (1.234,56)</option>
            </select>
          </div>
        </div>

        <label htmlFor={`${id}-name`}>Name for this layout</label>
        <input id={`${id}-name`} value={name} maxLength={80} onChange={(e) => setName(e.target.value)} data-testid="pdf-layout-name" />

        <h3>How the statement will be read</h3>
        {trial.error ? (
          <p className="callout" data-testid="pdf-trial-error">{trial.error}</p>
        ) : (
          <>
            <p className="field-note" data-testid="pdf-trial-summary">
              {plural("total" in trial ? (trial.total ?? 0) : 0, "transaction")} read
              {trial.skipped ? `, ${plural(trial.skipped, "row")} can't be read${"firstSkip" in trial && trial.firstSkip ? ` (${trial.firstSkip})` : ""}` : ""}.
            </p>
            <div className="table-wrap">
              <table className="table table-compact" aria-label="First transactions as they will be read">
                <thead>
                  <tr>
                    <th scope="col">Date</th>
                    <th scope="col">Description</th>
                    <th scope="col">Money in</th>
                    <th scope="col">Money out</th>
                    <th scope="col">Balance</th>
                  </tr>
                </thead>
                <tbody>
                  {trial.rows.map((row) => (
                    <tr key={row.sourceRow}>
                      <td>{formatDate(row.date)}</td>
                      <td className="cell-wrap">{row.description}</td>
                      <td>{row.amount > 0 ? formatMinor(row.amount, trial.currency) : ""}</td>
                      <td>{row.amount < 0 ? formatMinor(-row.amount, trial.currency) : ""}</td>
                      <td>{row.balance === null ? "" : formatMinor(row.balance, trial.currency)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}

        {error && (
          <p role="alert" className="form-error">
            {error}
          </p>
        )}
        <div className="button-row">
          <button type="submit" className="button" data-testid="save-pdf-layout">
            Save layout and read the statement
          </button>
          <button type="button" className="button button-secondary" onClick={onClose}>
            Cancel
          </button>
        </div>
      </form>
    </Dialog>
  );
}
