import { describe, expect, it, vi } from "vitest";
import { FakeGateway, ManualClock } from "../../../tests/support/fake-gateway";
import { toBytes, utf8Decode, utf8Encode } from "../bytes";
import { decryptWithPassphrase, deriveMasterKey, encryptWorkspace, newKdfParams } from "../crypto/workspace-cipher";
import { ChangeError, addPerson } from "../ledger";
import { CURRENT_SCHEMA_VERSION, createWorkspaceDocument, encodeDocument, renameHousehold } from "../workspace";
import { SessionController, type SessionSnapshot } from "./controller";
import { SAVE_FAILURE_MESSAGES, WRONG_PASSPHRASE_MESSAGE, WRONG_UNLOCK_MESSAGE } from "./messages";

const PASS = "tulip canyon mortar velvet";
const OTHER_PASS = "gravel oyster lunar fable";
const FAST = 1_000;

function setup(options: { directWrite?: boolean } = {}) {
  const gateway = new FakeGateway();
  gateway.supportsDirectWrite = options.directWrite ?? true;
  const clock = new ManualClock();
  const session = new SessionController({ gateway, clock, kdfIterations: FAST, minIterations: FAST });
  return { gateway, clock, session, snap: () => session.getSnapshot() };
}

type Open = Extract<SessionSnapshot, { kind: "open" }>;
function asOpen(snapshot: SessionSnapshot): Open {
  if (snapshot.kind !== "open") throw new Error(`expected open, got ${snapshot.kind}`);
  return snapshot;
}

async function created(name = "Test household") {
  const ctx = setup();
  expect(await ctx.session.createWorkspace(name, PASS, PASS)).toEqual({ ok: true });
  return ctx;
}

async function readFile(gateway: FakeGateway, name: string, passphrase = PASS) {
  const file = gateway.files.get(name);
  if (!file) throw new Error("missing file");
  const { plaintext } = await decryptWithPassphrase(file.bytes, passphrase, { minIterations: FAST });
  return JSON.parse(utf8Decode(plaintext)) as { household: { nickname: string }; saveCount: number; savedAt: string | null };
}

