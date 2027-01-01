/**
 * Workspace session controller (PRD §3.4 Save, open, lock and recover).
 *
 * Framework-independent: React subscribes through `subscribe`/`getSnapshot`.
 * It owns the decrypted document, the non-extractable master key and the
 * file target, and guarantees:
 *   - "Saved" is shown only after an encrypted write was read back byte for byte;
 *   - a failed, cancelled or unverified save never clears unsaved changes;
 *   - a download is reported as "requested", not saved, until the owner
 *     reopens the downloaded file and it matches exactly;
 *   - locking removes the decrypted document and key from the session; unsaved
 *     changes survive only as an encrypted in-memory blob;
 *   - opening a file never touches the current workspace until it fully succeeds;
 *   - a migrated workspace must be saved to a NEW file (original preserved).
 */
import { type Bytes, sha256Hex } from "../bytes";
import {
  KDF_ITERATIONS,
  MAX_FILE_BYTES,
  WorkspaceDecryptError,
  WorkspaceFormatError,
  decryptWorkspace,
  deriveMasterKey,
  encryptWorkspace,
  newKdfParams,
  parseHeader,
  type MasterKey,
} from "../crypto/workspace-cipher";
import { ChangeError } from "../ledger/errors";
import { assessPassphrase } from "../passphrase/strength";
import {
  type FileGateway,
  type FileReceipt,
  type PickedFile,
  type SaveFailureReason,
  type WritableTarget,
  OpenError,
  SaveError,
} from "../storage/file-gateway";
import { WORKSPACE_EXTENSION } from "../storage/browser-gateway";
import {
  InvalidWorkspaceContentError,
  NewerWorkspaceError,
  appendAudit,
  createWorkspaceDocument,
  decodeDocument,
  encodeDocument,
  markSaved,
  renameHousehold,
  setAutoLockMinutes,
  setDisplayMode,
  setImportMode,
  type DisplayMode,
  type ImportMode,
  type Migration,
  type WorkspaceDocument,
} from "../workspace";
import {
  BUSY_MESSAGE,
  FORMAT_MESSAGES,
  INVALID_CONTENT_MESSAGE,
  NEWER_VERSION_MESSAGE,
  OPEN_FAILURE_MESSAGES,
  PASSPHRASE_MISMATCH_MESSAGE,
  SAVE_FAILURE_MESSAGES,
  WRONG_PASSPHRASE_MESSAGE,
  WRONG_UNLOCK_MESSAGE,
} from "./messages";

