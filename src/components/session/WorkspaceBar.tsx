"use client";

import { useState } from "react";
import { describeStatus } from "@/lib/session/status-text";
import { NewWorkspaceDialog } from "./NewWorkspaceDialog";
import { OpenWorkspaceDialog } from "./OpenWorkspaceDialog";
import { useSession, useSessionController } from "./SessionProvider";

/**
 * Always-visible workspace controls and save status (PRD §3.4: prominent
 * Save workspace and Open workspace on every relevant page).
 */
export function WorkspaceBar() {
  const controller = useSessionController();
  const session = useSession();
  const [creating, setCreating] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const status = describeStatus(session);
  const busy = session.busy !== null;

  async function act(action: () => Promise<{ ok: boolean; message?: string }>) {
    setMessage(null);
    const result = await action();
    if (!result.ok && result.message) setMessage(result.message);
  }

  function confirmDiscard(): boolean {
    if (!controller?.hasUnsavedChanges()) return true;
    return window.confirm("You have unsaved changes in the current workspace. Continue and lose them? Saved files are not affected.");
  }

  function startNew() {
    if (confirmDiscard()) setCreating(true);
  }

  function startOpen() {
    if (!controller || !confirmDiscard()) return;
    void act(() => controller.chooseFileToOpen());
  }

  return (
    <div className="workspace-bar" aria-label="Workspace">
      <p className={`save-status tone-${status.tone}`} role="status" aria-live="polite" data-testid="save-status">
        <span aria-hidden="true" className="status-icon">
          {status.icon}
        </span>{" "}
        {status.text}
      </p>
      {controller && session.kind !== "locked" && (
        <div className="button-row">
          {session.kind === "open" && (
            <>
              <button type="button" className="button" disabled={busy} onClick={() => act(() => controller.save())} data-testid="save-workspace">
                {session.directWrite ? "Save workspace" : "Save updated copy"}
              </button>
              {session.awaitingDownloadConfirmation && (
                <button type="button" className="button button-secondary" disabled={busy} onClick={() => act(() => controller.confirmDownloadedCopy())}>
                  Check downloaded copy
                </button>
              )}
              {session.directWrite && (
                <>
                  <button type="button" className="button button-secondary" disabled={busy} onClick={() => act(() => controller.saveToNewFile())}>
                    Save to a new file
                  </button>
                  <button type="button" className="button button-secondary" disabled={busy} onClick={() => act(() => controller.saveCopy())}>
                    Save a backup copy
                  </button>
                </>
              )}
              {session.undoLabel && (
                <button
                  type="button"
                  className="button button-secondary"
                  disabled={busy}
                  onClick={() => act(async () => controller.undo())}
                  title="Undo the most recent change"
                  data-testid="undo"
                >
                  Undo: {session.undoLabel}
                </button>
              )}
              <button type="button" className="button button-secondary" disabled={busy} onClick={() => act(() => controller.lock())} data-testid="lock-workspace">
                Lock
              </button>
            </>
          )}
          <button type="button" className="button button-secondary" disabled={busy} onClick={startOpen} data-testid="open-workspace">
            Open workspace
          </button>
          <button type="button" className="button button-secondary" disabled={busy} onClick={startNew} data-testid="new-workspace">
            New workspace
          </button>
        </div>
      )}
      {message && (
        <p className="form-error" role="alert" data-testid="workspace-message">
          {message}
        </p>
      )}
      {creating && <NewWorkspaceDialog onClose={() => setCreating(false)} />}
      <OpenWorkspaceDialog key={session.pendingOpen?.fileName ?? "none"} />
    </div>
  );
}