describe("creating a workspace", () => {
  it("starts with no workspace and nothing unsaved", () => {
    const { snap, session } = setup();
    expect(snap().kind).toBe("no-workspace");
    expect(session.hasUnsavedChanges()).toBe(false);
  });

  it("refuses mismatched or weak passphrases", async () => {
    const { session, snap } = setup();
    expect(await session.createWorkspace("H", PASS, OTHER_PASS)).toMatchObject({ ok: false, message: /don't match/ });
    expect(await session.createWorkspace("H", "password1234", "password1234")).toMatchObject({ ok: false, message: /commonly used/ });
    expect(await session.createWorkspace("H", "short", "short")).toMatchObject({ ok: false, message: /12 characters/ });
    expect(snap().kind).toBe("no-workspace");
  });

  it("opens an empty, unsaved workspace", async () => {
    const { snap, session } = await created();
    const s = asOpen(snap());
    expect(s.document.household.nickname).toBe("Test household");
    expect(s.document.persons).toEqual([]);
    expect(s.dirty).toBe(true);
    expect(s.save.kind).toBe("never-saved");
    expect(s.fileName).toBeNull();
    expect(session.hasUnsavedChanges()).toBe(true);
  });

  it("refuses an invalid household name without creating anything", async () => {
    const { session, snap } = setup();
    expect((await session.createWorkspace("x".repeat(100), PASS, PASS)).ok).toBe(false);
    expect(snap().kind).toBe("no-workspace");
  });
});

describe("saving to a file (S-03)", () => {
  it("first save asks for a file, writes, reads back and only then shows Saved", async () => {
    const { session, gateway, snap } = await created();
    expect(await session.save()).toEqual({ ok: true });
    const s = asOpen(snap());
    expect(s.save).toMatchObject({ kind: "saved", fileName: "household.hfw" });
    expect(s.dirty).toBe(false);
    expect(s.fileName).toBe("household.hfw");
    expect(s.document.saveCount).toBe(1);
    const onDisk = await readFile(gateway, "household.hfw");
    expect(onDisk.household.nickname).toBe("Test household");
    expect(onDisk.saveCount).toBe(1);
  });

  it("later saves are one click to the same file, with fresh encryption each time", async () => {
    const { session, gateway, snap } = await created();
    await session.save();
    const first = toBytes(gateway.files.get("household.hfw")?.bytes ?? new Uint8Array());
    gateway.nextSavePick = { fail: "cancelled" }; // proves no picker is used
    session.renameHousehold("Renamed");
    expect(asOpen(snap()).dirty).toBe(true);
    expect(await session.save()).toEqual({ ok: true });
    expect(asOpen(snap()).dirty).toBe(false);
    expect(gateway.writes).toBe(2);
    expect((await readFile(gateway, "household.hfw")).household.nickname).toBe("Renamed");
    expect(Buffer.from(gateway.files.get("household.hfw")?.bytes ?? []).equals(Buffer.from(first))).toBe(false);
  });

  it("a cancelled picker saves nothing and keeps changes unsaved", async () => {
    const { session, gateway, snap } = await created();
    gateway.nextSavePick = { fail: "cancelled" };
    expect(await session.save()).toEqual({ ok: true });
    const s = asOpen(snap());
    expect(s.save.kind).toBe("cancelled");
    expect(s.dirty).toBe(true);
    expect(gateway.files.size).toBe(0);
  });

  const faults = ["permission-denied", "no-space", "file-in-use", "write-failed", "readback-mismatch"] as const;
  for (const fault of faults) {
    it(`a ${fault} failure never shows Saved and keeps changes`, async () => {
      const { session, gateway, snap } = await created();
      gateway.nextWriteFault = fault === "readback-mismatch" ? "corrupt-readback" : fault;
      const result = await session.save();
      expect(result).toEqual({ ok: false, message: SAVE_FAILURE_MESSAGES[fault] });
      const s = asOpen(snap());
      expect(s.save).toMatchObject({ kind: "failed", reason: fault });
      expect(s.dirty).toBe(true);
      expect(s.document.savedAt).toBeNull();
      expect(s.document.saveCount).toBe(0);
    });
  }

  it("retry after a failure succeeds", async () => {
    const { session, gateway, snap } = await created();
    gateway.nextWriteFault = "no-space";
    await session.save();
    expect(await session.save()).toEqual({ ok: true });
    expect(asOpen(snap()).save.kind).toBe("saved");
  });

  it("after a denied permission, the next save asks for a new file", async () => {
    const { session, gateway, snap } = await created();
    await session.save();
    gateway.nextWriteFault = "permission-denied";
    await session.save();
    expect(asOpen(snap()).fileName).toBeNull();
    gateway.nextSavePick = "elsewhere.hfw";
    expect(await session.save()).toEqual({ ok: true });
    expect(asOpen(snap()).fileName).toBe("elsewhere.hfw");
  });

  it("refuses to overwrite a file changed by another program, then saves to a new file", async () => {
    const { session, gateway, snap } = await created();
    await session.save();
    session.renameHousehold("Mine");
    gateway.touchExternally("household.hfw");
    const result = await session.save();
    expect(result).toMatchObject({ ok: false, message: SAVE_FAILURE_MESSAGES["file-changed"] });
    expect(asOpen(snap()).mustSaveToNewFile).toBe(true);
    gateway.nextSavePick = "household-2.hfw";
    expect(await session.save()).toEqual({ ok: true });
    expect(asOpen(snap()).fileName).toBe("household-2.hfw");
    expect((await readFile(gateway, "household-2.hfw")).household.nickname).toBe("Mine");
  });

  it("detects a file that disappeared", async () => {
    const { session, gateway } = await created();
    await session.save();
    gateway.files.delete("household.hfw");
    expect(await session.save()).toMatchObject({ ok: false, message: SAVE_FAILURE_MESSAGES["file-missing"] });
  });

  it("saving a copy writes elsewhere without changing the main file or unsaved state", async () => {
    const { session, gateway, snap } = await created();
    await session.save();
    session.renameHousehold("Edited");
    gateway.nextSavePick = "backup.hfw";
    expect(await session.saveCopy()).toEqual({ ok: true });
    const s = asOpen(snap());
    expect(s.fileName).toBe("household.hfw");
    expect(s.dirty).toBe(true);
    expect(s.save).toMatchObject({ kind: "copy-saved", fileName: "backup.hfw" });
    expect((await readFile(gateway, "backup.hfw")).household.nickname).toBe("Edited");
    expect((await readFile(gateway, "household.hfw")).household.nickname).toBe("Test household");
  });

  it("refuses edits and a second save while a save is in progress", async () => {
    const { session } = await created();
    const first = session.save();
    expect(await session.save()).toMatchObject({ ok: false, message: /wait/ });
    expect(session.renameHousehold("During save")).toMatchObject({ ok: false });
    expect(await first).toEqual({ ok: true });
  });
});

describe("download fallback (no direct file writing)", () => {
  async function downloadSetup() {
    const ctx = setup({ directWrite: false });
    await ctx.session.createWorkspace("Download household", PASS, PASS);
    return ctx;
  }

  it("reports a download as requested, never as saved, and keeps changes unsaved", async () => {
    const { session, gateway, snap } = await downloadSetup();
    expect(await session.save()).toEqual({ ok: true });
    const s = asOpen(snap());
    expect(s.save).toMatchObject({ kind: "download-requested", fileName: "download-household.hfw" });
    expect(s.dirty).toBe(true);
    expect(s.awaitingDownloadConfirmation).toBe(true);
    expect(gateway.downloads).toHaveLength(1);
    const { plaintext } = await decryptWithPassphrase(gateway.downloads[0]?.bytes ?? new Uint8Array(), PASS, { minIterations: FAST });
    expect(JSON.parse(utf8Decode(plaintext)).household.nickname).toBe("Download household");
  });

  it("confirms the download only when the exact file is chosen again", async () => {
    const { session, gateway, snap } = await downloadSetup();
    await session.save();
    gateway.nextOpen = { name: "wrong.hfw", bytes: utf8Encode("something else entirely") };
    expect(await session.confirmDownloadedCopy()).toMatchObject({ ok: false, message: /not the copy just downloaded/ });
    expect(asOpen(snap()).dirty).toBe(true);
    gateway.nextOpen = { name: "download-household.hfw", bytes: gateway.downloads[0]?.bytes ?? new Uint8Array() };
    expect(await session.confirmDownloadedCopy()).toEqual({ ok: true });
    const s = asOpen(snap());
    expect(s.save.kind).toBe("download-confirmed");
    expect(s.dirty).toBe(false);
    expect(s.document.saveCount).toBe(1);
  });

  it("does not confirm a download that is older than the latest changes", async () => {
    const { session, gateway, snap } = await downloadSetup();
    await session.save();
    session.renameHousehold("Changed after download");
    expect(asOpen(snap()).awaitingDownloadConfirmation).toBe(false);
    gateway.nextOpen = { name: "x.hfw", bytes: gateway.downloads[0]?.bytes ?? new Uint8Array() };
    expect(await session.confirmDownloadedCopy()).toMatchObject({ ok: false, message: /older than your latest changes/ });
  });
});

describe("opening a workspace", () => {
  async function savedFile() {
    const ctx = await created("Saved household");
    await ctx.session.save();
    return ctx;
  }

  it("opens a saved workspace with the right passphrase, clean and ready for one-click save", async () => {
    const { gateway } = await savedFile();
    const fresh = new SessionController({ gateway, clock: new ManualClock(), kdfIterations: FAST, minIterations: FAST });
    expect(await fresh.chooseFileToOpen()).toEqual({ ok: true });
    expect(fresh.getSnapshot().pendingOpen).toEqual({ fileName: "household.hfw", error: null });
    expect(await fresh.completeOpen(PASS)).toEqual({ ok: true });
    const s = asOpen(fresh.getSnapshot());
    expect(s.document.household.nickname).toBe("Saved household");
    expect(s.dirty).toBe(false);
    expect(s.save).toEqual({ kind: "opened", fileName: "household.hfw" });
    expect(s.pendingOpen).toBeNull();
    gateway.nextSavePick = { fail: "cancelled" };
    fresh.renameHousehold("Edited after open");
    expect(await fresh.save()).toEqual({ ok: true });
    expect((await readFile(gateway, "household.hfw")).household.nickname).toBe("Edited after open");
  });

  it("a wrong passphrase leaves the current workspace untouched and allows retry", async () => {
    const { gateway } = await savedFile();
    const other = new SessionController({ gateway, clock: new ManualClock(), kdfIterations: FAST, minIterations: FAST });
    await other.createWorkspace("Current work", PASS, PASS);
    const before = asOpen(other.getSnapshot()).document;
    await other.chooseFileToOpen();
    expect(await other.completeOpen(OTHER_PASS)).toEqual({ ok: false, message: WRONG_PASSPHRASE_MESSAGE });
    const s = asOpen(other.getSnapshot());
    expect(s.document).toBe(before);
    expect(s.pendingOpen).toEqual({ fileName: "household.hfw", error: WRONG_PASSPHRASE_MESSAGE });
    expect(await other.completeOpen(PASS)).toEqual({ ok: true });
    expect(asOpen(other.getSnapshot()).document.household.nickname).toBe("Saved household");
  });

  it("rejects non-workspace, truncated and tampered files with plain messages", async () => {
    const { gateway, session } = await savedFile();
    const good = gateway.files.get("household.hfw")?.bytes ?? new Uint8Array();

    gateway.nextOpen = { name: "statement.pdf", bytes: utf8Encode("%PDF-1.7") };
    expect(await session.chooseFileToOpen()).toMatchObject({ ok: false, message: /isn't a Household Finance workspace/ });
    expect(session.getSnapshot().pendingOpen).toBeNull();

    gateway.nextOpen = { name: "cut.hfw", bytes: toBytes(good.subarray(0, 80)) };
    expect(await session.chooseFileToOpen()).toMatchObject({ ok: false, message: /incomplete or damaged/ });

    const tampered = toBytes(good);
    tampered[tampered.length - 5] = (tampered[tampered.length - 5] ?? 0) ^ 1;
    gateway.nextOpen = { name: "tampered.hfw", bytes: tampered };
    expect(await session.chooseFileToOpen()).toEqual({ ok: true });
    expect(await session.completeOpen(PASS)).toEqual({ ok: false, message: WRONG_PASSPHRASE_MESSAGE });
  });

  it("refuses files whose security settings are weaker than production", async () => {
    const { gateway } = await savedFile(); // written with test-speed 1,000 iterations
    const strict = new SessionController({ gateway, clock: new ManualClock() }); // production minimum 600,000
    expect(await strict.chooseFileToOpen()).toMatchObject({ ok: false, message: /security settings/ });
  });

  it("rejects authentic but invalid content and newer data versions", async () => {
    const master = await deriveMasterKey(PASS, newKdfParams(FAST));
    const { session, gateway } = setup();
    const invalid = await encryptWorkspace(utf8Encode(JSON.stringify({ schema: "household-finance/workspace", schemaVersion: 1 })), master);
    gateway.nextOpen = { name: "invalid.hfw", bytes: invalid };
    await session.chooseFileToOpen();
    expect(await session.completeOpen(PASS)).toMatchObject({ ok: false, message: /contents aren't valid/ });

    const newer = { ...JSON.parse(utf8Decode(encodeDocument(createWorkspaceDocument()))), schemaVersion: CURRENT_SCHEMA_VERSION + 1 };
    gateway.nextOpen = { name: "newer.hfw", bytes: await encryptWorkspace(utf8Encode(JSON.stringify(newer)), master) };
    await session.chooseFileToOpen();
    expect(await session.completeOpen(PASS)).toMatchObject({ ok: false, message: /newer version/ });
  });

  it("cancelling the picker or the passphrase step changes nothing", async () => {
    const { session, gateway, snap } = await savedFile();
    gateway.nextOpen = { fail: "cancelled" };
    expect(await session.chooseFileToOpen()).toEqual({ ok: true });
    expect(snap().pendingOpen).toBeNull();
    gateway.nextOpen = "household.hfw";
    await session.chooseFileToOpen();
    session.cancelOpen();
    expect(snap().pendingOpen).toBeNull();
    expect(snap().kind).toBe("open");
  });

  it("explains oversized and unreadable files", async () => {
    const { session, gateway } = setup();
    gateway.nextOpen = { fail: "too-large" };
    expect(await session.chooseFileToOpen()).toMatchObject({ ok: false, message: /too large/ });
    gateway.nextOpen = { fail: "unreadable" };
    expect(await session.chooseFileToOpen()).toMatchObject({ ok: false, message: /couldn't be read/ });
  });

  it("a file opened without a writable handle saves to a new file", async () => {
    const { gateway } = await savedFile();
    const bytes = gateway.files.get("household.hfw")?.bytes ?? new Uint8Array();
    const s2 = new SessionController({ gateway, clock: new ManualClock(), kdfIterations: FAST, minIterations: FAST });
    gateway.nextOpen = { name: "picked.hfw", bytes, directWrite: false };
    await s2.chooseFileToOpen();
    await s2.completeOpen(PASS);
    expect(asOpen(s2.getSnapshot()).fileName).toBeNull();
    gateway.nextSavePick = "new-home.hfw";
    expect(await s2.save()).toEqual({ ok: true });
    expect(asOpen(s2.getSnapshot()).fileName).toBe("new-home.hfw");
  });
});

describe("locking (PRD §3.4)", () => {
  it("lock removes the document from the session; unlock restores it with unsaved changes", async () => {
    const { session, snap, gateway } = await created();
    await session.save();
    session.renameHousehold("Unsaved edit");
    expect(await session.lock()).toEqual({ ok: true });
    const locked = snap();
    expect(locked.kind).toBe("locked");
    expect(JSON.stringify(locked)).not.toContain("Unsaved edit");
    expect(JSON.stringify(locked)).not.toContain("Test household");
    expect(session.hasUnsavedChanges()).toBe(true);

    expect(await session.unlock(OTHER_PASS)).toEqual({ ok: false, message: WRONG_UNLOCK_MESSAGE });
    expect(snap()).toMatchObject({ kind: "locked", error: WRONG_UNLOCK_MESSAGE });

    expect(await session.unlock(PASS)).toEqual({ ok: true });
    const s = asOpen(snap());
    expect(s.document.household.nickname).toBe("Unsaved edit");
    expect(s.dirty).toBe(true);
    expect(s.fileName).toBe("household.hfw");
    gateway.nextSavePick = { fail: "cancelled" };
    expect(await session.save()).toEqual({ ok: true }); // still one click
    expect(asOpen(snap()).save.kind).toBe("saved");
  });

  it("locks automatically after 10 minutes without activity", async () => {
    const { session, clock, snap } = await created();
    await clock.advance(9 * 60_000);
    expect(snap().kind).toBe("open");
    await clock.advance(60_000);
    await vi.waitFor(() => expect(snap()).toMatchObject({ kind: "locked", reason: "inactivity" }));
    expect(session.hasUnsavedChanges()).toBe(true);
  });

  it("activity postpones the auto-lock", async () => {
    const { session, clock, snap } = await created();
    await clock.advance(9 * 60_000);
    session.recordActivity();
    await clock.advance(9 * 60_000);
    expect(snap().kind).toBe("open");
    await clock.advance(60_000 + 1);
    await vi.waitFor(() => expect(snap().kind).toBe("locked"));
  });

  it("uses the workspace's own auto-lock setting", async () => {
    const { session, clock, snap } = await created();
    expect(session.setAutoLockMinutes(5)).toEqual({ ok: true });
    await clock.advance(5 * 60_000);
    await vi.waitFor(() => expect(snap().kind).toBe("locked"));
    expect(session.setAutoLockMinutes(500)).toMatchObject({ ok: false });
  });

  it("stops the timer when locked or closed", async () => {
    const { session, clock } = await created();
    await session.lock();
    expect(clock.pendingTimers()).toBe(0);
    await session.unlock(PASS);
    expect(clock.pendingTimers()).toBe(1);
    session.closeWorkspace();
    expect(clock.pendingTimers()).toBe(0);
    expect(session.getSnapshot().kind).toBe("no-workspace");
  });
});

describe("changing the passphrase", () => {
  it("requires the current passphrase and a strong, confirmed new one", async () => {
    const { session } = await created();
    expect(await session.changePassphrase(OTHER_PASS, "harbor quilt ember sprout", "harbor quilt ember sprout")).toMatchObject({
      ok: false,
      message: /current passphrase is not correct/,
    });
    expect(await session.changePassphrase(PASS, "harbor quilt ember sprout", "different")).toMatchObject({ ok: false, message: /don't match/ });
    expect(await session.changePassphrase(PASS, "password1234", "password1234")).toMatchObject({ ok: false });
  });

  it("re-encrypts on the next save; only the new passphrase opens the file", async () => {
    const { session, gateway, snap } = await created();
    await session.save();
    const NEW = "harbor quilt ember sprout";
    expect(await session.changePassphrase(PASS, NEW, NEW)).toEqual({ ok: true });
    expect(asOpen(snap()).dirty).toBe(true);
    await session.save();
    await expect(readFile(gateway, "household.hfw", PASS)).rejects.toThrow();
    expect((await readFile(gateway, "household.hfw", NEW)).household.nickname).toBe("Test household");
    expect(asOpen(snap()).document.audit.map((a) => a.action)).toContain("passphrase.changed");
  });
});

describe("production key strength end to end", () => {
  it("creates, saves and reopens with 600,000 PBKDF2 iterations", async () => {
    const gateway = new FakeGateway();
    const session = new SessionController({ gateway, clock: new ManualClock() });
    await session.createWorkspace("Production", PASS, PASS);
    await session.save();
    const reopened = new SessionController({ gateway, clock: new ManualClock() });
    await reopened.chooseFileToOpen();
    expect(await reopened.completeOpen(PASS)).toEqual({ ok: true });
    expect(asOpen(reopened.getSnapshot()).document.household.nickname).toBe("Production");
  });
});

describe("changes and undo (Phase 2)", () => {
  const person = (name: string) => (doc: Parameters<typeof addPerson>[0], now: Date) => ({ doc: addPerson(doc, { nickname: name, role: "adult" }, now).doc, value: name });

  it("applies a change, returns its value, and undoes it with an audit entry", async () => {
    const { session, snap } = await created();
    const result = session.apply("Add SYNTHETIC Sam", person("SYNTHETIC Sam"));
    expect(result).toEqual({ ok: true, value: "SYNTHETIC Sam" });
    expect(asOpen(snap()).document.persons).toHaveLength(1);
    expect(asOpen(snap()).undoLabel).toBe("Add SYNTHETIC Sam");
    expect(asOpen(snap()).dirty).toBe(true);
    expect(session.undo()).toEqual({ ok: true });
    const doc = asOpen(snap()).document;
    expect(doc.persons).toEqual([]);
    expect(doc.audit.at(-1)).toMatchObject({ action: "change.undone", detail: "Undid: Add SYNTHETIC Sam" });
    expect(doc.audit.some((e) => e.action === "person.added")).toBe(true);
    expect(asOpen(snap()).undoLabel).toBeNull();
    expect(session.undo()).toEqual({ ok: false, message: "There is nothing to undo." });
  });

  it("returns owner-facing messages for refused changes and changes nothing", async () => {
    const { session, snap } = await created();
    const before = asOpen(snap()).document;
    expect(session.apply("x", () => { throw new ChangeError("Plain message."); })).toEqual({ ok: false, message: "Plain message." });
    expect(session.apply("x", (doc) => ({ doc: renameHousehold(doc, "   "), value: null })).ok).toBe(false);
    expect(asOpen(snap()).document).toBe(before);
    expect(asOpen(snap()).undoLabel).toBeNull();
    expect(() => session.apply("x", () => { throw new TypeError("bug"); })).toThrow(TypeError);
  });

  it("a change that alters nothing, or has no label, is not undoable", async () => {
    const { session, snap } = await created();
    expect(session.apply("noop", (doc) => ({ doc, value: 1 }))).toEqual({ ok: true, value: 1 });
    // eslint-disable-next-line prefer-spread -- SessionController.apply, not Function.prototype.apply
    session.apply(null, person("SYNTHETIC Alex"));
    expect(asOpen(snap()).undoLabel).toBeNull();
  });

  it("undo after a save keeps the save details and audit trail", async () => {
    const { session, snap } = await created();
    session.apply("Add SYNTHETIC Sam", person("SYNTHETIC Sam"));
    expect(await session.save()).toEqual({ ok: true });
    const saved = asOpen(snap()).document;
    session.undo();
    const doc = asOpen(snap()).document;
    expect(doc.persons).toEqual([]);
    expect(doc.saveCount).toBe(saved.saveCount);
    expect(doc.savedAt).toBe(saved.savedAt);
    expect(doc.audit.slice(0, saved.audit.length)).toEqual(saved.audit);
    expect(asOpen(snap()).dirty).toBe(true);
  });

  it("keeps at most 20 undo steps, and drops them on lock", async () => {
    const { session, snap } = await created();
    for (let i = 0; i < 25; i++) session.apply(`Add ${i}`, person(`SYNTHETIC ${i}`));
    let undone = 0;
    while (session.undo().ok) undone++;
    expect(undone).toBe(20);
    expect(asOpen(snap()).document.persons).toHaveLength(5);
    session.apply("Add again", person("SYNTHETIC again"));
    await session.lock();
    expect(await session.unlock(PASS)).toEqual({ ok: true });
    expect(asOpen(snap()).undoLabel).toBeNull();
  });

  it("refuses changes with no workspace open", () => {
    const { session } = setup();
    expect(session.apply("x", (doc) => ({ doc, value: null }))).toEqual({ ok: false, message: "No workspace is open." });
    expect(session.undo()).toEqual({ ok: false, message: "No workspace is open." });
  });

  it("sets the import mode", async () => {
    const { session, snap } = await created();
    expect(session.setImportMode("review")).toEqual({ ok: true });
    expect(asOpen(snap()).document.settings.importMode).toBe("review");
  });

  it("keeps a display choice made before a workspace exists, through undo, lock and close", async () => {
    const { session, snap } = setup();
    expect(snap().display).toBe("system");
    expect(session.setDisplayMode("dark")).toEqual({ ok: true });
    expect(snap().display).toBe("dark");
    await session.createWorkspace("SYNTHETIC", PASS, PASS);
    expect(asOpen(snap()).document.settings.display).toBe("dark");
    session.apply("Add SYNTHETIC Sam", person("SYNTHETIC Sam"));
    session.setDisplayMode("light");
    session.undo();
    expect(asOpen(snap()).document.persons).toEqual([]);
    expect(snap().display).toBe("light");
    expect(asOpen(snap()).dirty).toBe(true);
    await session.lock();
    expect(snap()).toMatchObject({ kind: "locked", display: "light" });
    // The workspace decides once it is open again.
    session.setDisplayMode("dark");
    await session.unlock(PASS);
    expect(snap().display).toBe("light");
    session.closeWorkspace();
    expect(snap()).toMatchObject({ kind: "no-workspace", display: "light" });
  });

  it("refuses an unknown display choice and changes nothing", async () => {
    const { session, snap } = await created();
    expect(session.setDisplayMode("sepia" as never)).toMatchObject({ ok: false });
    expect(snap().display).toBe("system");
  });
});
