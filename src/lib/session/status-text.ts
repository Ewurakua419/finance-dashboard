/**
 * Plain-English save status for the header (PRD §3.4: "Saved at [time]",
 * "Unsaved changes", "Saving…", "Save failed — [reason]"; downloads are
 * labelled as requested, not saved). Each status has an icon character and
 * a tone so it never relies on colour alone.
 */
import type { SessionSnapshot } from "./controller";

export type StatusTone = "ok" | "warn" | "error" | "busy" | "neutral";

export interface StatusText {
  readonly icon: string;
  readonly text: string;
  readonly tone: StatusTone;
}

export function formatTime(iso: string, timeZone?: string): string {
  return new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", ...(timeZone ? { timeZone } : {}) }).format(
    new Date(iso),
  );
}

export function describeStatus(snapshot: SessionSnapshot, timeZone?: string): StatusText {
  if (snapshot.kind === "no-workspace") return { icon: "○", text: "No workspace open", tone: "neutral" };
  if (snapshot.kind === "locked") {
    return snapshot.hasUnsavedChanges
      ? { icon: "🔒", text: "Locked · unsaved changes kept", tone: "warn" }
      : { icon: "🔒", text: "Locked", tone: "neutral" };
  }
  const t = (iso: string) => formatTime(iso, timeZone);
  const save = snapshot.save;
  if (snapshot.busy === "saving" || save.kind === "saving") return { icon: "⏳", text: "Saving…", tone: "busy" };
  if (save.kind === "failed") return { icon: "✕", text: `Save failed: ${save.message}`, tone: "error" };
  if (save.kind === "download-requested" && snapshot.awaitingDownloadConfirmation) {
    return { icon: "⚠", text: `Copy downloaded at ${t(save.at)}, not yet confirmed`, tone: "warn" };
  }
  if (snapshot.dirty) {
    if (snapshot.mustSaveToNewFile) return { icon: "●", text: "Unsaved changes · save to a new file", tone: "warn" };
    if (save.kind === "never-saved") return { icon: "●", text: "Not saved yet", tone: "warn" };
    if (save.kind === "cancelled") return { icon: "●", text: "Save cancelled · unsaved changes", tone: "warn" };
    return { icon: "●", text: "Unsaved changes", tone: "warn" };
  }
  switch (save.kind) {
    case "saved":
      return { icon: "✓", text: `Saved at ${t(save.at)}`, tone: "ok" };
    case "download-confirmed":
      return { icon: "✓", text: `Saved at ${t(save.at)} (downloaded copy checked)`, tone: "ok" };
    case "copy-saved":
      return { icon: "✓", text: `Copy saved at ${t(save.at)}`, tone: "ok" };
    case "opened":
      return { icon: "✓", text: "Opened · no changes", tone: "ok" };
    default:
      return { icon: "✓", text: "No unsaved changes", tone: "ok" };
  }
}