export interface Clock {
  now(): Date;
  setTimeout(callback: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
}

export const systemClock: Clock = {
  now: () => new Date(),
  setTimeout: (callback, ms) => globalThis.setTimeout(callback, ms),
  clearTimeout: (handle) => globalThis.clearTimeout(handle as ReturnType<typeof setTimeout>),
};

export type SaveStatus =
  | { readonly kind: "never-saved" }
  | { readonly kind: "opened"; readonly fileName: string }
  | { readonly kind: "saving" }
  | { readonly kind: "saved"; readonly at: string; readonly fileName: string }
  | { readonly kind: "copy-saved"; readonly at: string; readonly fileName: string }
  | { readonly kind: "download-requested"; readonly at: string; readonly fileName: string }
  | { readonly kind: "download-confirmed"; readonly at: string; readonly fileName: string }
  | { readonly kind: "cancelled"; readonly at: string }
  | { readonly kind: "failed"; readonly at: string; readonly reason: SaveFailureReason; readonly message: string };

export type BusyKind = "creating" | "saving" | "opening" | "unlocking" | "locking" | "changing-passphrase" | "importing";

/** How many changes can be undone in one session. Undo copies live in memory only and are dropped on lock. */
export const MAX_UNDO = 20;
export type LockReason = "manual" | "inactivity";

export interface PendingOpen {
  readonly fileName: string;
  readonly error: string | null;
}

export type SessionSnapshot =
  | { readonly kind: "no-workspace"; readonly busy: BusyKind | null; readonly pendingOpen: PendingOpen | null; readonly directWrite: boolean; readonly display: DisplayMode }
  | {
      readonly kind: "open";
      readonly busy: BusyKind | null;
      readonly pendingOpen: PendingOpen | null;
      readonly directWrite: boolean;
      readonly display: DisplayMode;
      readonly document: WorkspaceDocument;
      readonly dirty: boolean;
      readonly save: SaveStatus;
      /** Name of the file Save writes to, if any. */
      readonly fileName: string | null;
      /** True after a migration or external change: next save must go to a new file. */
      readonly mustSaveToNewFile: boolean;
      readonly migratedFrom: number | null;
      /** A download is awaiting confirmation by reopening. */
      readonly awaitingDownloadConfirmation: boolean;
      /** Description of the change Undo would reverse, if any. */
      readonly undoLabel: string | null;
    }
  | {
      readonly kind: "locked";
      readonly busy: BusyKind | null;
      readonly pendingOpen: PendingOpen | null;
      readonly directWrite: boolean;
      readonly display: DisplayMode;
      readonly reason: LockReason;
      readonly hasUnsavedChanges: boolean;
      readonly error: string | null;
    };

export type ActionResult = { readonly ok: true } | { readonly ok: false; readonly message: string };
export type ValueResult<T> = { readonly ok: true; readonly value: T } | { readonly ok: false; readonly message: string };

/** A change to the document that also returns a value (for example the new record). */
export type DocumentChange<T> = (doc: WorkspaceDocument, now: Date) => { doc: WorkspaceDocument; value: T };

const OK: ActionResult = { ok: true };
const fail = (message: string): { readonly ok: false; readonly message: string } => ({ ok: false, message });

export interface SessionOptions {
  gateway: FileGateway;
  clock?: Clock;
  /** PBKDF2 iterations for new keys. Production: 600,000. */
  kdfIterations?: number;
  /** Lowest iteration count accepted when opening. Production: 600,000. */
  minIterations?: number;
  migrations?: Readonly<Record<number, Migration>>;
}

interface OpenState {
  doc: WorkspaceDocument;
  master: MasterKey;
  revision: number;
  savedRevision: number | null;
  save: SaveStatus;
  target: WritableTarget | null;
  receipt: FileReceipt | null;
  mustSaveToNewFile: boolean;
  migratedFrom: number | null;
  lastDownload: { sha256: string; revision: number; saved: WorkspaceDocument; fileName: string } | null;
  /** Previous documents for Undo, newest last. Plaintext: never kept while locked. */
  undo: Array<{ label: string; doc: WorkspaceDocument }>;
}

interface LockedState {
  blob: Bytes;
  reason: LockReason;
  error: string | null;
  /** Everything except the decrypted document, the key and any pending download check. */
  context: Omit<OpenState, "doc" | "master" | "lastDownload" | "undo">;
}

function suggestedFileName(doc: WorkspaceDocument): string {
  const base = doc.household.nickname
    .normalize("NFKD")
    .replace(/[^\w\s-]/g, "")
    .trim()
    .replace(/\s+/g, "-")
    .toLowerCase();
  return `${base || "household"}${WORKSPACE_EXTENSION}`;
}

export class SessionController {
  private readonly gateway: FileGateway;
  private readonly clock: Clock;
  private readonly kdfIterations: number;
  private readonly minIterations: number;
  private readonly migrations: Readonly<Record<number, Migration>> | undefined;

  private open: OpenState | null = null;
  private locked: LockedState | null = null;
  private pending: { file: PickedFile; error: string | null } | null = null;
  private busy: BusyKind | null = null;
  /** Used while no workspace is open. In memory only: nothing is stored outside the workspace file. */
  private display: DisplayMode = "system";

  private lastActivity = 0;
  private timer: unknown = null;

  private readonly listeners = new Set<() => void>();
  private snapshot: SessionSnapshot;

