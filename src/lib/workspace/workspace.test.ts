import { describe, expect, it } from "vitest";
import { utf8Encode } from "../bytes";
import { newId } from "../ids";
import {
  AUTO_LOCK_DEFAULT_MINUTES,
  CURRENT_SCHEMA_VERSION,
  DEFAULT_HOUSEHOLD_NICKNAME,
  InvalidWorkspaceContentError,
  NewerWorkspaceError,
  cleanNickname,
  createWorkspaceDocument,
  decodeDocument,
  encodeDocument,
  markSaved,
  migrateToCurrent,
  renameHousehold,
  setAutoLockMinutes,
  validateWorkspaceDocument,
  type WorkspaceDocument,
} from "./index";

const NOW = new Date("2026-12-26T15:00:00.000Z");
const fresh = () => createWorkspaceDocument("Test household", NOW);
const clone = (doc: WorkspaceDocument) => JSON.parse(JSON.stringify(doc)) as Record<string, unknown>;

describe("new workspace (I-1: genuinely empty)", () => {
  it("contains no financial records, people or example data", () => {
    const doc = fresh();
    expect(doc.persons).toEqual([]);
    expect(doc.household.reportingCurrency).toBe("GBP");
    expect(doc.savedAt).toBeNull();
    expect(doc.saveCount).toBe(0);
    expect(doc.settings.autoLockMinutes).toBe(AUTO_LOCK_DEFAULT_MINUTES);
    expect(AUTO_LOCK_DEFAULT_MINUTES).toBe(10);
    expect(doc.audit.map((a) => a.action)).toEqual(["workspace.created"]);
    expect(createWorkspaceDocument().household.nickname).toBe(DEFAULT_HOUSEHOLD_NICKNAME);
  });

  it("gives every workspace its own stable household ID", () => {
    expect(fresh().household.id).not.toBe(fresh().household.id);
    expect(fresh().household.id).toMatch(/^hh_/);
  });
});

describe("edits are pure and audited", () => {
  it("renames the household and records it without mutating the original", () => {
    const doc = fresh();
    const renamed = renameHousehold(doc, "  The   Example   Family ", NOW);
    expect(renamed.household.nickname).toBe("The Example Family");
    expect(doc.household.nickname).toBe("Test household");
    expect(renamed.audit.at(-1)?.action).toBe("household.updated");
    expect(renameHousehold(renamed, "The Example Family", NOW)).toBe(renamed);
  });

  it("validates nicknames with plain messages", () => {
    expect(() => cleanNickname("   ")).toThrow(/enter a name/);
    expect(() => cleanNickname("x".repeat(81))).toThrow(/80 characters/);
    expect(() => cleanNickname("bad\u0007name")).toThrow(InvalidWorkspaceContentError);
    expect(cleanNickname("Ama’s home")).toBe("Ama’s home");
  });

  it("sets auto-lock minutes within 1–120 only", () => {
    const doc = setAutoLockMinutes(fresh(), 5, NOW);
    expect(doc.settings.autoLockMinutes).toBe(5);
    expect(doc.audit.at(-1)?.detail).toBe("Auto-lock set to 5 minutes.");
    expect(setAutoLockMinutes(doc, 5, NOW)).toBe(doc);
    for (const bad of [0, 121, 2.5, Number.NaN]) {
      expect(() => setAutoLockMinutes(doc, bad, NOW)).toThrow(InvalidWorkspaceContentError);
    }
  });

  it("marks a save with time, count, version and audit entry", () => {
    const saved = markSaved(fresh(), "workspace.saved", new Date("2026-12-26T16:00:00.000Z"));
    expect(saved.savedAt).toBe("2026-12-26T16:00:00.000Z");
    expect(saved.saveCount).toBe(1);
    expect(saved.audit.at(-1)?.action).toBe("workspace.saved");
    expect(markSaved(saved, "workspace.copy-saved").audit.at(-1)?.action).toBe("workspace.copy-saved");
  });

  it("never writes passphrases, paths or amounts into the audit trail", () => {
    const doc = markSaved(setAutoLockMinutes(renameHousehold(fresh(), "Renamed"), 15), "workspace.saved");
    const audit = JSON.stringify(doc.audit);
    expect(audit).not.toMatch(/[A-Za-z]:\\|\/Users\/|\.hfw|£|passphrase:/i);
  });
});

