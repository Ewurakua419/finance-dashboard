"use client";

import { useState, type FormEvent } from "react";
import { useSession, useSessionController } from "@/components/session/SessionProvider";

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
        <dd>None added yet</dd>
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
      <section className="card" aria-labelledby="records-heading" data-testid="no-records">
        <h2 id="records-heading">No financial records yet</h2>
        <p>Your workspace is empty. Importing statements and adding balances come in the next builds.</p>
      </section>
    </>
  );
}
