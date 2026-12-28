"use client";

import { useMemo } from "react";
import { localToday } from "@/lib/dates";
import { accountLabel } from "@/lib/ledger";
import { REPAYMENT_STATUS_LABELS, repaymentViews, upcomingCommitments, type RepaymentStatus } from "@/lib/reconcile";
import type { RepaymentBasis } from "@/lib/workspace/schema";
import type { SessionSnapshot } from "@/lib/session/controller";
import { formatDate, formatMinor, plural } from "@/components/common/format";

type OpenSnapshot = Extract<SessionSnapshot, { kind: "open" }>;

const BASIS: Record<RepaymentBasis, string> = { full: "Full balance", minimum: "Minimum payment", fixed: "Fixed amount", unknown: "Not described" };
const BADGE: Record<RepaymentStatus, string> = { paid: "reconciled", "paid-different": "needs-reconciliation", pending: "unresolved", "not-found": "needs-reconciliation", repeated: "transactions-only" };

/** Scheduled card repayments from card statements and whether each has been paid (PRD §5, I-3). */
export function RepaymentsTab({ session }: { session: OpenSnapshot }) {
  const doc = session.document;
  const today = localToday();
  const views = useMemo(() => repaymentViews(doc, today), [doc, today]);
  const commitments = upcomingCommitments(views);
  return (
    <section aria-labelledby="repayments-heading" data-testid="repayments-tab">
      <h2 id="repayments-heading">Card repayments</h2>
      <p className="field-note">
        When a card statement says a direct debit will be collected, it is listed here as expected until the payment shows on your bank or card
        statement. It is a commitment of cash, not new spending, and it is never a transaction. The minimum payment is shown beside it, not added to it.
      </p>
      <h3>Still expected</h3>
      {commitments.length === 0 ? (
        <p className="muted" data-testid="no-commitments">No scheduled card repayments are waiting.</p>
      ) : (
        <ul data-testid="commitments">
          {commitments.map((c) => (
            <li key={c.currency}>
              <strong>{formatMinor(c.total, c.currency)}</strong> in {plural(c.items.length, "scheduled repayment")} ({c.currency})
            </li>
          ))}
        </ul>
      )}
      <h3>Every repayment notice</h3>
      {views.length === 0 ? (
        <p className="muted" data-testid="no-repayments">No card statement with a direct debit notice has been uploaded.</p>
      ) : (
        <div className="table-wrap">
          <table className="table" data-testid="repayments-table">
            <thead>
              <tr>
                <th scope="col">Card</th>
                <th scope="col">Statement</th>
                <th scope="col" className="num">Scheduled</th>
                <th scope="col">Date and account</th>
                <th scope="col" className="num">Minimum payment</th>
                <th scope="col">Status</th>
              </tr>
            </thead>
            <tbody>
              {views.map((v) => (
                <tr key={v.statement.id} data-testid="repayment-row">
                  <td>{v.card ? accountLabel(v.card) : "Unassigned"}</td>
                  <td className="cell-wrap">{v.statement.fileName}</td>
                  <td className="num">
                    {formatMinor(v.repayment.amount, v.currency)}
                    <div className="field-note">{BASIS[v.repayment.basis]}</div>
                  </td>
                  <td>
                    {v.repayment.date ? formatDate(v.repayment.date) : "Date not stated"}
                    <div className="field-note">{v.payingAccount ? `from ${accountLabel(v.payingAccount)}` : v.repayment.fromAccountLast4 ? `from the account ending ${v.repayment.fromAccountLast4}` : "paying account not stated"}</div>
                  </td>
                  <td className="num">
                    {v.minimumPayment === null ? "Not shown" : formatMinor(v.minimumPayment, v.currency)}
                    {v.dueDate && <div className="field-note">due by {formatDate(v.dueDate)}</div>}
                  </td>
                  <td>
                    <span className={`badge badge-${BADGE[v.status]}`}>{REPAYMENT_STATUS_LABELS[v.status]}</span>
                    {v.superseded && v.status === "pending" && <div className="field-note">A later statement has its own notice.</div>}
                    <div className="field-note">{v.text}</div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
