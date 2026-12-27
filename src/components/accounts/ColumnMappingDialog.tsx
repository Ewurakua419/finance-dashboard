"use client";

import { useId, useMemo, useState, type FormEvent } from "react";
import { decodeText } from "@/lib/csv/decode";
import { parseCsv, type CsvRow } from "@/lib/csv/parse";
import { buildLayout, previewCsv, saveLayout, type KnownLayout } from "@/lib/ledger";
import { allCurrencyCodes, REPORTING_CURRENCY, type CurrencyCode } from "@/lib/money";
import type { CsvColumnMap, CsvDateOrder, CsvAmountSign } from "@/lib/workspace/schema";
import { Dialog } from "@/components/session/Dialog";
import { useSessionController } from "@/components/session/SessionProvider";

type Field = keyof CsvColumnMap;

const FIELD_LABELS: Record<Field, string> = {
  date: "Transaction date (required)",
  postedDate: "Posting date",
  description: "Description (required)",
  amount: "Amount (one column, + and −)",
  moneyIn: "Money in",
  moneyOut: "Money out",
  balance: "Running balance",
  typeCode: "Type code (e.g. DD, SO)",
  reference: "Reference",
  accountNumber: "Account or card number",
};

const EMPTY: CsvColumnMap = { date: -1, postedDate: null, description: -1, amount: null, moneyIn: null, moneyOut: null, balance: null, typeCode: null, reference: null, accountNumber: null };

function readRows(bytes: Uint8Array): { rows: readonly CsvRow[]; error: string | null } {
  try {
    return { rows: parseCsv(decodeText(bytes).text).rows, error: null };
  } catch (error) {
    return { rows: [], error: error instanceof Error ? error.message : "The file couldn't be read." };
  }
}

/**
 * One-time column matching for an unfamiliar bank CSV (PRD §4.2 "local
 * configurable mappings that can be retained when corrected"). The result is
 * saved as a layout and recognised automatically next time.
 */
