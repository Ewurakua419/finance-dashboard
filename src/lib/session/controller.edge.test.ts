/**
 * Edge cases and races in the session controller: actions with nothing open,
 * closing mid-save, auto-lock while busy, unexpected gateway failures.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { FakeGateway, ManualClock } from "../../../tests/support/fake-gateway";
import type { WritableTarget } from "../storage/file-gateway";
import { SessionController, systemClock, type SessionSnapshot } from "./controller";
import { OPEN_FAILURE_MESSAGES, SAVE_FAILURE_MESSAGES } from "./messages";

const PASS = "tulip canyon mortar velvet";
const NEW_PASS = "gravel oyster lunar fable";
const FAST = 1_000;

function setup(directWrite = true) {
  const gateway = new FakeGateway();
  gateway.supportsDirectWrite = directWrite;
  const clock = new ManualClock();
  const session = new SessionController({ gateway, clock, kdfIterations: FAST, minIterations: FAST });
  return { gateway, clock, session, snap: () => session.getSnapshot() };
}

async function created(name = "Edge household", directWrite = true) {
  const ctx = setup(directWrite);
  expect(await ctx.session.createWorkspace(name, PASS, PASS)).toEqual({ ok: true });
  return ctx;
}

function asOpen(s: SessionSnapshot) {
  if (s.kind !== "open") throw new Error(`expected open, got ${s.kind}`);
  return s;
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("system clock", () => {
  it("uses real time and real timers", () => {
    vi.useFakeTimers();
    try {
      const fired = vi.fn();
      const handle = systemClock.setTimeout(fired, 50);
      const cancelled = vi.fn();
      systemClock.clearTimeout(systemClock.setTimeout(cancelled, 10));
      vi.advanceTimersByTime(60);
      expect(fired).toHaveBeenCalledOnce();
      expect(cancelled).not.toHaveBeenCalled();
      expect(handle).toBeDefined();
      expect(systemClock.now()).toBeInstanceOf(Date);
    } finally {
      vi.useRealTimers();
    }
  });

  it("is the default when no clock is given", () => {
    const session = new SessionController({ gateway: new FakeGateway() });
    expect(session.getSnapshot().kind).toBe("no-workspace");
  });
});

describe("subscriptions", () => {
  it("notifies listeners on every change and stops after unsubscribing", async () => {
    const { session } = setup();
    const listener = vi.fn();
    const unsubscribe = session.subscribe(listener);
    await session.createWorkspace("H", PASS, PASS);
    const calls = listener.mock.calls.length;
    expect(calls).toBeGreaterThan(0);
    unsubscribe();
    session.renameHousehold("Other");
    expect(listener).toHaveBeenCalledTimes(calls);
  });

  it("returns a stable snapshot between changes", async () => {
    const { session } = await created();
    expect(session.getSnapshot()).toBe(session.getSnapshot());
  });
});

describe("actions with no workspace open", () => {
  it("refuse with a plain message and change nothing", async () => {
    const { session, snap, gateway } = setup();
    const noWorkspace = { ok: false, message: "No workspace is open." };
    expect(session.renameHousehold("X")).toEqual(noWorkspace);
    expect(session.setAutoLockMinutes(5)).toEqual(noWorkspace);
    expect(await session.save()).toEqual(noWorkspace);
    expect(await session.saveToNewFile()).toEqual(noWorkspace);
    expect(await session.saveCopy()).toEqual(noWorkspace);
    expect(await session.downloadCopy()).toEqual(noWorkspace);
    expect(await session.changePassphrase(PASS, NEW_PASS, NEW_PASS)).toEqual(noWorkspace);
    expect(await session.confirmDownloadedCopy()).toMatchObject({ ok: false, message: /no downloaded copy/ });
    expect(await session.completeOpen(PASS)).toMatchObject({ ok: false, message: /Choose a workspace file first/ });
    expect(await session.unlock(PASS)).toMatchObject({ ok: false, message: /not locked/ });
    expect(await session.lock()).toEqual({ ok: true });
    session.recordActivity();
    expect(snap().kind).toBe("no-workspace");
    expect(gateway.writes).toBe(0);
  });
});

describe("creating", () => {
  it("uses the default household name when none is given", async () => {
    const { session, snap } = setup();
    await session.createWorkspace("", PASS, PASS);
    expect(asOpen(snap()).document.household.nickname).toBe("My household");
  });

  it("suggests a safe file name, falling back when the name has no usable characters", async () => {
    const { session, gateway } = await created("££ ££");
    const pick = vi.spyOn(gateway, "pickSaveTarget");
    await session.save();
    expect(pick).toHaveBeenCalledWith("household.hfw");
    await session.saveCopy();
    expect(pick).toHaveBeenLastCalledWith("household-copy.hfw");
  });

  it("turns accented and spaced names into a plain file name", async () => {
    const { session, gateway } = await created("Café  Ödegaard family");
    const pick = vi.spyOn(gateway, "pickSaveTarget");
    await session.save();
    expect(pick).toHaveBeenCalledWith("cafe-odegaard-family.hfw");
  });
});

describe("editing", () => {
  it("a change that leaves the document the same is not an unsaved change", async () => {
    const { session, snap } = await created("Same");
    await session.save();
    expect(session.renameHousehold("Same")).toEqual({ ok: true });
    expect(session.setAutoLockMinutes(10)).toEqual({ ok: true });
    expect(asOpen(snap()).dirty).toBe(false);
  });

  it("explains invalid edits and keeps the document unchanged", async () => {
    const { session, snap } = await created("Before");
    const result = session.renameHousehold("x".repeat(500));
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.message).toMatch(/^Not saved: .+\.$/);
    expect(session.setAutoLockMinutes(0).ok).toBe(false);
    expect(session.setAutoLockMinutes(Number.NaN).ok).toBe(false);
    expect(asOpen(snap()).document.household.nickname).toBe("Before");
  });
});

describe("saving: unusual outcomes", () => {
  it("save falls back to a download when direct writing is unavailable", async () => {
    const { session, gateway, snap } = await created("Fallback", false);
    expect(await session.save()).toEqual({ ok: true });
    expect(gateway.downloads).toHaveLength(1);
    expect(asOpen(snap()).save.kind).toBe("download-requested");
  });

  it("a cancelled backup copy is not an error and changes nothing", async () => {
    const { session, gateway, snap } = await created();
    gateway.nextSavePick = { fail: "cancelled" };
    expect(await session.saveCopy()).toEqual({ ok: true });
    expect(asOpen(snap()).save.kind).toBe("cancelled");
    expect(gateway.writes).toBe(0);
  });

  it("a failed backup copy reports why", async () => {
    const { session, gateway, snap } = await created();
    gateway.nextSavePick = { fail: "no-space" };
    expect(await session.saveCopy()).toEqual({ ok: false, message: SAVE_FAILURE_MESSAGES["no-space"] });
    expect(asOpen(snap()).save).toMatchObject({ kind: "failed", reason: "no-space" });
  });

  it("an unexpected error from the file system is reported as a failed save", async () => {
    const { session, gateway, snap } = await created();
    vi.spyOn(gateway, "write").mockRejectedValueOnce(new TypeError("boom"));
    expect(await session.save()).toEqual({ ok: false, message: SAVE_FAILURE_MESSAGES["write-failed"] });
    const s = asOpen(snap());
    expect(s.save).toMatchObject({ kind: "failed", reason: "write-failed" });
    expect(s.dirty).toBe(true);
  });

  it("a download that the browser refuses is reported as a failed save", async () => {
    const { session, gateway, snap } = await created("Fallback", false);
    vi.spyOn(gateway, "download").mockImplementationOnce(() => {
      throw new Error("blocked");
    });
    expect(await session.downloadCopy()).toEqual({ ok: false, message: SAVE_FAILURE_MESSAGES["write-failed"] });
    const s = asOpen(snap());
    expect(s.save.kind).toBe("failed");
    expect(s.awaitingDownloadConfirmation).toBe(false);
  });

  it("closing the workspace while the save dialog is open writes nothing", async () => {
    const { session, gateway, snap } = await created();
    const pick = deferred<WritableTarget>();
    vi.spyOn(gateway, "pickSaveTarget").mockReturnValueOnce(pick.promise);
    const saving = session.save();
    session.closeWorkspace();
    pick.resolve({ name: "late.hfw" });
    expect(await saving).toEqual({ ok: false, message: "No workspace is open." });
    expect(gateway.files.has("late.hfw")).toBe(false);
    expect(snap().kind).toBe("no-workspace");
  });

  it("a save dialog that fails after the workspace was closed is harmless", async () => {
    const { session, gateway, snap } = await created();
    const pick = deferred<WritableTarget>();
    vi.spyOn(gateway, "pickSaveTarget").mockReturnValueOnce(pick.promise);
    const saving = session.saveCopy();
    session.closeWorkspace();
    pick.reject(new Error("gone"));
    expect(await saving).toEqual({ ok: false, message: SAVE_FAILURE_MESSAGES["write-failed"] });
    expect(snap().kind).toBe("no-workspace");
  });
});

describe("confirming a downloaded copy: unusual outcomes", () => {
  async function downloaded() {
    const ctx = await created("Fallback", false);
    await ctx.session.downloadCopy();
    return ctx;
  }

  it("cancelling the check keeps waiting for confirmation", async () => {
    const { session, gateway, snap } = await downloaded();
    gateway.nextOpen = { fail: "cancelled" };
    expect(await session.confirmDownloadedCopy()).toEqual({ ok: true });
    expect(asOpen(snap()).awaitingDownloadConfirmation).toBe(true);
  });

  it("an unreadable file, or an unexpected error, is explained", async () => {
    const { session, gateway, snap } = await downloaded();
    gateway.nextOpen = { fail: "unreadable" };
    expect(await session.confirmDownloadedCopy()).toEqual({ ok: false, message: OPEN_FAILURE_MESSAGES.unreadable });
    vi.spyOn(gateway, "pickOpenFile").mockRejectedValueOnce(new Error("odd"));
    expect(await session.confirmDownloadedCopy()).toEqual({ ok: false, message: OPEN_FAILURE_MESSAGES.unreadable });
    expect(asOpen(snap()).dirty).toBe(true);
  });

  it("a different file is refused", async () => {
    const { session, gateway, snap } = await downloaded();
    gateway.nextOpen = { name: "other.hfw", bytes: new Uint8Array([1, 2, 3]) };
    expect(await session.confirmDownloadedCopy()).toMatchObject({ ok: false, message: /not the copy just downloaded/ });
    expect(asOpen(snap()).dirty).toBe(true);
  });

  it("a passphrase change makes the earlier download stale", async () => {
    const { session, snap } = await downloaded();
    expect(await session.changePassphrase(PASS, NEW_PASS, NEW_PASS)).toEqual({ ok: true });
    expect(asOpen(snap()).awaitingDownloadConfirmation).toBe(false);
    expect(await session.confirmDownloadedCopy()).toMatchObject({ ok: false, message: /no downloaded copy/ });
  });
});

describe("opening: unusual outcomes", () => {
  it("an unexpected picker error is explained as unreadable", async () => {
    const { session, gateway } = setup();
    vi.spyOn(gateway, "pickOpenFile").mockRejectedValueOnce(new Error("odd"));
    expect(await session.chooseFileToOpen()).toEqual({ ok: false, message: OPEN_FAILURE_MESSAGES.unreadable });
  });

  it("the open dialog cannot be dismissed while the file is being unlocked", async () => {
    const { session, gateway, snap } = await created();
    await session.save();
    gateway.nextOpen = "household.hfw";
    await session.chooseFileToOpen();
    const opening = session.completeOpen(PASS);
    session.cancelOpen(); // ignored: busy opening
    expect(snap().pendingOpen).not.toBeNull();
    expect(await opening).toEqual({ ok: true });
    expect(snap().pendingOpen).toBeNull();
  });

  it("refuses a second action while one is running", async () => {
    const { session } = await created();
    const first = session.lock();
    expect(await session.save()).toMatchObject({ ok: false, message: expect.stringMatching(/./) });
    await first;
  });
});

describe("changing the passphrase: validation", () => {
  it("refuses a mismatched or weak new passphrase without touching the key", async () => {
    const { session, snap } = await created();
    const before = asOpen(snap()).document;
    expect(await session.changePassphrase(PASS, NEW_PASS, "different words here ok")).toMatchObject({ ok: false, message: /don't match/ });
    expect(await session.changePassphrase(PASS, "short", "short")).toMatchObject({ ok: false });
    expect(asOpen(snap()).document).toBe(before);
    await session.lock();
    expect(await session.unlock(PASS)).toEqual({ ok: true });
  });
});

describe("auto-lock while busy", () => {
  it("never locks in the middle of a save; locks once it finishes", async () => {
    const { session, gateway, clock, snap } = await created();
    const pick = deferred<WritableTarget>();
    vi.spyOn(gateway, "pickSaveTarget").mockReturnValueOnce(pick.promise);
    const saving = session.save();

    await clock.advance(10 * 60_000);
    expect(snap().kind).toBe("open");
    await clock.advance(5_000);
    expect(snap().kind).toBe("open"); // still waiting on the dialog

    pick.resolve({ name: "slow.hfw" });
    expect(await saving).toEqual({ ok: true });
    await clock.advance(1_000);
    // Locking encrypts in the background; wait for it rather than a fixed pause.
    await vi.waitFor(() => expect(snap()).toMatchObject({ kind: "locked", reason: "inactivity", hasUnsavedChanges: false }));
    expect(gateway.files.has("slow.hfw")).toBe(true);
  });

  it("shortening the auto-lock period takes effect immediately", async () => {
    const { session, clock, snap } = await created();
    await clock.advance(2 * 60_000);
    session.setAutoLockMinutes(1);
    await clock.advance(1);
    await vi.waitFor(() => expect(snap()).toMatchObject({ kind: "locked", reason: "inactivity" }));
  });
});
