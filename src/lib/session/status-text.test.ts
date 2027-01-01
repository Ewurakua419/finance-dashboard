import { describe, expect, it } from "vitest";
import { createWorkspaceDocument } from "../workspace";
import type { SessionSnapshot } from "./controller";
import { describeStatus } from "./status-text";

const doc = createWorkspaceDocument("H", new Date("2026-12-26T10:00:00Z"));
const AT = "2026-12-26T15:42:00.000Z";
const open = (over: Partial<Extract<SessionSnapshot, { kind: "open" }>>): SessionSnapshot => ({
  kind: "open",
  busy: null,
  pendingOpen: null,
  directWrite: true, display: "system",
  document: doc,
  dirty: false,
  save: { kind: "never-saved" },
  fileName: null,
  mustSaveToNewFile: false,
  migratedFrom: null,
  awaitingDownloadConfirmation: false,
  undoLabel: null,
  ...over,
});
const d = (s: SessionSnapshot) => describeStatus(s, "Europe/London");

describe("save status wording", () => {
  it("covers no workspace and locked states", () => {
    expect(d({ kind: "no-workspace", busy: null, pendingOpen: null, directWrite: true, display: "system" }).text).toBe("No workspace open");
    const locked = { kind: "locked", busy: null, pendingOpen: null, directWrite: true, display: "system", reason: "manual", error: null } as const;
    expect(d({ ...locked, hasUnsavedChanges: false }).text).toBe("Locked");
    expect(d({ ...locked, hasUnsavedChanges: true })).toMatchObject({ text: "Locked · unsaved changes kept", tone: "warn" });
  });

  it("says Saved with the time only for a verified clean save", () => {
    expect(d(open({ save: { kind: "saved", at: AT, fileName: "f.hfw" } }))).toEqual({ icon: "✓", text: "Saved at 15:42", tone: "ok" });
    expect(d(open({ dirty: true, save: { kind: "saved", at: AT, fileName: "f.hfw" } }))).toMatchObject({ text: "Unsaved changes", tone: "warn" });
  });

  it("never calls a download a save", () => {
    const s = d(open({ dirty: true, awaitingDownloadConfirmation: true, save: { kind: "download-requested", at: AT, fileName: "f.hfw" } }));
    expect(s.text).toBe("Copy downloaded at 15:42, not yet confirmed");
    expect(s.text).not.toMatch(/^Saved/);
    expect(d(open({ save: { kind: "download-confirmed", at: AT, fileName: "f.hfw" } })).text).toBe("Saved at 15:42 (downloaded copy checked)");
  });

  it("shows saving, failure, cancellation and first-save states", () => {
    expect(d(open({ busy: "saving", dirty: true })).text).toBe("Saving…");
    expect(d(open({ dirty: true, save: { kind: "failed", at: AT, reason: "no-space", message: "Not enough space." } }))).toMatchObject({
      text: "Save failed: Not enough space.",
      tone: "error",
    });
    expect(d(open({ dirty: true, save: { kind: "cancelled", at: AT } })).text).toBe("Save cancelled · unsaved changes");
    expect(d(open({ dirty: true })).text).toBe("Not saved yet");
    expect(d(open({ dirty: true, mustSaveToNewFile: true, save: { kind: "opened", fileName: "x" } })).text).toBe(
      "Unsaved changes · save to a new file",
    );
    expect(d(open({ save: { kind: "opened", fileName: "x" } })).text).toBe("Opened · no changes");
    expect(d(open({ save: { kind: "copy-saved", at: AT, fileName: "c" } })).text).toBe("Copy saved at 15:42");
  });
});
