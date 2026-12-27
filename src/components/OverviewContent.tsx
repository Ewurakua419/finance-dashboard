"use client";

import Link from "next/link";
import { useState, type FormEvent } from "react";
import { checkStatement, statementStatus } from "@/lib/ledger";
import type { WorkspaceDocument } from "@/lib/workspace/schema";
import { useSession, useSessionController } from "@/components/session/SessionProvider";
import { plural } from "@/components/common/format";

function HouseholdCard() {
  const controller = useSessionController();
  const session = useSession();
  const currentName = session.kind === "open" ? session.document.household.nickname : "";
  const [name, setName] = useState(currentName);
  const [message, setMessage] = useState<string | null>(null);
  if (session.kind !== "open" || !controller) return null;

  function submit(event: FormEvent) {
    event.preventDefault();
    if (!controller) return;
    const result = controller.renameHousehold(name);
    setMessage(result.ok ? "Name changed. Choose Save workspace to keep it in your file." : result.message);
  }

  return (
    <section className="card" aria-labelledby="household-heading" data-testid="household-card">
      <h2 id="household-heading">{session.document.household.nickname}</h2>
      <dl className="facts">
        <dt>Reporting currency</dt>
        <dd>Pounds sterling (GBP)</dd>
        <dt>People</dt>
        <dd data-testid="people-count">
          {session.document.persons.length === 0 ? "None added yet" : session.document.persons.map((p) => p.nickname).join(", ")}
        </dd>
      </dl>
      <form onSubmit={submit} className="form inline-form">
        <div className="field">
          <label htmlFor="household-name">Household name</label>
          <input id="household-name" value={name} onChange={(e) => setName(e.target.value)} maxLength={80} autoComplete="off" />
          <p className="field-note">A nickname for your own reference. It is stored only inside your encrypted workspace.</p>
        </div>
        <button type="submit" className="button button-secondary" disabled={session.busy !== null}>
          Change name
        </button>
      </form>
      {message && (
        <p className="field-note" role="status" data-testid="household-message">
          {message}
        </p>
      )}
    </section>
  );
}

function RecordsCard({ doc }: { doc: WorkspaceDocument }) {
  if (doc.statements.length === 0 && doc.transactions.length === 0 && doc.accounts.length === 0) {
    return (
      <section className="card" aria-labelledby="records-heading" data-testid="no-records">
        <h2 id="records-heading">No financial records yet</h2>
        <p>
          Your workspace is empty. Start on <Link href="/accounts/">Statements &amp; accounts</Link> by uploading a statement file or the
          filled-in statement-data template.
        </p>
      </section>
    );
  }
  const statuses = doc.statements.map((s) => statementStatus(s, checkStatement(doc, s)));
  const problems = statuses.filter((s) => s === "problems").length;
  const unassigned = statuses.filter((s) => s === "unassigned").length;
  const counted = doc.transactions.filter((t) => t.duplicateOf === null).length;
  return (
    <section className="card" aria-labelledby="records-heading" data-testid="records-summary">
      <h2 id="records-heading">Records</h2>
      <dl className="facts">
        <dt>Accounts</dt>
        <dd>{plural(doc.accounts.length, "account")}</dd>
        <dt>Statements</dt>
        <dd>{plural(doc.statements.length, "statement")} uploaded</dd>
        <dt>Transactions</dt>
        <dd>{plural(counted, "transaction")}</dd>
      </dl>
      {(problems > 0 || unassigned > 0) && (
        <p className="callout" data-testid="records-attention">
          {problems > 0 && `${plural(problems, "statement")} imported with problems. `}
          {unassigned > 0 && `${plural(unassigned, "statement")} still need an account. `}
          <Link href="/accounts/">Review them</Link>
        </p>
      )}
      <p>
        <Link href="/accounts/">Statements &amp; accounts</Link> · <Link href="/transactions/">Transactions</Link>
      </p>
    </section>
  );
}

export function OverviewContent() {
  const session = useSession();

  if (session.kind === "no-workspace") {
    return (
      <section className="card" aria-labelledby="empty-heading" data-testid="empty-state">
        <h2 id="empty-heading">No workspace is open</h2>
        <p>
          The app starts with no financial data: no example accounts, transactions, balances or goals. Use{" "}
          <strong>New workspace</strong> to start an empty one, or <strong>Open workspace</strong> to continue with a file you
          saved before.
        </p>
        <p className="muted">Nothing is shown until a workspace is created or unlocked.</p>
      </section>
    );
  }

  return (
    <>
      <HouseholdCard key={session.kind === "open" ? session.document.household.id : "none"} />
      {session.kind === "open" && <RecordsCard doc={session.document} />}
    </>
  );
}
