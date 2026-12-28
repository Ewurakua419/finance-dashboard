"use client";

import { accountLabel } from "@/lib/ledger";
import { EVIDENCE_LABELS, linkTreatment, TREATMENT_LABELS } from "@/lib/reconcile";
import type { Link, MatchEvidence, Transaction, WorkspaceDocument } from "@/lib/workspace/schema";
import { formatDate, formatMagnitude } from "@/components/common/format";

/** One side of a match: account, date, description, amount and source row. */
export function Leg({ doc, transaction, side }: { doc: WorkspaceDocument; transaction: Transaction | undefined; side: "out" | "in" }) {
  if (!transaction) return <div className="match-leg">This transaction is no longer in the workspace.</div>;
  const account = doc.accounts.find((a) => a.id === transaction.accountId);
  const statement = doc.statements.find((s) => s.id === transaction.statementId);
  return (
    <div className={`match-leg match-leg-${side}`} data-testid="match-leg">
      <div>
        <strong>{side === "out" ? "Money out" : "Money in"} {formatMagnitude(transaction.amount, transaction.currency)}</strong> · {formatDate(transaction.date)}
      </div>
      <div>{account ? accountLabel(account) : "Unassigned"}</div>
      <div className="cell-wrap">{transaction.description}</div>
      <div className="field-note">{statement ? `${statement.fileName}, row ${transaction.sourceRow ?? "?"}${transaction.sourcePage ? `, page ${transaction.sourcePage}` : ""}` : "Added by hand"}</div>
    </div>
  );
}

export function Legs({ doc, outIds, inIds }: { doc: WorkspaceDocument; outIds: readonly string[]; inIds: readonly string[] }) {
  const byId = new Map(doc.transactions.map((t) => [t.id as string, t]));
  return (
    <div className="match-legs">
      {outIds.map((id) => (
        <Leg key={id} doc={doc} transaction={byId.get(id)} side="out" />
      ))}
      {inIds.map((id) => (
        <Leg key={id} doc={doc} transaction={byId.get(id)} side="in" />
      ))}
    </div>
  );
}

export function Evidence({ evidence }: { evidence: readonly MatchEvidence[] }) {
  return <p className="field-note">Why: {evidence.map((e) => EVIDENCE_LABELS[e]).join("; ")}.</p>;
}

/** "Credit card repayment", "Transfer between your accounts", … from the account types on each side. */
export function linkKindLabel(doc: WorkspaceDocument, link: Pick<Link, "outIds" | "inIds">): string {
  const accounts = new Map(doc.accounts.map((a) => [a.id as string, a]));
  return TREATMENT_LABELS[linkTreatment(accounts, doc, { ...link, id: "lnk_x" as Link["id"], origin: "owner", confirmed: true, evidence: [], createdAt: "" })];
}
