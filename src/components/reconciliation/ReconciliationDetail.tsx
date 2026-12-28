"use client";

import { LOCALISATION_LABELS, type StatementReconciliation, type DirectionCheck, type PeriodSource } from "@/lib/reconcile";
import { formatDate, formatMinor } from "@/components/common/format";

const SOURCE: Record<PeriodSource, string> = {
  reported: "printed on the statement",
  "statement-date": "the statement date",
  "previous-statement": "inferred from the previous statement",
  transactions: "the first or last transaction",
  unknown: "not known",
};

function DirectionRow({ d, currency }: { d: DirectionCheck; currency: StatementReconciliation["currency"] }) {
  return (
    <tr>
      <th scope="row">{d.direction === "credit" ? "Credit discrepancy" : "Debit discrepancy"}<div className="field-note">{d.label}</div></th>
      <td className="num">{d.reported === null ? "Not shown" : formatMinor(d.reported, currency)}</td>
      <td className="num">{formatMinor(d.extracted, currency)}</td>
      <td className="num">{d.discrepancy === null ? "—" : formatMinor(d.discrepancy, currency)}</td>
      <td><span className={`badge badge-check-${d.status === "matches" ? "pass" : d.status === "differs" ? "fail" : "not-available"}`}>{d.text}</span></td>
    </tr>
  );
}

/** Every check for one statement, side by side and never netted (PRD §7.1, §7.3). */
export function ReconciliationDetail({ r }: { r: StatementReconciliation }) {
  const c = r.currency;
  const m = (minor: number | null) => (minor === null ? "Not shown" : formatMinor(minor, c));
  const status = (s: "matches" | "differs" | "not-available") => (s === "matches" ? "pass" : s === "differs" ? "fail" : "not-available");
  return (
    <div className="recon-detail" data-testid="reconciliation-detail">
      <p className="field-note">
        Period {r.period.from ? formatDate(r.period.from) : "?"} to {r.period.to ? formatDate(r.period.to) : "?"}: start from {SOURCE[r.period.fromSource]}, end from{" "}
        {SOURCE[r.period.toSource]}. Dates are actual transaction dates{r.postingDateRows > 0 ? `; ${r.postingDateRows} row(s) only had a posting date` : ""}.
      </p>
      <div className="table-wrap">
        <table className="table table-compact" data-testid="reconciliation-checks">
          <thead>
            <tr>
              <th scope="col">Check</th>
              <th scope="col" className="num">Reported on the statement</th>
              <th scope="col" className="num">Extracted from the rows</th>
              <th scope="col" className="num">Extracted − reported</th>
              <th scope="col">Result</th>
            </tr>
          </thead>
          <tbody>
            <DirectionRow d={r.credit} currency={c} />
            <DirectionRow d={r.debit} currency={c} />
            <tr>
              <th scope="row">Closing balance check<div className="field-note">{r.closing.formula}</div></th>
              <td className="num">{m(r.closing.reportedClosing)}</td>
              <td className="num">{r.closing.calculatedClosing === null ? "—" : formatMinor(r.closing.calculatedClosing, c)}</td>
              <td className="num">{r.closing.difference === null ? "—" : `${formatMinor(r.closing.difference, c)} (reported − calculated)`}</td>
              <td><span className={`badge badge-check-${status(r.closing.status)}`}>{r.closing.text}</span></td>
            </tr>
            <tr>
              <th scope="row">Statement&apos;s own figures</th>
              <td colSpan={3}>Opening {m(r.closing.reportedOpening)}, money in {m(r.credit.reported)}, money out {m(r.debit.reported)}, closing {m(r.closing.reportedClosing)}</td>
              <td><span className={`badge badge-check-${status(r.summary.status)}`}>{r.summary.text}</span></td>
            </tr>
            <tr>
              <th scope="row">Running balances</th>
              <td colSpan={3}>{r.running.note}</td>
              <td><span className={`badge badge-check-${r.running.status}`}>{r.running.status === "pass" ? "Agree" : r.running.status === "fail" ? `${r.running.mismatches} don't follow` : "Not available"}</span></td>
            </tr>
            <tr>
              <th scope="row">Previous statement</th>
              <td colSpan={3}>{r.adjacent.previousFileName ? `${r.adjacent.previousFileName}: closing ${m(r.adjacent.previousClosing)}` : "None for this account"}</td>
              <td><span className={`badge badge-check-${status(r.adjacent.status)}`}>{r.adjacent.text}</span></td>
            </tr>
          </tbody>
        </table>
      </div>
      <p className="field-note">Neither direction offsets the other. A printed closing balance is shown as printed; it isn&apos;t independently reconciled when a check fails.</p>

      {r.running.divergences.length > 0 && (
        <>
          <h4>Where the running balance stops following</h4>
          <div className="table-wrap">
            <table className="table table-compact" data-testid="divergences">
              <thead>
                <tr>
                  <th scope="col">Row</th>
                  <th scope="col">Page</th>
                  <th scope="col" className="num">Expected balance</th>
                  <th scope="col" className="num">Printed balance</th>
                  <th scope="col" className="num">Difference</th>
                </tr>
              </thead>
              <tbody>
                {r.running.divergences.map((d) => (
                  <tr key={d.transactionId}>
                    <td>{d.row ?? "?"}</td>
                    <td>{d.page ?? ""}</td>
                    <td className="num">{formatMinor(d.expected, c)}</td>
                    <td className="num">{formatMinor(d.reported, c)}</td>
                    <td className="num">{formatMinor(d.difference, c)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}

      <h4>
        {LOCALISATION_LABELS[r.localisation.outcome]}
      </h4>
      <p data-testid="localisation-reason">{r.localisation.reason}</p>
      {r.localisation.candidates.length > 0 && (
        <div className="table-wrap">
          <table className="table table-compact" data-testid="candidate-rows">
            <thead>
              <tr>
                <th scope="col">Row</th>
                <th scope="col">Page</th>
                <th scope="col">Date</th>
                <th scope="col">Description</th>
                <th scope="col" className="num">Amount</th>
                <th scope="col">Why</th>
              </tr>
            </thead>
            <tbody>
              {r.localisation.candidates.map((x, i) => (
                <tr key={`${x.transactionId ?? "row"}-${x.row ?? i}-${i}`}>
                  <td>{x.row ?? ""}</td>
                  <td>{x.page ?? ""}</td>
                  <td>{formatDate(x.date)}</td>
                  <td className="cell-wrap">{x.description}</td>
                  <td className="num">{x.amount === null ? "" : formatMinor(x.amount, c)}</td>
                  <td className="cell-wrap">{x.reason}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <p className="field-note">
        A credit discrepancy isn&apos;t necessarily missing income, and a debit discrepancy isn&apos;t necessarily extra spending. To correct a
        reading, use <strong>Replace with a corrected file</strong>: your choices and matches for rows that are the same are kept.
      </p>
    </div>
  );
}