export function ColumnMappingDialog({
  fileName,
  bytes,
  onClose,
  onSaved,
}: {
  fileName: string;
  bytes: Uint8Array;
  onClose: () => void;
  onSaved: (layout: KnownLayout) => void;
}) {
  const controller = useSessionController();
  const id = useId();
  const { rows, error: readError } = useMemo(() => readRows(bytes), [bytes]);
  const preview = useMemo(() => previewCsv(rows), [rows]);
  const [hasHeader, setHasHeader] = useState(preview.firstRowLooksLikeHeader);
  const [columns, setColumns] = useState<CsvColumnMap>(EMPTY);
  const [amountStyle, setAmountStyle] = useState<"single" | "split">("split");
  const [amountSign, setAmountSign] = useState<CsvAmountSign>("positive-in");
  const [dateOrder, setDateOrder] = useState<CsvDateOrder>("dmy");
  const [currency, setCurrency] = useState<CurrencyCode>(REPORTING_CURRENCY);
  const [decimalSeparator, setDecimalSeparator] = useState<"." | ",">(".");
  const [name, setName] = useState("");
  const [provider, setProvider] = useState("");
  const [error, setError] = useState<string | null>(readError);
  const first = rows[0];
  const header = hasHeader && first ? first.cells : null;
  const columnName = (i: number) => (header?.[i] ? `${header[i]} (column ${i + 1})` : `Column ${i + 1}`);
  const fields: Field[] = ["date", "postedDate", "description", ...(amountStyle === "single" ? (["amount"] as Field[]) : (["moneyIn", "moneyOut"] as Field[])), "balance", "typeCode", "reference", "accountNumber"];

  function setField(field: Field, value: string) {
    setColumns((prev) => ({ ...prev, [field]: value === "" ? (field === "date" || field === "description" ? -1 : null) : Number(value) }));
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    if (!controller || !first) return;
    if (columns.date < 0 || columns.description < 0) {
      setError("Choose the transaction date and description columns.");
      return;
    }
    const map: CsvColumnMap = amountStyle === "single" ? { ...columns, moneyIn: null, moneyOut: null } : { ...columns, amount: null };
    try {
      const layout = buildLayout({ name, provider, hasHeader, columns: map, dateOrder, amountSign, decimalSeparator, currency }, first);
      const result = controller.apply(`Save CSV layout "${layout.name}"`, (d, now) => ({ doc: saveLayout(d, layout, now), value: null }));
      if (!result.ok) {
        setError(result.message);
        return;
      }
      onSaved({ layout, builtIn: false, verified: true });
    } catch (e) {
      setError(e instanceof Error ? e.message : "The layout couldn't be saved.");
    }
  }

  return (
    <Dialog title="Match the columns" description={`Tell the app what each column in ${fileName} contains. This is saved and used automatically for files with the same layout.`} onClose={onClose} testId="mapping-dialog">
      {rows.length > 0 && (
        <div className="table-wrap">
          <table className="table table-compact" aria-label="First rows of the file">
            <tbody>
              {preview.rows.slice(0, 5).map((row) => (
                <tr key={row.row}>
                  {Array.from({ length: preview.columnCount }, (_, i) => (
                    <td key={i}>{row.cells[i] ?? ""}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <form onSubmit={submit} className="form" noValidate>
        <label className="checkbox">
          <input type="checkbox" checked={hasHeader} onChange={(e) => setHasHeader(e.target.checked)} /> The first row holds column names, not a transaction
        </label>
        <fieldset className="radio-row">
          <legend>How are amounts shown?</legend>
          <label>
            <input type="radio" name={`${id}-style`} checked={amountStyle === "split"} onChange={() => setAmountStyle("split")} /> Separate Money in and Money out columns
          </label>
          <label>
            <input type="radio" name={`${id}-style`} checked={amountStyle === "single"} onChange={() => setAmountStyle("single")} /> One amount column with + and −
          </label>
        </fieldset>
        {amountStyle === "single" && (
          <div className="field">
            <label htmlFor={`${id}-sign`}>In the amount column, a positive number means</label>
            <select id={`${id}-sign`} value={amountSign} onChange={(e) => setAmountSign(e.target.value as CsvAmountSign)}>
              <option value="positive-in">Money in (payments received)</option>
              <option value="positive-out">Money out (common in credit card exports)</option>
            </select>
          </div>
        )}
        {fields.map((field) => (
          <div className="field" key={field}>
            <label htmlFor={`${id}-${field}`}>{FIELD_LABELS[field]}</label>
            <select
              id={`${id}-${field}`}
              value={columns[field] === null || columns[field] === -1 ? "" : String(columns[field])}
              onChange={(e) => setField(field, e.target.value)}
              data-testid={`map-${field}`}
            >
              <option value="">{field === "date" || field === "description" ? "Choose a column" : "Not in this file"}</option>
              {Array.from({ length: preview.columnCount }, (_, i) => (
                <option key={i} value={i}>
                  {columnName(i)}
                </option>
              ))}
            </select>
          </div>
        ))}
        <div className="field">
          <label htmlFor={`${id}-dates`}>Dates are written</label>
          <select id={`${id}-dates`} value={dateOrder} onChange={(e) => setDateOrder(e.target.value as CsvDateOrder)}>
            <option value="dmy">Day first: 31/01/2025 (UK)</option>
            <option value="mdy">Month first: 01/31/2025 (US)</option>
            <option value="ymd">Year first: 2025-01-31</option>
          </select>
        </div>
        <div className="field">
          <label htmlFor={`${id}-decimal`}>Pence are separated by</label>
          <select id={`${id}-decimal`} value={decimalSeparator} onChange={(e) => setDecimalSeparator(e.target.value as "." | ",")}>
            <option value=".">A full stop: 1,234.56 (UK)</option>
            <option value=",">A comma: 1.234,56 (much of Europe)</option>
          </select>
        </div>
        <div className="field">
          <label htmlFor={`${id}-currency`}>Currency of the amounts</label>
          <select id={`${id}-currency`} value={currency} onChange={(e) => setCurrency(e.target.value as CurrencyCode)}>
            {allCurrencyCodes().map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
        </div>
        <div className="field">
          <label htmlFor={`${id}-name`}>Name for this layout</label>
          <input id={`${id}-name`} value={name} onChange={(e) => setName(e.target.value)} maxLength={80} autoComplete="off" data-testid="layout-name" />
          <p className="field-note">For example &quot;NatWest current account CSV&quot;.</p>
        </div>
        <div className="field">
          <label htmlFor={`${id}-provider`}>Bank or provider (optional)</label>
          <input id={`${id}-provider`} value={provider} onChange={(e) => setProvider(e.target.value)} maxLength={80} autoComplete="off" />
        </div>
        {error && <p className="form-error" role="alert">{error}</p>}
        <div className="button-row">
          <button type="submit" className="button" data-testid="save-layout" disabled={rows.length === 0}>
            Save and read the file
          </button>
          <button type="button" className="button button-secondary" onClick={onClose}>
            Cancel
          </button>
        </div>
      </form>
    </Dialog>
  );
}
