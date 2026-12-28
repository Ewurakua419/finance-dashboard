"use client";

import Link from "next/link";
import { accountLabel, checkStatement, findLayout, statementPeriod, statementStatus, STATEMENT_STATUS_LABELS, usesAmountOwed, type AmountCheck, type CheckStatus } from "@/lib/ledger";
import { AUTO_PDF_LAYOUT_ID } from "@/lib/pdf";
import type { AccountMatch, RepaymentBasis, StatementField, StatementFieldKey, WorkspaceDocument, Statement } from "@/lib/workspace/schema";
import { Dialog } from "@/components/session/Dialog";
import { useSession } from "@/components/session/SessionProvider";
import { formatDate, formatMinor, plural } from "@/components/common/format";

const MATCH_TEXT: Record<AccountMatch, string> = {
  chosen: "You chose the account.",
  "account-number": "Matched by the account or card number in the file.",
  nickname: "Matched by the bank and account nickname in the file.",
  "created-from-number": "A new account was created from the account or card number in the file.",
  "created-from-template": "A new account was created from the nickname in the template.",
  remembered: "Matched by an account number you confirmed for this account earlier.",
  unassigned: "The file doesn't say which account it belongs to. Choose one with Move selected to.",
};

const STATUS_TEXT: Record<CheckStatus, string> = { pass: "Agrees", fail: "Doesn't agree", "not-available": "Not available" };

const FIELD_NAMES: Record<StatementFieldKey, string> = {
  "period-start": "Period start",
  "period-end": "Period end",
  "statement-date": "Statement date",
  "opening-balance": "Opening balance",
  "closing-balance": "Closing balance",
  "money-in": "Money in (total)",
  "money-out": "Money out (total)",
  "previous-balance": "Previous balance",
  "new-balance": "New balance",
  debits: "Debits (total)",
  credits: "Credits (total)",
  "transaction-balance": "Transaction balance",
  apr: "Interest rate (APR)",
  "minimum-payment": "Minimum payment",
  "payment-due-date": "Payment due by",
  "credit-limit": "Credit limit",
  "available-credit": "Available credit",
  "scheduled-payment": "Scheduled payment",
};

const BASIS_TEXT: Record<RepaymentBasis, string> = {
  full: "the full balance",
  minimum: "the minimum payment",
  fixed: "a fixed amount",
  unknown: "an amount the statement doesn't describe",
};

function fieldValue(field: StatementField, currency: Statement["currency"]): string {
  const v = field.value;
  switch (v.type) {
    case "money":
      return `${formatMinor(v.minor, currency)}${v.marker === "CR" ? " CR" : v.marker === "DR" ? " DR" : v.marker === "minus" ? " (shown as negative)" : ""}`;
    case "date":
      return formatDate(v.date);
    case "rate":
      return `${v.percent}%`;
    case "conflict":
      return `Printed ${v.count} different ways, so none is used`;
  }
}

function readAs(doc: WorkspaceDocument, statement: Statement, layout: ReturnType<typeof findLayout>): string {
  if (statement.format === "csv-template") return "Statement-data template";
  if (statement.format === "pdf") {
    if (statement.layoutId === AUTO_PDF_LAYOUT_ID) return "PDF, read automatically from its column headings";
    const saved = doc.pdfLayouts.find((l) => l.id === statement.layoutId);
    return saved ? `PDF, read with your layout "${saved.name}"` : "PDF, read with a layout that has since been removed";
  }
  return layout ? `${layout.layout.name}${layout.builtIn && !layout.verified ? " — starter layout not yet checked against real files" : ""}` : "A CSV layout that has since been removed";
}