  constructor(options: SessionOptions) {
    this.gateway = options.gateway;
    this.clock = options.clock ?? systemClock;
    this.kdfIterations = options.kdfIterations ?? KDF_ITERATIONS;
    this.minIterations = options.minIterations ?? KDF_ITERATIONS;
    this.migrations = options.migrations;
    this.snapshot = this.buildSnapshot();
  }

  // ── subscription ───────────────────────────────────────────────────────────

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  getSnapshot = (): SessionSnapshot => this.snapshot;

  /** True when closing the app now would lose work. */
  hasUnsavedChanges(): boolean {
    if (this.open) return this.open.revision !== this.open.savedRevision;
    if (this.locked) return this.locked.context.revision !== this.locked.context.savedRevision;
    return false;
  }

  private emit(): void {
    this.snapshot = this.buildSnapshot();
    for (const listener of this.listeners) listener();
  }

  private buildSnapshot(): SessionSnapshot {
    const common = {
      busy: this.busy,
      pendingOpen: this.pending ? { fileName: this.pending.file.name, error: this.pending.error } : null,
      directWrite: this.gateway.supportsDirectWrite,
      display: this.open?.doc.settings.display ?? this.display,
    };
    if (this.open) {
      const o = this.open;
      return {
        kind: "open",
        ...common,
        document: o.doc,
        dirty: o.revision !== o.savedRevision,
        save: o.save,
        fileName: o.target?.name ?? null,
        mustSaveToNewFile: o.mustSaveToNewFile,
        migratedFrom: o.migratedFrom,
        awaitingDownloadConfirmation: o.lastDownload !== null && o.lastDownload.revision === o.revision,
        undoLabel: o.undo.at(-1)?.label ?? null,
      };
    }
    if (this.locked) {
      return {
        kind: "locked",
        ...common,
        reason: this.locked.reason,
        hasUnsavedChanges: this.hasUnsavedChanges(),
        error: this.locked.error,
      };
    }
    return { kind: "no-workspace", ...common };
  }

  private async run(kind: BusyKind, action: () => Promise<ActionResult>): Promise<ActionResult> {
    if (this.busy) return fail(BUSY_MESSAGE);
    this.busy = kind;
    this.emit();
    try {
      return await action();
    } finally {
      this.busy = null;
      this.emit();
    }
  }

  private nowIso(): string {
    return this.clock.now().toISOString();
  }

  // ── create / edit ──────────────────────────────────────────────────────────

  createWorkspace(nickname: string, passphrase: string, confirmation: string): Promise<ActionResult> {
    return this.run("creating", async () => {
      if (passphrase !== confirmation) return fail(PASSPHRASE_MISMATCH_MESSAGE);
      const assessment = assessPassphrase(passphrase);
      if (!assessment.acceptable) return fail(assessment.problems.join(" "));
      let doc: WorkspaceDocument;
      try {
        const now = this.clock.now();
        doc = setDisplayMode(createWorkspaceDocument(nickname || undefined, now), this.display, now);
      } catch (error) {
        return fail(error instanceof Error ? error.message : "The household name isn't valid.");
      }
      const master = await deriveMasterKey(passphrase, newKdfParams(this.kdfIterations));
      this.replaceSession({
        doc,
        master,
        revision: 1,
        savedRevision: null,
        save: { kind: "never-saved" },
        target: null,
        receipt: null,
        mustSaveToNewFile: false,
        migratedFrom: null,
        lastDownload: null,
        undo: [],
      });
      return OK;
    });
  }

  private replaceSession(state: OpenState): void {
    this.open = state;
    this.display = state.doc.settings.display;
    this.locked = null;
    this.pending = null;
    this.recordActivity();
  }

  private update(change: (doc: WorkspaceDocument) => WorkspaceDocument, undoLabel: string | null = null): ActionResult {
    const result = this.change<null>((doc) => ({ doc: change(doc), value: null }), undoLabel);
    return result.ok ? OK : result;
  }

