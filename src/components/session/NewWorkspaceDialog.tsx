"use client";

import { useId, useMemo, useState, type FormEvent } from "react";
import { assessPassphrase } from "@/lib/passphrase/strength";
import { Dialog } from "./Dialog";
import { PassphraseField } from "./PassphraseField";
import { useSession, useSessionController } from "./SessionProvider";
import { StrengthMeter } from "./StrengthMeter";

export function NewWorkspaceDialog({ onClose }: { onClose: () => void }) {
  const controller = useSessionController();
  const session = useSession();
  const nameId = useId();
  const ackId = useId();
  const [name, setName] = useState("");
  const [passphrase, setPassphrase] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [visible, setVisible] = useState(false);
  const [acknowledged, setAcknowledged] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const assessment = useMemo(() => assessPassphrase(passphrase), [passphrase]);
  const busy = session.busy === "creating";

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!controller) return;
    setError(null);
    if (!acknowledged) {
      setError("Tick the box to confirm you understand a forgotten passphrase cannot be recovered.");
      return;
    }
    const result = await controller.createWorkspace(name, passphrase, confirmation);
    if (result.ok) {
      setPassphrase("");
      setConfirmation("");
      onClose();
    } else {
      setError(result.message);
    }
  }

  return (
    <Dialog
      title="Create a new empty workspace"
      description="Your workspace keeps all your financial records in one encrypted file on this computer. It starts completely empty."
      onClose={onClose}
      testId="new-workspace-dialog"
    >
      <form onSubmit={submit} className="form" noValidate>
        <div className="field">
          <label htmlFor={nameId}>Household name (optional)</label>
          <input id={nameId} value={name} onChange={(e) => setName(e.target.value)} maxLength={80} autoComplete="off" aria-describedby={`${nameId}-note`} />
          <p id={`${nameId}-note`} className="field-note">
            A nickname for your own reference, such as “Our household”. Leave blank to use “My household”.
          </p>
        </div>
        <PassphraseField
          label="Choose a passphrase"
          note="At least 12 characters. Four or more random words are strong and easy to remember. This unlocks your workspace every time."
          value={passphrase}
          onChange={setPassphrase}
          visible={visible}
          testId="new-passphrase"
        />
        <StrengthMeter assessment={assessment} empty={passphrase.length === 0} />
        <PassphraseField label="Type the passphrase again" value={confirmation} onChange={setConfirmation} visible={visible} testId="confirm-passphrase" />
        <label className="checkbox">
          <input type="checkbox" checked={visible} onChange={(e) => setVisible(e.target.checked)} /> Show passphrase
        </label>
        <div className="callout">
          <input id={ackId} type="checkbox" checked={acknowledged} onChange={(e) => setAcknowledged(e.target.checked)} data-testid="ack-recovery" />
          <label htmlFor={ackId}>
            I understand that if I forget this passphrase, my workspace cannot be opened by anyone, including me. There is no
            reset.
          </label>
        </div>
        {error && (
          <p className="form-error" role="alert">
            {error}
          </p>
        )}
        <div className="button-row">
          <button type="submit" className="button" disabled={busy || !assessment.acceptable || passphrase !== confirmation}>
            {busy ? "Creating… (securing your passphrase)" : "Create workspace"}
          </button>
          <button type="button" className="button button-secondary" onClick={onClose} disabled={busy}>
            Cancel
          </button>
        </div>
        <p className="field-note">Nothing is written to disk until you choose Save workspace.</p>
      </form>
    </Dialog>
  );
}
