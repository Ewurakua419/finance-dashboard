/**
 * Schema migrations (PRD §2.3: versioned schema, safe migration, preserve the
 * original). Each migration turns version N into N+1 and must be pure and
 * tested with a synthetic fixture of version N. The original file is never
 * overwritten: after a migration the session requires "save as a new file".
 */
import { CURRENT_SCHEMA_VERSION, WORKSPACE_SCHEMA } from "./schema";
import { InvalidWorkspaceContentError } from "./validate";

export type Migration = (document: Record<string, unknown>) => Record<string, unknown>;

/** Registry keyed by the version a migration upgrades FROM. Empty until version 2 exists. */
export const MIGRATIONS: Readonly<Record<number, Migration>> = {};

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
