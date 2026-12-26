"use client";

import { useId, useMemo, useState, type FormEvent } from "react";
import { assessPassphrase } from "@/lib/passphrase/strength";
import { AUTO_LOCK_MAX_MINUTES, AUTO_LOCK_MIN_MINUTES } from "@/lib/workspace";
import { PassphraseField } from "./PassphraseField";
import { useSession, useSessionController } from "./SessionProvider";
import { StrengthMeter } from "./StrengthMeter";

function AutoLockForm({ current }: { current: number }) {
  const controller = useSessionController();
  const id = useId();
  const [minutes, setMinutes] = useState(String(current));
  const [message, setMessage] = useState<string | null>(null);

  function submit(event: FormEvent) {
    event.preventDefault();
    if (!controller) return;
    const value = Number(minutes);
    const result = Number.isInteger(value) ? controller.setAutoLockMinutes(value) : { ok: false as const, message: "Enter a whole number of minutes." };
    setMessage(result.ok ? `Auto-lock set to ${value} minutes. Save your workspace to keep this setting.` : result.message);
  }

  return (
    <form onSubmit={submit} className="form inline-form" data-testid="auto-lock-form">
      <div className="field">
        <label htmlFor={id}>Lock after this many minutes without use</label>
        <input id={id} type="number" inputMode="numeric" min={AUTO_LOCK_MIN_MINUTES} max={AUTO_LOCK_MAX_MINUTES} step={1} value={minutes} onChange={(e) => setMinutes(e.target.value)} />
        <p className="field-note">
          From {AUTO_LOCK_MIN_MINUTES} to {AUTO_LOCK_MAX_MINUTES} minutes. Locking hides your information and asks for your passphrase; it does not save.
        </p>
      </div>
      <button type="submit" className="button button-secondary">
        Set auto-lock
      </button>
      {message && (
        <p className="field-note" role="status">
          {message}
        </p>
      )}
    </form>
  );
}

function ChangePassphraseForm() {
  const controller = useSessionController();
  const session = useSession();
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const assessment = useMemo(() => assessPassphrase(next), [next]);
  const busy = session.busy === "changing-passphrase";

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!controller) return;
    const result = await controller.changePassphrase(current, next, confirmation);
    if (result.ok) {
      setCurrent("");
      setNext("");
      setConfirmation("");
      setMessage({ ok: true, text: "Passphrase changed. Save your workspace now: the file still uses the old passphrase until you do." });
    } else {
      setMessage({ ok: false, text: result.message });
    }
  }

  return (
    <form onSubmit={submit} className="form" data-testid="change-passphrase-form" noValidate>
      <PassphraseField label="Current passphrase" value={current} onChange={setCurrent} visible={false} />
      <PassphraseField label="New passphrase" note="At least 12 characters." value={next} onChange={setNext} visible={false} />
      <StrengthMeter assessment={assessment} empty={next.length === 0} />
      <PassphraseField label="Type the new passphrase again" value={confirmation} onChange={setConfirmation} visible={false} />
      {message && (
        <p className={message.ok ? "field-note" : "form-error"} role={message.ok ? "status" : "alert"}>
          {message.text}
        </p>
      )}
      <button type="submit" className="button button-secondary" disabled={busy || !assessment.acceptable || next !== confirmation || !current}>
        {busy ? "Changing…" : "Change passphrase"}
      </button>
    </form>
  );
}

export function WorkspaceSettings() {
  const session = useSession();
  if (session.kind !== "open") {
    return (
      <section className="card" aria-labelledby="ws-settings-heading">
        <h2 id="ws-settings-heading">Workspace settings</h2>
        <p className="muted">Open or create a workspace to change its auto-lock time or passphrase.</p>
      </section>
    );
  }
  return (
    <section className="card" aria-labelledby="ws-settings-heading" data-testid="workspace-settings">
      <h2 id="ws-settings-heading">Workspace settings</h2>
      <h3>Auto-lock</h3>
      <AutoLockForm current={session.document.settings.autoLockMinutes} />
      <h3>Change passphrase</h3>
      <ChangePassphraseForm />
    </section>
  );
}