  private change<T>(change: (doc: WorkspaceDocument) => { doc: WorkspaceDocument; value: T }, undoLabel: string | null): ValueResult<T> {
    if (!this.open) return fail("No workspace is open.");
    if (this.busy) return fail(BUSY_MESSAGE);
    let result: { doc: WorkspaceDocument; value: T };
    try {
      result = change(this.open.doc);
    } catch (error) {
      if (error instanceof InvalidWorkspaceContentError) return fail(`Not saved: ${error.message.split(": ").at(-1)}.`);
      if (error instanceof ChangeError) return fail(error.message);
      throw error;
    }
    if (result.doc !== this.open.doc) {
      if (undoLabel !== null) {
        this.open.undo.push({ label: undoLabel, doc: this.open.doc });
        if (this.open.undo.length > MAX_UNDO) this.open.undo.shift();
      }
      this.open.doc = result.doc;
      this.open.revision += 1;
      this.emit();
    }
    return { ok: true, value: result.value };
  }

  /**
   * Apply a change to the workspace (records, imports, deletions). Owner-facing
   * problems are returned as messages; nothing changes unless the whole change
   * succeeds. With a label, the change can be undone.
   */
  apply<T>(label: string | null, change: DocumentChange<T>): ValueResult<T> {
    return this.change((doc) => change(doc, this.clock.now()), label);
  }

  /** Reverse the most recent undoable change. The undo itself is recorded in the audit trail. */
  undo(): ActionResult {
    const o = this.open;
    if (!o) return fail("No workspace is open.");
    if (this.busy) return fail(BUSY_MESSAGE);
    const last = o.undo.pop();
    if (!last) return fail("There is nothing to undo.");
    // Records and settings go back, except how the app looks; the audit trail stays append-only and save
    // details (saved at, save count) stay current, so undoing after a save
    // never rewinds the history of what was saved.
    const current = o.doc;
    const restored: WorkspaceDocument = { ...last.doc, settings: { ...last.doc.settings, display: current.settings.display }, audit: current.audit, savedAt: current.savedAt, saveCount: current.saveCount, appVersion: current.appVersion };
    o.doc = appendAudit(restored, "change.undone", `Undid: ${last.label}`.slice(0, 500), this.clock.now());
    o.revision += 1;
    this.emit();
    return OK;
  }

  setImportMode(mode: ImportMode): ActionResult {
    return this.update((doc) => setImportMode(doc, mode, this.clock.now()));
  }

  /** Light, dark or the computer's setting. Kept in the workspace when one is open. */
  setDisplayMode(mode: DisplayMode): ActionResult {
    if (this.open) {
      const result = this.update((doc) => setDisplayMode(doc, mode, this.clock.now()));
      if (!result.ok) return result;
    }
    this.display = mode;
    this.emit();
    return OK;
  }

  renameHousehold(nickname: string): ActionResult {
    return this.update((doc) => renameHousehold(doc, nickname, this.clock.now()));
  }

  setAutoLockMinutes(minutes: number): ActionResult {
    const result = this.update((doc) => setAutoLockMinutes(doc, minutes, this.clock.now()));
    if (result.ok) this.scheduleLockCheck();
    return result;
  }

  // ── save ───────────────────────────────────────────────────────────────────

  /** The main Save button: one click when a file is known, otherwise choose one or download. */
  save(): Promise<ActionResult> {
    const o = this.open;
    if (!o) return Promise.resolve(fail("No workspace is open."));
    if (!this.gateway.supportsDirectWrite) return this.downloadCopy();
    if (!o.target || o.mustSaveToNewFile) return this.saveToNewFile();
    return this.run("saving", () => this.writeTo(o.target as WritableTarget, o.receipt, "main"));
  }

  saveToNewFile(): Promise<ActionResult> {
    return this.run("saving", async () => {
      const o = this.open;
      if (!o) return fail("No workspace is open.");
      let target: WritableTarget;
      try {
        target = await this.gateway.pickSaveTarget(suggestedFileName(o.doc));
      } catch (error) {
        return this.saveFailed(error);
      }
      return this.writeTo(target, null, "main");
    });
  }

