/** Data version 11: the light or dark display setting and the v10 → v11 upgrade. SYNTHETIC data only. */
import { describe, expect, it } from "vitest";
import { DISPLAY_MODES, InvalidWorkspaceContentError, createWorkspaceDocument, migrateToCurrent, migrateV10ToV11, setDisplayMode, validateWorkspaceDocument, type DisplayMode } from "./index";

const NOW = new Date("2027-01-01T12:00:00Z");
const fresh = () => createWorkspaceDocument("SYNTHETIC", NOW);
const raw = () => JSON.parse(JSON.stringify(fresh())) as Record<string, unknown> & { settings: Record<string, unknown> };

describe("display setting", () => {
  it("starts by matching the computer", () => {
    expect(fresh().settings.display).toBe("system");
  });

  it.each(DISPLAY_MODES)("keeps %s", (mode) => {
    const doc = setDisplayMode(setDisplayMode(fresh(), mode === "dark" ? "light" : "dark", NOW), mode, NOW);
    expect(doc.settings.display).toBe(mode);
    expect(validateWorkspaceDocument(JSON.parse(JSON.stringify(doc)))).toEqual(doc);
    expect(doc.audit.at(-1)).toMatchObject({ action: "settings.changed" });
  });

  it("changes nothing when it is already set", () => {
    const doc = fresh();
    expect(setDisplayMode(doc, "system", NOW)).toBe(doc);
  });

  it("refuses anything else", () => {
    expect(() => setDisplayMode(fresh(), "sepia" as DisplayMode, NOW)).toThrow(InvalidWorkspaceContentError);
    for (const display of ["sepia", 1, undefined]) {
      const doc = raw();
      doc.settings.display = display;
      expect(() => validateWorkspaceDocument(doc)).toThrow(/settings/);
    }
  });
});

describe("migrating version 10 to version 11", () => {
  it("matches the computer and keeps the other settings", () => {
    const old = raw();
    old.schemaVersion = 10;
    delete old.settings.display;
    const result = migrateToCurrent(old);
    expect(result).toMatchObject({ fromVersion: 10, migrated: true });
    expect(validateWorkspaceDocument(result.document).settings).toEqual({ autoLockMinutes: 10, importMode: "automatic", display: "system" });
  });

  it("leaves damaged settings for the validator to refuse", () => {
    expect(migrateV10ToV11({ schemaVersion: 10, settings: null })).toEqual({ schemaVersion: 11, settings: null });
    expect(() => validateWorkspaceDocument({ ...raw(), settings: null })).toThrow(InvalidWorkspaceContentError);
  });
});
