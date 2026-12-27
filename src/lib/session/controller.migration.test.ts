/**
 * Migration behaviour of the session (PRD §2.3: safe migration, preserve the
 * original). This file pretends the app is one data version ahead (3) and
 * opens a synthetic current-version (2) workspace through a test-only
 * migration, so the rule is tested independently of any real migration.
 * The real v1 → v2 migration is tested with the committed v1 fixture.
 */
import { describe, expect, it, vi } from "vitest";
import { FakeGateway, ManualClock } from "../../../tests/support/fake-gateway";
import { toBytes, utf8Decode, utf8Encode } from "../bytes";
import { decryptWithPassphrase, deriveMasterKey, encryptWorkspace, newKdfParams } from "../crypto/workspace-cipher";
import type { Migration } from "../workspace";
import { createWorkspaceDocument } from "../workspace";
import { SessionController } from "./controller";

vi.mock("../workspace/schema", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../workspace/schema")>();
  return { ...actual, CURRENT_SCHEMA_VERSION: 3 };
});

const PASS = "tulip canyon mortar velvet";
const FAST = 1_000;
const upgradeV2: Migration = (doc) => ({ ...doc, schemaVersion: 3 });

async function legacyWorkspaceFile(): Promise<Uint8Array<ArrayBuffer>> {
  const doc = { ...createWorkspaceDocument("Legacy household", new Date("2026-01-01T00:00:00Z")), schemaVersion: 2 };
  const master = await deriveMasterKey(PASS, newKdfParams(FAST));
  return encryptWorkspace(utf8Encode(JSON.stringify(doc)), master);
}

describe("opening a workspace written by an older data version", () => {
  it("upgrades it, records the upgrade, and requires saving to a NEW file", async () => {
    const gateway = new FakeGateway();
    const original = await legacyWorkspaceFile();
    gateway.files.set("legacy.hfw", { bytes: toBytes(original), lastModified: 1 });
    gateway.nextOpen = "legacy.hfw";
    const session = new SessionController({
      gateway,
      clock: new ManualClock(),
      kdfIterations: FAST,
      minIterations: FAST,
      migrations: { 2: upgradeV2 },
    });

    expect(await session.chooseFileToOpen()).toEqual({ ok: true });
    expect(await session.completeOpen(PASS)).toEqual({ ok: true });

    const opened = session.getSnapshot();
    if (opened.kind !== "open") throw new Error("expected open");
    expect(opened.migratedFrom).toBe(2);
    expect(opened.mustSaveToNewFile).toBe(true);
    expect(opened.dirty).toBe(true);
    expect(session.hasUnsavedChanges()).toBe(true);
    expect(opened.document.schemaVersion).toBe(3);
    expect(opened.document.audit.at(-1)).toMatchObject({ action: "workspace.migrated", detail: "Upgraded from data version 2." });

    // Save goes to a new file chosen by the owner, never over the original.
    gateway.nextSavePick = "legacy-upgraded.hfw";
    expect(await session.save()).toEqual({ ok: true });
    expect(toBytes(gateway.files.get("legacy.hfw")?.bytes ?? new Uint8Array())).toEqual(original);

    const saved = session.getSnapshot();
    if (saved.kind !== "open") throw new Error("expected open");
    expect(saved).toMatchObject({ fileName: "legacy-upgraded.hfw", mustSaveToNewFile: false, migratedFrom: null, dirty: false });

    const file = gateway.files.get("legacy-upgraded.hfw");
    if (!file) throw new Error("missing upgraded file");
    const { plaintext } = await decryptWithPassphrase(file.bytes, PASS, { minIterations: FAST });
    expect(JSON.parse(utf8Decode(plaintext))).toMatchObject({ schemaVersion: 3, household: { nickname: "Legacy household" } });

    // Further saves are one click to the new file.
    session.renameHousehold("Renamed household");
    expect(await session.save()).toEqual({ ok: true });
    expect(toBytes(gateway.files.get("legacy.hfw")?.bytes ?? new Uint8Array())).toEqual(original);
  });

  it("explains when no upgrade path exists", async () => {
    const gateway = new FakeGateway();
    gateway.nextOpen = { name: "legacy.hfw", bytes: await legacyWorkspaceFile() };
    const session = new SessionController({ gateway, clock: new ManualClock(), kdfIterations: FAST, minIterations: FAST, migrations: {} });
    await session.chooseFileToOpen();
    const result = await session.completeOpen(PASS);
    expect(result.ok).toBe(false);
    expect(session.getSnapshot().kind).toBe("no-workspace");
  });
});
