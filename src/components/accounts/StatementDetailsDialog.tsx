"use client";

import { accountLabel, checkStatement, findLayout, statementPeriod, statementStatus, STATEMENT_STATUS_LABELS, type AmountCheck, type CheckStatus } from "@/lib/ledger";
import type { AccountMatch } from "@/lib/workspace/schema";
import { Dialog } from "@/components/session/Dialog";
import { useSession } from "@/components/session/SessionProvider";
import { formatDate, formatMinor, plural } from "@/components/common/format";

const MATCH_TEXT: Record<AccountMatch, string> = {
  chosen: "You chose the account.",
  "account-number": "Matched by the account or card number in the file.",
  nickname: "Matched by the bank and account nickname in the file.",
  "created-from-number": "A new account was created from the account or card number in the file.",
  "created-from-template": "A new account was created from the nickname in the template.",
  unassigned: "The file doesn't say which account it belongs to. Choose one with Move selected to.",
};

const STATUS_TEXT: Record<CheckStatus, string> = { pass: "Agrees", fail: "Doesn't agree", "not-available": "Not available" };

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
        <dd>{statement.format === "csv-template" ? "Statement-data template" : layout ? `${layout.layout.name}${layout.builtIn && !layout.verified ? " — starter layout not yet checked against real files" : ""}` : "A CSV layout that has since been removed"}</dd>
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
            {row("Money in", checks.moneyIn)}
            {row("Money out", checks.moneyOut)}
            {row("Closing balance", checks.closingBalance)}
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
