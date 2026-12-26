/**
 * Strict validation of a decrypted workspace document (OWASP A08:2025).
 *
 * Decryption proves the file was written by someone with the passphrase, not
 * that its contents are well-formed. Every field is checked and copied into a
 * fresh object, so unexpected keys (including "__proto__") are rejected and
 * never carried along.
 */
import { isLocalDate, type LocalDate } from "../dates";
import { isId, type Id, type IdKind } from "../ids";
import { isCurrencyCode } from "../money";
import {
  AUDIT_ACTIONS,
  AUDIT_DETAIL_MAX_LENGTH,
  AUTO_LOCK_MAX_MINUTES,
  AUTO_LOCK_MIN_MINUTES,
  CURRENT_SCHEMA_VERSION,
  MAX_AUDIT_ENTRIES,
  MAX_PERSONS,
  NICKNAME_MAX_LENGTH,
  PERSON_ROLES,
  WORKSPACE_SCHEMA,
  type AuditAction,
  type AuditEntry,
  type Household,
  type IsoInstant,
  type Person,
  type PersonRole,
  type WorkspaceDocument,
  type WorkspaceSettings,
} from "./schema";

export class InvalidWorkspaceContentError extends Error {
  constructor(readonly path: string, reason: string) {
    super(`Workspace content is not valid at ${path}: ${reason}`);
    this.name = "InvalidWorkspaceContentError";
  }
}

type Obj = Record<string, unknown>;

function fail(path: string, reason: string): never {
  throw new InvalidWorkspaceContentError(path, reason);
}

function object(value: unknown, path: string, keys: readonly string[]): Obj {
  if (typeof value !== "object" || value === null || Array.isArray(value)) fail(path, "expected an object");
  const obj = value as Obj;
  for (const key of Object.keys(obj)) {
    if (!keys.includes(key)) fail(`${path}.${key}`, "unexpected field");
  }
  for (const key of keys) {
    if (!Object.prototype.hasOwnProperty.call(obj, key)) fail(`${path}.${key}`, "missing field");
  }
  return obj;
}

function array(value: unknown, path: string, max: number): unknown[] {
  if (!Array.isArray(value)) fail(path, "expected a list");
  if (value.length > max) fail(path, `more than ${max} entries`);
  return value;
}

 
const CONTROL_CHARS = /[\u0000-\u001f\u007f]/;

/** Plain text: no control characters, length-limited, trimmed. */
export function text(value: unknown, path: string, max: number, allowEmpty = false): string {
  if (typeof value !== "string") fail(path, "expected text");
  if (CONTROL_CHARS.test(value)) fail(path, "contains control characters");
  if (value !== value.trim()) fail(path, "has leading or trailing spaces");
  if (!allowEmpty && value.length === 0) fail(path, "must not be empty");
  if ([...value].length > max) fail(path, `longer than ${max} characters`);
  return value;
}

const ISO_INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?Z$/;

export function instant(value: unknown, path: string): IsoInstant {
  if (typeof value !== "string" || !ISO_INSTANT.test(value) || Number.isNaN(Date.parse(value))) {
    fail(path, "expected an ISO-8601 UTC timestamp");
  }
  return value;
}

function id<K extends IdKind>(kind: K, value: unknown, path: string): Id<K> {
  if (!isId(kind, value)) fail(path, `expected a ${kind} identifier`);
  return value;
}

function integer(value: unknown, path: string, min: number, max: number): number {
  if (typeof value !== "number" || !Number.isInteger(value) || value < min || value > max) {
    fail(path, `expected a whole number from ${min} to ${max}`);
  }
  return value;
}

function bool(value: unknown, path: string): boolean {
  if (typeof value !== "boolean") fail(path, "expected true or false");
  return value;
}

function optionalDate(value: unknown, path: string): LocalDate | null {
  if (value === null) return null;
  if (!isLocalDate(value)) fail(path, "expected a YYYY-MM-DD date or null");
  return value;
}

function oneOf<T extends string>(value: unknown, path: string, allowed: readonly T[]): T {
  if (typeof value !== "string" || !(allowed as readonly string[]).includes(value)) {
    fail(path, `expected one of ${allowed.join(", ")}`);
  }
  return value as T;
}

