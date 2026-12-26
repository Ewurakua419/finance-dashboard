/**
 * File access boundary for workspace save/open (PRD §3.4, S-03).
 *
 * The session layer only talks to this interface, so the browser File System
 * Access implementation can be joined later by a Tauri-native one if Windows
 * testing shows WebView2 needs it (owner decision 26/12/2026), and tests can
 * inject faults.
 */
import type { Bytes } from "../bytes";

/** A file the app may write to. Opaque to callers. */
export interface WritableTarget {
  readonly name: string;
}

/** What we know about the file after the last verified write or open. */
export interface FileReceipt {
  readonly name: string;
  readonly size: number;
  readonly lastModified: number;
}

export interface PickedFile {
  readonly name: string;
  readonly bytes: Bytes;
  /** Present when the platform allows saving back to the same file later. */
  readonly target: WritableTarget | null;
  readonly receipt: FileReceipt;
}

export type SaveFailureReason =
  | "cancelled"
  | "permission-denied"
  | "no-space"
  | "file-missing"
  | "file-changed"
  | "file-in-use"
  | "readback-mismatch"
  | "not-supported"
  | "write-failed";

export class SaveError extends Error {
  constructor(readonly reason: SaveFailureReason, detail?: string) {
    super(detail ?? reason);
    this.name = "SaveError";
  }
}

export type OpenFailureReason = "cancelled" | "too-large" | "unreadable" | "not-supported";

export class OpenError extends Error {
  constructor(readonly reason: OpenFailureReason, detail?: string) {
    super(detail ?? reason);
    this.name = "OpenError";
  }
}

export interface FileGateway {
  /** True when the app can write directly to a chosen file (and re-save in one click). */
  readonly supportsDirectWrite: boolean;
  /** Ask the owner where to save. Throws SaveError("cancelled") if they cancel. */
  pickSaveTarget(suggestedName: string): Promise<WritableTarget>;
  /**
   * Write bytes, then read the file back and confirm it matches byte for byte.
   * When `expected` is given, refuse if the file changed on disk since then.
   */
  write(target: WritableTarget, bytes: Bytes, expected: FileReceipt | null): Promise<FileReceipt>;
  /** Ask the owner to choose a workspace file and read it. */
  pickOpenFile(maxBytes: number): Promise<PickedFile>;
  /** Fallback: hand the bytes to the browser as a download. Not proof of saving. */
  download(bytes: Bytes, fileName: string): void;
}

/** Map a DOMException (or anything thrown) from a write to a failure reason. */
export function saveReasonFor(error: unknown): SaveFailureReason {
  if (error instanceof SaveError) return error.reason;
  const name = typeof error === "object" && error !== null && "name" in error ? String((error as { name: unknown }).name) : "";
  switch (name) {
    case "AbortError":
      return "cancelled";
    case "NotAllowedError":
    case "SecurityError":
      return "permission-denied";
    case "QuotaExceededError":
      return "no-space";
    case "NotFoundError":
      return "file-missing";
    case "NoModificationAllowedError":
    case "InvalidStateError":
      return "file-in-use";
    default:
      return "write-failed";
  }
}