/** Statement detail: where it came from and every check, money in and out shown separately (PRD §4.4, §7.1). */
export function StatementDetailsDialog({ statementId, onClose }: { statementId: string; onClose: () => void }) {
  const session = useSession();
  if (session.kind !== "open") return null;
  const doc = session.document;
  const statement = doc.statements.find((s) => s.id === statementId);
  if (!statement) {
    return (
      <Dialog title="Statement details" onClose={onClose} testId="statement-details">
        <p>This statement is no longer in the workspace.</p>
        <button type="button" className="button" onClick={onClose}>Close</button>
      </Dialog>
    );
  }
  const checks = checkStatement(doc, statement);
  const status = statementStatus(statement, checks);
  const period = statementPeriod(doc, statement);
  const account = doc.accounts.find((a) => a.id === statement.accountId) ?? null;
  const layout = findLayout(doc, statement.layoutId);
  const money = (minor: number | null) => (minor === null ? "Not in the file" : formatMinor(minor, statement.currency));
  const owed = account ? usesAmountOwed(account.type) : statement.pdf?.kind === "card";
  const repayment = statement.expectedRepayment;
  const row = (label: string, check: AmountCheck) => (
    <tr>
      <th scope="row">{label}</th>
      <td>{money(check.reported)}</td>
      <td>{check === checks.closingBalance && check.status === "not-available" ? "—" : formatMinor(check.calculated, statement.currency)}</td>
      <td>{check.difference === null ? "—" : formatMinor(check.difference, statement.currency)}</td>
      <td><span className={`badge badge-check-${check.status}`}>{STATUS_TEXT[check.status]}</span></td>
    </tr>
  );

  return (
    <Dialog title="Statement details" description={statement.fileName} onClose={onClose} testId="statement-details">
      <dl className="facts">
        <dt>Status</dt>
        <dd>{STATEMENT_STATUS_LABELS[status]}</dd>
        <dt>Account</dt>
        <dd>{account ? accountLabel(account) : "Not chosen yet"}</dd>
        <dt>How the account was found</dt>
        <dd>{MATCH_TEXT[statement.accountMatch]}</dd>
        <dt>Dates covered</dt>
        <dd>{period.from && period.to ? `${formatDate(period.from)} to ${formatDate(period.to)}${period.reported ? "" : " (first to last transaction)"}` : "Not known"}</dd>
        {statement.reported.issueDate && (
          <>
            <dt>Issued</dt>
            <dd>{formatDate(statement.reported.issueDate)}</dd>
          </>
        )}
        <dt>Read as</dt>
        <dd>{readAs(doc, statement, layout)}</dd>
        {statement.pdf && (
          <>
            <dt>PDF</dt>
            <dd data-testid="pdf-facts">
              {plural(statement.pdf.pages, "page")}
              {statement.pdf.ocrPages > 0 &&
                `; ${plural(statement.pdf.ocrPages, "scanned page")} read with text recognition on this computer${statement.pdf.ocrConfidence !== null ? ` (${statement.pdf.ocrConfidence}% average confidence)` : ""}. Check the figures against the statement.`}
            </dd>
            <dt>Statement kind</dt>
            <dd>{statement.pdf.kind === "card" ? "Credit card" : statement.pdf.kind === "deposit" ? "Bank or savings account" : "Not stated clearly in the statement"}</dd>
            <dt>Bank named in the statement</dt>
            <dd>{statement.pdf.provider ?? "Not recognised"}</dd>
            <dt>Account or card number in the statement</dt>
            <dd>{statement.pdf.maskedNumber ?? "Not found"}</dd>
          </>
        )}
        <dt>Currency</dt>
        <dd>{statement.currency}</dd>
        <dt>Rows</dt>
        <dd>
          {plural(statement.rowsRead, "row")} read, {plural(checks.rows, "transaction")} recorded
          {checks.hiddenDuplicates > 0 && `, ${plural(checks.hiddenDuplicates, "transaction")} already recorded from another statement and not counted twice`}
        </dd>
        <dt>Uploaded</dt>
        <dd>{new Date(statement.importedAt).toLocaleString("en-GB")}</dd>
      </dl>

      <h3>Checks</h3>
      <p className="field-note">Money in and money out are checked separately, so a shortfall in one can never hide behind the other.</p>
      <div className="table-wrap">
        <table className="table table-compact" data-testid="statement-checks">
          <thead>
            <tr>
              <th scope="col">Check</th>
              <th scope="col">On the statement</th>
              <th scope="col">From the transactions</th>
              <th scope="col">Difference</th>
              <th scope="col">Result</th>
            </tr>
          </thead>
          <tbody>
            {row(owed ? "Credits (payments and refunds)" : "Money in", checks.moneyIn)}
            {row(owed ? "Debits (purchases and charges)" : "Money out", checks.moneyOut)}
            {row(owed ? "New balance (amount owed)" : "Closing balance", checks.closingBalance)}
            <tr>
              <th scope="row">Running balance</th>
              <td colSpan={3}>{checks.runningBalance.note}{checks.runningBalance.firstMismatchRow !== null && ` First at row ${checks.runningBalance.firstMismatchRow}.`}</td>
              <td><span className={`badge badge-check-${checks.runningBalance.status}`}>{STATUS_TEXT[checks.runningBalance.status]}</span></td>
            </tr>
          </tbody>
        </table>
      </div>
      <ul className="field-note">
        {[checks.moneyIn, checks.moneyOut, checks.closingBalance].map((c, i) => (
          <li key={i}>{c.note}</li>
        ))}
      </ul>
      <p className="field-note">
        To see where a difference is and which rows may cause it, open <Link href="/reconciliation/#statements">Reconciliation</Link>.
      </p>

      {statement.fields.length > 0 && (
        <>
          <h3>What the statement says</h3>
          <p className="field-note">Figures from the statement&apos;s header and summary, with its own wording. Summary totals are checks, never extra transactions.</p>
          <div className="table-wrap">
            <table className="table table-compact" data-testid="statement-fields">
              <thead>
                <tr>
                  <th scope="col">Item</th>
                  <th scope="col">Printed as</th>
                  <th scope="col">Value</th>
                  <th scope="col">Page</th>
                </tr>
              </thead>
              <tbody>
                {statement.fields.map((field, i) => (
                  <tr key={`${field.key}-${i}`}>
                    <th scope="row">{FIELD_NAMES[field.key]}</th>
                    <td>{field.label}</td>
                    <td>{fieldValue(field, statement.currency)}</td>
                    <td>{field.page ?? ""}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}

      {repayment && (
        <>
          <h3>Expected card repayment</h3>
          <p data-testid="expected-repayment">
            {formatMinor(repayment.amount, statement.currency)} is due to be collected
            {repayment.date ? ` on ${formatDate(repayment.date)}` : " (date not stated)"}
            {repayment.fromAccountLast4 ? ` from the account ending ${repayment.fromAccountLast4}` : ""}, as {BASIS_TEXT[repayment.basis]}.
          </p>
          <p className="field-note">
            This is a notice of a payment still to come, not a transaction: it isn&apos;t added to your records and isn&apos;t counted again if the
            statement is uploaded twice. When the payment arrives from your bank it is matched to this notice: see <Link href="/reconciliation/#repayments">Reconciliation</Link>.
          </p>
        </>
      )}

      {statement.skippedRowCount > 0 && (
        <>
          <h3>Rows that couldn&apos;t be read</h3>
          <p className="field-note">
            {plural(statement.skippedRowCount, "row")} in the file couldn&apos;t be read and {statement.skippedRowCount === 1 ? "was" : "were"} left out.
            {statement.skippedRowCount > statement.skippedRows.length && ` The first ${statement.skippedRows.length} are listed.`}
          </p>
          <ul data-testid="skipped-rows">
            {statement.skippedRows.map((s) => (
              <li key={s.row}>Row {s.row}: {s.reason}</li>
            ))}
          </ul>
        </>
      )}
      <div className="button-row">
        <button type="button" className="button" onClick={onClose}>Close</button>
      </div>
    </Dialog>
  );
}