  /** Write a full encrypted copy elsewhere without changing which file Save uses. */
  saveCopy(): Promise<ActionResult> {
    return this.run("saving", async () => {
      const o = this.open;
      if (!o) return fail("No workspace is open.");
      let target: WritableTarget;
      try {
        target = await this.gateway.pickSaveTarget(suggestedFileName(o.doc).replace(WORKSPACE_EXTENSION, `-copy${WORKSPACE_EXTENSION}`));
      } catch (error) {
        return this.saveFailed(error);
      }
      return this.writeTo(target, null, "copy");
    });
  }

  /** Encrypt, verify the encryption round trip, then produce the file bytes. */
  private async sealVerified(candidate: WorkspaceDocument, master: MasterKey): Promise<Bytes> {
    const bytes = await encryptWorkspace(encodeDocument(candidate), master);
    const check = decodeDocument(await decryptWorkspace(bytes, master, { minIterations: 1 }), this.migrations);
    if (JSON.stringify(check.document) !== JSON.stringify(candidate)) throw new SaveError("write-failed", "self-check");
    return bytes;
  }

  private async writeTo(target: WritableTarget, expected: FileReceipt | null, mode: "main" | "copy"): Promise<ActionResult> {
    const o = this.open;
    if (!o) return fail("No workspace is open.");
    const previousStatus = o.save;
    o.save = { kind: "saving" };
    this.emit();
    const candidate = markSaved(o.doc, mode === "main" ? "workspace.saved" : "workspace.copy-saved", this.clock.now());
    try {
      const bytes = await this.sealVerified(candidate, o.master);
      const receipt = await this.gateway.write(target, bytes, expected);
      if (mode === "main") {
        o.doc = candidate;
        o.savedRevision = o.revision;
        o.target = target;
        o.receipt = receipt;
        o.mustSaveToNewFile = false;
        o.migratedFrom = null;
        o.lastDownload = null;
        o.save = { kind: "saved", at: this.nowIso(), fileName: receipt.name };
      } else {
        o.save = { kind: "copy-saved", at: this.nowIso(), fileName: receipt.name };
      }
      return OK;
    } catch (error) {
      o.save = previousStatus;
      return this.saveFailed(error);
    }
  }

  private saveFailed(error: unknown): ActionResult {
    const o = this.open;
    const reason: SaveFailureReason = error instanceof SaveError ? error.reason : "write-failed";
    const message = SAVE_FAILURE_MESSAGES[reason];
    if (o) {
      if (reason === "cancelled") {
        o.save = { kind: "cancelled", at: this.nowIso() };
      } else {
        o.save = { kind: "failed", at: this.nowIso(), reason, message };
        if (reason === "file-missing" || reason === "permission-denied") {
          o.target = null;
          o.receipt = null;
        }
        if (reason === "file-changed") o.mustSaveToNewFile = true;
      }
    }
    return reason === "cancelled" ? OK : fail(message);
  }

  /** Fallback: download an encrypted copy. Reported as requested, never as saved. */
  downloadCopy(): Promise<ActionResult> {
    return this.run("saving", async () => {
      const o = this.open;
      if (!o) return fail("No workspace is open.");
      const saved = markSaved(o.doc, "workspace.saved", this.clock.now());
      try {
        const bytes = await this.sealVerified(saved, o.master);
        const fileName = suggestedFileName(o.doc);
        this.gateway.download(bytes, fileName);
        o.lastDownload = { sha256: await sha256Hex(bytes), revision: o.revision, saved, fileName };
        o.save = { kind: "download-requested", at: this.nowIso(), fileName };
        return OK;
      } catch (error) {
        return this.saveFailed(error);
      }
    });
  }

