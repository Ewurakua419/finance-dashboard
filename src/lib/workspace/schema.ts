/**
 * Workspace document, schema version 1 (PRD Appendix A: household, persons;
 * settings and audit trail). Later phases add collections (accounts,
 * statements, transactions…) through numbered migrations, never by silently
 * changing version 1.
 */
import type { LocalDate } from "../dates";
import type { Id } from "../ids";
import type { CurrencyCode } from "../money";

export const WORKSPACE_SCHEMA = "household-finance/workspace";
export const CURRENT_SCHEMA_VERSION = 1;

export const AUTO_LOCK_DEFAULT_MINUTES = 10;
export const AUTO_LOCK_MIN_MINUTES = 1;
export const AUTO_LOCK_MAX_MINUTES = 120;
export const NICKNAME_MAX_LENGTH = 80;
export const AUDIT_DETAIL_MAX_LENGTH = 500;
export const MAX_PERSONS = 1_000;
export const MAX_AUDIT_ENTRIES = 1_000_000;

/** ISO-8601 UTC instant, e.g. "2026-12-26T15:42:07.123Z". */
export type IsoInstant = string;

export interface Household {
  readonly id: Id<"household">;
  readonly nickname: string;
  readonly reportingCurrency: CurrencyCode;
  readonly createdAt: IsoInstant;
}

export type PersonRole = "adult" | "dependent" | "beneficiary";
export const PERSON_ROLES: readonly PersonRole[] = ["adult", "dependent", "beneficiary"];

export interface Person {
  readonly id: Id<"person">;
  readonly nickname: string;
  readonly role: PersonRole;
  /** Inside the consolidated household boundary (PRD §2.2). */
  readonly inHousehold: boolean;
  readonly activeFrom: LocalDate | null;
  readonly activeTo: LocalDate | null;
}

export interface WorkspaceSettings {
  readonly autoLockMinutes: number;
}

export type AuditAction =
  | "workspace.created"
  | "workspace.opened"
  | "workspace.saved"
  | "workspace.copy-saved"
  | "workspace.migrated"
  | "passphrase.changed"
  | "household.updated"
  | "settings.changed";

export const AUDIT_ACTIONS: readonly AuditAction[] = [
  "workspace.created",
  "workspace.opened",
  "workspace.saved",
  "workspace.copy-saved",
  "workspace.migrated",
  "passphrase.changed",
  "household.updated",
  "settings.changed",
];

/** Audit entries never contain passphrases, file paths or financial values. */
export interface AuditEntry {
  readonly id: Id<"audit">;
  readonly at: IsoInstant;
  readonly action: AuditAction;
  readonly detail: string;
}

export interface WorkspaceDocument {
  readonly schema: typeof WORKSPACE_SCHEMA;
  readonly schemaVersion: typeof CURRENT_SCHEMA_VERSION;
  readonly createdAt: IsoInstant;
  /** When the document was last successfully written to a file, or null if never. */
  readonly savedAt: IsoInstant | null;
  readonly saveCount: number;
  /** App version that last wrote the document. */
  readonly appVersion: string;
  readonly household: Household;
  readonly persons: readonly Person[];
  readonly settings: WorkspaceSettings;
  readonly audit: readonly AuditEntry[];
}
