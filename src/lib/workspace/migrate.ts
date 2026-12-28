/**
 * Schema migrations (PRD §2.3: versioned schema, safe migration, preserve the
 * original). Each migration turns version N into N+1 and must be pure and
 * tested with a synthetic fixture of version N. The original file is never
 * overwritten: after a migration the session requires "save as a new file".
 */
import { randomBytes, toHex } from "../bytes";
import { CURRENT_SCHEMA_VERSION, WORKSPACE_SCHEMA } from "./schema";
import { InvalidWorkspaceContentError } from "./validate";

export type Migration = (document: Record<string, unknown>) => Record<string, unknown>;

/** A fresh random key for account-number fingerprints (32 bytes, hex). */
export function newAccountKey(): string {
  return toHex(randomBytes(32));
}

/**
 * Version 1 → 2 (Phase 2): adds the empty accounts, statements, transactions
 * and CSV layout lists, the import-mode setting (automatic, the PRD default)
 * and a new account-fingerprint key. Nothing existing is changed or removed.
 */
export function migrateV1ToV2(document: Record<string, unknown>): Record<string, unknown> {
  const settings = document.settings;
  return {
    ...document,
    schemaVersion: 2,
    settings: typeof settings === "object" && settings !== null ? { ...settings, importMode: "automatic" } : settings,
    accountKey: newAccountKey(),
    accounts: [],
    statements: [],
    transactions: [],
    csvLayouts: [],
  };
}

const records = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);
const withFields = (value: unknown, fields: Record<string, unknown>): unknown =>
  typeof value === "object" && value !== null && !Array.isArray(value) ? { ...value, ...fields } : value;

/**
 * Version 2 → 3 (Phase 3, PDF statements): every account gets an empty list
 * of remembered identities; every existing (CSV) statement gets "no identity
 * recorded, no summary fields, not a PDF, no expected repayment"; and an empty
 * saved-PDF-layout list is added. Existing values are never changed. A
 * non-list (invalid) value is left for validation to reject.
 */
export function migrateV2ToV3(document: Record<string, unknown>): Record<string, unknown> {
  const accounts = Array.isArray(document.accounts) ? records(document.accounts).map((a) => withFields(a, { identityAliases: [] })) : document.accounts;
  const statements = Array.isArray(document.statements)
    ? records(document.statements).map((s) => withFields(s, { identity: null, fields: [], pdf: null, expectedRepayment: null }))
    : document.statements;
  return { ...document, schemaVersion: 3, accounts, statements, pdfLayouts: [] };
}

/**
 * Version 3 → 4 (Phase 4, reconciliation): every transaction gets "no
 * treatment chosen by the owner" (worked out automatically), and empty lists
 * of matched links, dismissed suggestions and exchange rates are added.
 * Matching then runs on the next change, never silently during the upgrade.
 */
export function migrateV3ToV4(document: Record<string, unknown>): Record<string, unknown> {
  const transactions = Array.isArray(document.transactions) ? records(document.transactions).map((t) => withFields(t, { treatment: null })) : document.transactions;
  return { ...document, schemaVersion: 4, transactions, links: [], dismissedMatches: [], fxRates: [] };
}

/** Registry keyed by the version a migration upgrades FROM. */
export const MIGRATIONS: Readonly<Record<number, Migration>> = { 1: migrateV1ToV2, 2: migrateV2ToV3, 3: migrateV3ToV4 };

export class NewerWorkspaceError extends Error {
  constructor(readonly version: number) {
    super(`This workspace was saved by a newer version of the app (data version ${version}).`);
    this.name = "NewerWorkspaceError";
  }
}

export interface MigrationResult {
  readonly document: Record<string, unknown>;
  /** Version the file was written in. */
  readonly fromVersion: number;
  readonly migrated: boolean;
}

export function migrateToCurrent(
  raw: unknown,
  migrations: Readonly<Record<number, Migration>> = MIGRATIONS,
  currentVersion: number = CURRENT_SCHEMA_VERSION,
): MigrationResult {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    throw new InvalidWorkspaceContentError("workspace", "expected an object");
  }
  let document = raw as Record<string, unknown>;
  if (document.schema !== WORKSPACE_SCHEMA) {
    throw new InvalidWorkspaceContentError("workspace.schema", "not a Household Finance workspace");
  }
  const fromVersion = document.schemaVersion;
  if (typeof fromVersion !== "number" || !Number.isInteger(fromVersion) || fromVersion < 1) {
    throw new InvalidWorkspaceContentError("workspace.schemaVersion", "missing or invalid");
  }
  if (fromVersion > currentVersion) throw new NewerWorkspaceError(fromVersion);

  for (let version = fromVersion; version < currentVersion; version++) {
    const step = migrations[version];
    if (!step) {
      throw new InvalidWorkspaceContentError("workspace.schemaVersion", `no upgrade available from version ${version}`);
    }
    document = step(structuredClone(document));
    if (document.schemaVersion !== version + 1) {
      throw new InvalidWorkspaceContentError("workspace.schemaVersion", `upgrade from ${version} did not produce ${version + 1}`);
    }
  }
  return { document, fromVersion, migrated: fromVersion !== currentVersion };
}
