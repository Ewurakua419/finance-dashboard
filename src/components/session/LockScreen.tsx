"use client";

import { useState, type FormEvent } from "react";
import { PassphraseField } from "./PassphraseField";
import { useSession, useSessionController } from "./SessionProvider";

/**
 * Replaces ALL page content while the workspace is locked, so no financial
 * information is in the page at all (PRD §3.4: lock is real, not a screen cover).
 */
export function LockScreen() {
  const controller = useSessionController();
  const session = useSession();
  const [passphrase, setPassphrase] = useState("");
  if (session.kind !== "locked" || !controller) return null;
  const busy = session.busy === "unlocking";

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!controller) return;
    const result = await controller.unlock(passphrase);
    if (result.ok) setPassphrase("");
  }

  function close() {
    if (!controller) return;
    const message = session.kind === "locked" && session.hasUnsavedChanges
      ? "Close the workspace without unlocking? Your unsaved changes will be lost. Saved files are not affected."
      : "Close the workspace? Saved files are not affected.";
    if (window.confirm(message)) controller.closeWorkspace();
  }

  return (
    <section className="card lock-screen" aria-labelledby="lock-heading" data-testid="lock-screen">
      <h1 id="lock-heading">Workspace locked</h1>
      <p className="purpose-note">
        {session.reason === "inactivity"
          ? "The workspace locked itself because it wasn't used for a while. Your information is hidden until you unlock it."
          : "You locked the workspace. Your information is hidden until you unlock it."}
        {session.hasUnsavedChanges && " Your unsaved changes are kept safely and will be back when you unlock."}
      </p>
      <form onSubmit={submit} className="form" noValidate>
        <PassphraseField label="Passphrase" value={passphrase} onChange={setPassphrase} visible={false} autoFocus testId="unlock-passphrase" />
        {session.error && (
          <p className="form-error" role="alert">
            {session.error}
          </p>
        )}
        <div className="button-row">
          <button type="submit" className="button" disabled={busy || passphrase.length === 0}>
            {busy ? "Unlocking…" : "Unlock"}
          </button>
          <button type="button" className="button button-secondary" onClick={close} disabled={busy}>
            Close workspace
          </button>
        </div>
      </form>
      <p className="field-note">Locking is not saving. To keep changes in your file, unlock and choose Save workspace.</p>
    </section>
  );
}

/** Shows children only when the workspace is not locked. */
export function LockGate({ children }: { children: React.ReactNode }) {
  const session = useSession();
  return session.kind === "locked" ? <LockScreen /> : <>{children}</>;
}