  /** Confirm a downloaded copy by choosing it again; it must match byte for byte. */
  confirmDownloadedCopy(): Promise<ActionResult> {
    return this.run("saving", async () => {
      const o = this.open;
      if (!o?.lastDownload) return fail("There is no downloaded copy waiting to be checked.");
      let picked: PickedFile;
      try {
        picked = await this.gateway.pickOpenFile(MAX_FILE_BYTES);
      } catch (error) {
        return error instanceof OpenError && error.reason === "cancelled" ? OK : fail(OPEN_FAILURE_MESSAGES.unreadable);
      }
      const download = o.lastDownload;
      if ((await sha256Hex(picked.bytes)) !== download.sha256) {
        return fail("That file is not the copy just downloaded. Choose the most recent download (check your Downloads folder).");
      }
      if (download.revision !== o.revision) {
        return fail("That copy is correct but older than your latest changes. Download an updated copy.");
      }
      o.doc = download.saved;
      o.savedRevision = o.revision;
      o.lastDownload = null;
      o.save = { kind: "download-confirmed", at: this.nowIso(), fileName: picked.name };
      return OK;
    });
  }

  // ── open ───────────────────────────────────────────────────────────────────

  /** Step 1: choose a file. Validates the container; the current workspace is untouched. */
  chooseFileToOpen(): Promise<ActionResult> {
    return this.run("opening", async () => {
      let file: PickedFile;
      try {
        file = await this.gateway.pickOpenFile(MAX_FILE_BYTES);
      } catch (error) {
        if (error instanceof OpenError) return error.reason === "cancelled" ? OK : fail(OPEN_FAILURE_MESSAGES[error.reason]);
        return fail(OPEN_FAILURE_MESSAGES.unreadable);
      }
      try {
        parseHeader(file.bytes, { minIterations: this.minIterations });
      } catch (error) {
        if (error instanceof WorkspaceFormatError) return fail(FORMAT_MESSAGES[error.problem]);
        throw error;
      }
      this.pending = { file, error: null };
      return OK;
    });
  }

  /** Step 2: unlock the chosen file. Replaces the session only if everything succeeds. */
  completeOpen(passphrase: string): Promise<ActionResult> {
    return this.run("opening", async () => {
      const pending = this.pending;
      if (!pending) return fail("Choose a workspace file first.");
      const reject = (message: string): ActionResult => {
        pending.error = message;
        return fail(message);
      };
      let master: MasterKey;
      let decoded: ReturnType<typeof decodeDocument>;
      try {
        const header = parseHeader(pending.file.bytes, { minIterations: this.minIterations });
        master = await deriveMasterKey(passphrase, header.kdf);
        const plaintext = await decryptWorkspace(pending.file.bytes, master, { minIterations: this.minIterations });
        decoded = decodeDocument(plaintext, this.migrations);
      } catch (error) {
        if (error instanceof WorkspaceDecryptError) return reject(WRONG_PASSPHRASE_MESSAGE);
        if (error instanceof WorkspaceFormatError) return reject(FORMAT_MESSAGES[error.problem]);
        if (error instanceof NewerWorkspaceError) return reject(NEWER_VERSION_MESSAGE);
        if (error instanceof InvalidWorkspaceContentError) return reject(INVALID_CONTENT_MESSAGE);
        throw error;
      }
      const migrated = decoded.migrated;
      const doc = migrated
        ? appendAudit(decoded.document, "workspace.migrated", `Upgraded from data version ${decoded.fromVersion}.`, this.clock.now())
        : decoded.document;
      this.replaceSession({
        doc,
        master,
        revision: 1,
        savedRevision: migrated ? null : 1,
        save: { kind: "opened", fileName: pending.file.name },
        target: pending.file.target,
        receipt: pending.file.receipt,
        mustSaveToNewFile: migrated,
        migratedFrom: migrated ? decoded.fromVersion : null,
        lastDownload: null,
        undo: [],
      });
      return OK;
    });
  }

  cancelOpen(): void {
    if (this.busy === "opening") return;
    this.pending = null;
    this.emit();
  }

  /** Close the workspace (callers confirm first when there are unsaved changes). */
  closeWorkspace(): void {
    this.stopTimer();
    this.open = null;
    this.locked = null;
    this.pending = null;
    this.emit();
  }

  // ── passphrase change ──────────────────────────────────────────────────────

