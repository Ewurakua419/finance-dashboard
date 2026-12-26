/**
 * Creating, updating and (de)serialising workspace documents.
 * All functions are pure: they return a new document and never mutate input.
 */
import { type Bytes, utf8Decode, utf8Encode } from "../bytes";
import { newId } from "../ids";
import { REPORTING_CURRENCY } from "../money";
import { RELEASE } from "../release";
import { migrateToCurrent, type Migration, MIGRATIONS } from "./migrate";
import {
  AUTO_LOCK_DEFAULT_MINUTES,
  CURRENT_SCHEMA_VERSION,
  NICKNAME_MAX_LENGTH,
  WORKSPACE_SCHEMA,
  type AuditAction,
  type WorkspaceDocument,
} from "./schema";
import { InvalidWorkspaceContentError, text, validateWorkspaceDocument } from "./validate";

export const DEFAULT_HOUSEHOLD_NICKNAME = "My household";

export function nowIso(now: Date = new Date()): string {
  return now.toISOString();
}

/** Validate and tidy a nickname typed by the owner. Throws with a plain message. */
export function cleanNickname(input: string): string {
  const collapsed = input.normalize("NFC").replace(/\s+/g, " ").trim();
  try {
    return text(collapsed, "nickname", NICKNAME_MAX_LENGTH);
  } catch {
    throw new InvalidWorkspaceContentError(
      "nickname",
      collapsed.length === 0 ? "enter a name" : `use ${NICKNAME_MAX_LENGTH} characters or fewer, without special control characters`,
    );
  }
}

export function appendAudit(doc: WorkspaceDocument, action: AuditAction, detail: string, now: Date = new Date()): WorkspaceDocument {
  return { ...doc, audit: [...doc.audit, { id: newId("audit"), at: nowIso(now), action, detail }] };
}

export function createWorkspaceDocument(nickname: string = DEFAULT_HOUSEHOLD_NICKNAME, now: Date = new Date()): WorkspaceDocument {
  const at = nowIso(now);
  const doc: WorkspaceDocument = {
    schema: WORKSPACE_SCHEMA,
    schemaVersion: CURRENT_SCHEMA_VERSION,
    createdAt: at,
    savedAt: null,
    saveCount: 0,
    appVersion: RELEASE.version,
    household: { id: newId("household"), nickname: cleanNickname(nickname), reportingCurrency: REPORTING_CURRENCY, createdAt: at },
    persons: [],
    settings: { autoLockMinutes: AUTO_LOCK_DEFAULT_MINUTES },
    audit: [],
  };
  return appendAudit(doc, "workspace.created", "New empty workspace created.", now);
}

export function renameHousehold(doc: WorkspaceDocument, nickname: string, now: Date = new Date()): WorkspaceDocument {
  const cleaned = cleanNickname(nickname);
  if (cleaned === doc.household.nickname) return doc;
  return appendAudit({ ...doc, household: { ...doc.household, nickname: cleaned } }, "household.updated", "Household name changed.", now);
}

export function setAutoLockMinutes(doc: WorkspaceDocument, minutes: number, now: Date = new Date()): WorkspaceDocument {
  const next = validateWorkspaceDocument({ ...doc, settings: { ...doc.settings, autoLockMinutes: minutes } });
  if (next.settings.autoLockMinutes === doc.settings.autoLockMinutes) return doc;
  return appendAudit(next, "settings.changed", `Auto-lock set to ${minutes} minutes.`, now);
}

/** The document as it will be stored by a successful save. */
export function markSaved(doc: WorkspaceDocument, action: "workspace.saved" | "workspace.copy-saved", now: Date = new Date()): WorkspaceDocument {
  const detail = action === "workspace.saved" ? "Saved to the workspace file." : "Saved a copy to another file.";
  return appendAudit({ ...doc, savedAt: nowIso(now), saveCount: doc.saveCount + 1, appVersion: RELEASE.version }, action, detail, now);
}

export function encodeDocument(doc: WorkspaceDocument): Bytes {
  return utf8Encode(JSON.stringify(validateWorkspaceDocument(doc)));
}

export interface DecodedDocument {
  readonly document: WorkspaceDocument;
  readonly fromVersion: number;
  readonly migrated: boolean;
}

/** Parse, migrate and validate decrypted bytes. Throws plain errors on any problem. */
export function decodeDocument(
  bytes: Uint8Array,
  migrations: Readonly<Record<number, Migration>> = MIGRATIONS,
): DecodedDocument {
  let raw: unknown;
  try {
    raw = JSON.parse(utf8Decode(bytes));
  } catch {
    throw new InvalidWorkspaceContentError("workspace", "the contents are not readable data");
  }
  const result = migrateToCurrent(raw, migrations);
  return { document: validateWorkspaceDocument(result.document), fromVersion: result.fromVersion, migrated: result.migrated };
}