describe("encode / decode", () => {
  it("round-trips exactly", () => {
    const doc = markSaved(renameHousehold(fresh(), "Round trip", NOW), "workspace.saved", NOW);
    const decoded = decodeDocument(encodeDocument(doc));
    expect(decoded.document).toEqual(doc);
    expect(decoded.migrated).toBe(false);
    expect(decoded.fromVersion).toBe(CURRENT_SCHEMA_VERSION);
  });

  it("rejects non-JSON, invalid UTF-8 and other schemas", () => {
    expect(() => decodeDocument(utf8Encode("not json"))).toThrow(InvalidWorkspaceContentError);
    expect(() => decodeDocument(new Uint8Array([0xff, 0xfe, 0x00]))).toThrow(InvalidWorkspaceContentError);
    expect(() => decodeDocument(utf8Encode(JSON.stringify({ schema: "other", schemaVersion: 1 })))).toThrow(
      InvalidWorkspaceContentError,
    );
    expect(() => decodeDocument(utf8Encode("[]"))).toThrow(InvalidWorkspaceContentError);
  });
});

describe("strict validation of decrypted content (OWASP A08)", () => {
  const cases: Array<[string, (d: Record<string, unknown>) => void]> = [
    ["unexpected top-level field", (d) => (d.extra = 1)],
    ["prototype-pollution key", (d) => Object.defineProperty(d, "__proto__", { value: { polluted: true }, enumerable: true })],
    ["missing field", (d) => delete d.settings],
    ["wrong schema version", (d) => (d.schemaVersion = 99)],
    ["bad timestamp", (d) => (d.createdAt = "26/12/2026")],
    ["negative save count", (d) => (d.saveCount = -1)],
    ["bad household id", (d) => ((d.household as Record<string, unknown>).id = "acct_x")],
    ["bad currency", (d) => ((d.household as Record<string, unknown>).reportingCurrency = "XXX")],
    ["control characters in name", (d) => ((d.household as Record<string, unknown>).nickname = "a\nb")],
    ["auto-lock out of range", (d) => ((d.settings as Record<string, unknown>).autoLockMinutes = 0)],
    ["unknown audit action", (d) => (((d.audit as Array<Record<string, unknown>>)[0] ?? {}).action = "money.sent")],
    ["persons not a list", (d) => (d.persons = {})],
  ];
  for (const [name, mutate] of cases) {
    it(`rejects: ${name}`, () => {
      const raw = clone(fresh());
      mutate(raw);
      expect(() => validateWorkspaceDocument(raw)).toThrow(InvalidWorkspaceContentError);
    });
  }

  it("validates persons, including dates and duplicate IDs", () => {
    const person = { id: newId("person"), nickname: "Adult A", role: "adult", inHousehold: true, activeFrom: "2020-01-01", activeTo: null };
    const ok = { ...clone(fresh()), persons: [person] };
    expect(validateWorkspaceDocument(ok).persons).toHaveLength(1);
    expect(() => validateWorkspaceDocument({ ...ok, persons: [person, person] })).toThrow(/duplicate/);
    expect(() => validateWorkspaceDocument({ ...ok, persons: [{ ...person, role: "boss" }] })).toThrow(InvalidWorkspaceContentError);
    expect(() => validateWorkspaceDocument({ ...ok, persons: [{ ...person, activeTo: "2019-01-01" }] })).toThrow(/before activeFrom/);
    expect(() => validateWorkspaceDocument({ ...ok, persons: [{ ...person, activeFrom: "2020-02-30" }] })).toThrow(InvalidWorkspaceContentError);
  });

  it("returns a fresh object, not the input", () => {
    const raw = clone(fresh());
    const validated = validateWorkspaceDocument(raw);
    expect(validated).not.toBe(raw);
    expect(validated).toEqual(raw);
  });
});