  changePassphrase(current: string, next: string, confirmation: string): Promise<ActionResult> {
    return this.run("changing-passphrase", async () => {
      const o = this.open;
      if (!o) return fail("No workspace is open.");
      if (next !== confirmation) return fail(PASSPHRASE_MISMATCH_MESSAGE);
      const assessment = assessPassphrase(next);
      if (!assessment.acceptable) return fail(assessment.problems.join(" "));
      const probe = await encryptWorkspace(encodeDocument(o.doc), o.master, { compress: false });
      try {
        const candidate = await deriveMasterKey(current, o.master.kdf);
        await decryptWorkspace(probe, candidate, { minIterations: 1 });
      } catch {
        return fail("Your current passphrase is not correct.");
      }
      o.master = await deriveMasterKey(next, newKdfParams(this.kdfIterations));
      o.doc = appendAudit(o.doc, "passphrase.changed", "Workspace passphrase changed.", this.clock.now());
      o.revision += 1;
      o.lastDownload = null;
      return OK;
    });
  }

  // ── lock ───────────────────────────────────────────────────────────────────

  lock(reason: LockReason = "manual"): Promise<ActionResult> {
    return this.run("locking", async () => {
      const o = this.open;
      if (!o) return OK;
      const blob = await encryptWorkspace(encodeDocument(o.doc), o.master);
      // A pending download check is dropped on lock (its in-memory copy is
      // plaintext-derived); the owner can download again after unlocking.
      this.locked = {
        blob,
        reason,
        error: null,
        context: {
          revision: o.revision,
          savedRevision: o.savedRevision,
          save: o.save,
          target: o.target,
          receipt: o.receipt,
          mustSaveToNewFile: o.mustSaveToNewFile,
          migratedFrom: o.migratedFrom,
        },
      };
      // Undo copies are plaintext documents: drop them on lock.
      o.undo = [];
      this.open = null;
      this.pending = null;
      this.stopTimer();
      return OK;
    });
  }

  unlock(passphrase: string): Promise<ActionResult> {
    return this.run("unlocking", async () => {
      const l = this.locked;
      if (!l) return fail("The workspace is not locked.");
      let master: MasterKey;
      let doc: WorkspaceDocument;
      try {
        master = await deriveMasterKey(passphrase, parseHeader(l.blob, { minIterations: 1 }).kdf);
        doc = decodeDocument(await decryptWorkspace(l.blob, master, { minIterations: 1 }), this.migrations).document;
      } catch {
        l.error = WRONG_UNLOCK_MESSAGE;
        return fail(WRONG_UNLOCK_MESSAGE);
      }
      this.replaceSession({ ...l.context, doc, master, lastDownload: null, undo: [] });
      return OK;
    });
  }

  // ── inactivity ─────────────────────────────────────────────────────────────

  /** Call on owner activity (keys, pointer, scroll). Cheap; safe to call often. */
  recordActivity(): void {
    if (!this.open) return;
    this.lastActivity = this.clock.now().getTime();
    if (this.timer === null) this.scheduleLockCheck();
  }

  private stopTimer(): void {
    if (this.timer !== null) this.clock.clearTimeout(this.timer);
    this.timer = null;
  }

  private scheduleLockCheck(): void {
    this.stopTimer();
    const o = this.open;
    if (!o) return;
    const limit = o.doc.settings.autoLockMinutes * 60_000;
    const remaining = Math.max(0, this.lastActivity + limit - this.clock.now().getTime());
    this.timer = this.clock.setTimeout(() => {
      this.timer = null;
      const current = this.open;
      if (!current) return;
      const idle = this.clock.now().getTime() - this.lastActivity;
      if (idle >= current.doc.settings.autoLockMinutes * 60_000) {
        if (this.busy) {
          // Never lock in the middle of a save or open; check again shortly.
          this.timer = this.clock.setTimeout(() => {
            this.timer = null;
            this.scheduleLockCheck();
          }, 1_000);
          return;
        }
        void this.lock("inactivity");
      } else {
        this.scheduleLockCheck();
      }
    }, remaining);
  }
}
