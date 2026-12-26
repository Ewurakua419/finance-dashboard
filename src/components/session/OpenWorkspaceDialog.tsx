"use client";

import { useState, type FormEvent } from "react";
import { Dialog } from "./Dialog";
import { PassphraseField } from "./PassphraseField";
import { useSession, useSessionController } from "./SessionProvider";

/** Shown after a workspace file has been chosen: asks for its passphrase. */
export function OpenWorkspaceDialog() {
  const controller = useSessionController();
  const session = useSession();
  const [passphrase, setPassphrase] = useState("");
  const [visible, setVisible] = useState(false);
  const pending = session.pendingOpen;
  if (!pending || !controller) return null;
  const busy = session.busy === "opening";

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!controller) return;
    const result = await controller.completeOpen(passphrase);
    if (result.ok) setPassphrase("");
  }

  return (
    <Dialog
      title="Unlock workspace"
      description={`Enter the passphrase for “${pending.fileName}”. Your current screen won't change unless it unlocks successfully.`}
      onClose={() => controller.cancelOpen()}
      testId="open-workspace-dialog"
    >
      <form onSubmit={submit} className="form" noValidate>
        <PassphraseField label="Passphrase" value={passphrase} onChange={setPassphrase} visible={visible} autoFocus testId="open-passphrase" />
        <label className="checkbox">
          <input type="checkbox" checked={visible} onChange={(e) => setVisible(e.target.checked)} /> Show passphrase
        </label>
        {pending.error && (
          <p className="form-error" role="alert">
            {pending.error}
          </p>
        )}
        <div className="button-row">
          <button type="submit" className="button" disabled={busy || passphrase.length === 0}>
            {busy ? "Unlocking…" : "Unlock"}
          </button>
          <button type="button" className="button button-secondary" onClick={() => controller.cancelOpen()} disabled={busy}>
            Cancel
          </button>
        </div>
      </form>
    </Dialog>
  );
}