describe("migrations (PRD §2.3)", () => {
  /** A genuine data-version-1 document: the Phase 1 fields only. */
  const v1 = () => {
    const doc = clone(fresh()) as Record<string, unknown>;
    for (const key of ["accountKey", "accounts", "statements", "transactions", "csvLayouts"]) delete doc[key];
    doc.settings = { autoLockMinutes: 10 };
    doc.schemaVersion = 1;
    return doc;
  };

  it("upgrades a real version-1 workspace to the current version without changing existing data", () => {
    const original = v1();
    const result = migrateToCurrent(original);
    expect(result).toMatchObject({ fromVersion: 1, migrated: true });
    const upgraded = validateWorkspaceDocument(result.document);
    expect(upgraded.schemaVersion).toBe(CURRENT_SCHEMA_VERSION);
    expect(upgraded.settings).toEqual({ autoLockMinutes: 10, importMode: "automatic", display: "system" });
    expect(upgraded.pdfLayouts).toEqual([]);
    expect(upgraded.accounts).toEqual([]);
    expect(upgraded.statements).toEqual([]);
    expect(upgraded.transactions).toEqual([]);
    expect(upgraded.csvLayouts).toEqual([]);
    expect(upgraded.accountKey).toMatch(/^[0-9a-f]{64}$/);
    expect(upgraded.household).toEqual(original.household);
    expect(upgraded.audit).toEqual(original.audit);
  });

  it("gives every upgraded workspace its own fingerprint key", () => {
    const a = migrateToCurrent(v1()).document.accountKey;
    const b = migrateToCurrent(v1()).document.accountKey;
    expect(a).not.toBe(b);
  });

  it("upgrades step by step through a registry and reports the original version", () => {
    const registry = {
      1: (d: Record<string, unknown>) => ({ ...d, schemaVersion: 2, accounts: [] }),
      2: (d: Record<string, unknown>) => ({ ...d, schemaVersion: 3, statements: [] }),
    };
    const result = migrateToCurrent(v1(), registry, 3);
    expect(result.fromVersion).toBe(1);
    expect(result.migrated).toBe(true);
    expect(result.document).toMatchObject({ schemaVersion: 3, accounts: [], statements: [] });
  });

  it("does not mutate the input during migration", () => {
    const input = v1();
    migrateToCurrent(input, { 1: (d) => ({ ...d, schemaVersion: 2 }) }, 2);
    expect(input.schemaVersion).toBe(1);
  });

  it("refuses data from a newer version with a specific error", () => {
    expect(() => migrateToCurrent({ ...v1(), schemaVersion: CURRENT_SCHEMA_VERSION + 1 })).toThrow(NewerWorkspaceError);
  });

  it("refuses a gap in the migration chain or a faulty step", () => {
    expect(() => migrateToCurrent(v1(), {}, 2)).toThrow(/no upgrade available/);
    expect(() => migrateToCurrent(v1(), { 1: (d) => ({ ...d }) }, 2)).toThrow(/did not produce 2/);
  });

  it("refuses missing or invalid version numbers", () => {
    for (const bad of [undefined, 0, 1.5, "1"]) {
      expect(() => migrateToCurrent({ ...v1(), schemaVersion: bad })).toThrow(InvalidWorkspaceContentError);
    }
    expect(() => migrateToCurrent(null)).toThrow(InvalidWorkspaceContentError);
  });

  it("current version needs no migration", () => {
    expect(migrateToCurrent(clone(fresh())).migrated).toBe(false);
  });
});