function household(value: unknown, path: string): Household {
  const o = object(value, path, ["id", "nickname", "reportingCurrency", "createdAt"]);
  if (typeof o.reportingCurrency !== "string" || !isCurrencyCode(o.reportingCurrency)) {
    fail(`${path}.reportingCurrency`, "expected an ISO currency code");
  }
  return {
    id: id("household", o.id, `${path}.id`),
    nickname: text(o.nickname, `${path}.nickname`, NICKNAME_MAX_LENGTH),
    reportingCurrency: o.reportingCurrency,
    createdAt: instant(o.createdAt, `${path}.createdAt`),
  };
}

function person(value: unknown, path: string): Person {
  const o = object(value, path, ["id", "nickname", "role", "inHousehold", "activeFrom", "activeTo"]);
  const activeFrom = optionalDate(o.activeFrom, `${path}.activeFrom`);
  const activeTo = optionalDate(o.activeTo, `${path}.activeTo`);
  if (activeFrom && activeTo && activeTo < activeFrom) fail(`${path}.activeTo`, "is before activeFrom");
  return {
    id: id("person", o.id, `${path}.id`),
    nickname: text(o.nickname, `${path}.nickname`, NICKNAME_MAX_LENGTH),
    role: oneOf<PersonRole>(o.role, `${path}.role`, PERSON_ROLES),
    inHousehold: bool(o.inHousehold, `${path}.inHousehold`),
    activeFrom,
    activeTo,
  };
}

function settings(value: unknown, path: string): WorkspaceSettings {
  const o = object(value, path, ["autoLockMinutes"]);
  return { autoLockMinutes: integer(o.autoLockMinutes, `${path}.autoLockMinutes`, AUTO_LOCK_MIN_MINUTES, AUTO_LOCK_MAX_MINUTES) };
}

function auditEntry(value: unknown, path: string): AuditEntry {
  const o = object(value, path, ["id", "at", "action", "detail"]);
  return {
    id: id("audit", o.id, `${path}.id`),
    at: instant(o.at, `${path}.at`),
    action: oneOf<AuditAction>(o.action, `${path}.action`, AUDIT_ACTIONS),
    detail: text(o.detail, `${path}.detail`, AUDIT_DETAIL_MAX_LENGTH, true),
  };
}

function unique<T extends { id: string }>(items: readonly T[], path: string): void {
  const seen = new Set<string>();
  for (const [index, item] of items.entries()) {
    if (seen.has(item.id)) fail(`${path}[${index}].id`, "duplicate identifier");
    seen.add(item.id);
  }
}

export function validateWorkspaceDocument(value: unknown): WorkspaceDocument {
  const o = object(value, "workspace", [
    "schema",
    "schemaVersion",
    "createdAt",
    "savedAt",
    "saveCount",
    "appVersion",
    "household",
    "persons",
    "settings",
    "audit",
  ]);
  if (o.schema !== WORKSPACE_SCHEMA) fail("workspace.schema", "not a Household Finance workspace");
  if (o.schemaVersion !== CURRENT_SCHEMA_VERSION) fail("workspace.schemaVersion", `expected ${CURRENT_SCHEMA_VERSION}`);
  const persons = array(o.persons, "workspace.persons", MAX_PERSONS).map((p, i) => person(p, `workspace.persons[${i}]`));
  const audit = array(o.audit, "workspace.audit", MAX_AUDIT_ENTRIES).map((a, i) => auditEntry(a, `workspace.audit[${i}]`));
  unique(persons, "workspace.persons");
  unique(audit, "workspace.audit");
  return {
    schema: WORKSPACE_SCHEMA,
    schemaVersion: CURRENT_SCHEMA_VERSION,
    createdAt: instant(o.createdAt, "workspace.createdAt"),
    savedAt: o.savedAt === null ? null : instant(o.savedAt, "workspace.savedAt"),
    saveCount: integer(o.saveCount, "workspace.saveCount", 0, Number.MAX_SAFE_INTEGER),
    appVersion: text(o.appVersion, "workspace.appVersion", 40),
    household: household(o.household, "workspace.household"),
    persons,
    settings: settings(o.settings, "workspace.settings"),
    audit,
  };
}
