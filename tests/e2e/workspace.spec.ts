import { readFile } from "node:fs/promises";
import { expect, test, type Page } from "./support/test";
import { installFakeFsa, removeFsa } from "./support/fake-fsa";

/**
 * Phase 1 browser tests: encrypted workspace create/save/open/lock against the
 * exact build, with real production cryptography (600,000 PBKDF2 iterations).
 *
 * Two kinds of evidence:
 *  - "fault injection" tests replace the native file picker with an in-page
 *    fake so failures can be forced (cancel, denied, no space, corrupt read-back);
 *  - the download fallback tests use the browser's REAL download and file
 *    upload, so they are a genuine end-to-end file round trip.
 * Neither replaces native Windows file-dialog testing (PRD §3.3, S-03).
 */

const PASS = "tulip canyon mortar velvet";
const WRONG = "gravel oyster lunar fable";

test.describe.configure({ timeout: 60_000 });

async function createWorkspace(page: Page, name = "Test household", passphrase = PASS) {
  await page.getByTestId("new-workspace").click();
  const dialog = page.getByTestId("new-workspace-dialog");
  await expect(dialog).toBeVisible();
  await dialog.getByLabel("Household name (optional)").fill(name);
  await page.getByTestId("new-passphrase").fill(passphrase);
  await page.getByTestId("confirm-passphrase").fill(passphrase);
  await page.getByTestId("ack-recovery").check();
  await dialog.getByRole("button", { name: "Create workspace" }).click();
  await expect(dialog).toBeHidden({ timeout: 20_000 });
  await expect(page.getByTestId("household-card")).toContainText(name);
}

const status = (page: Page) => page.getByTestId("save-status");

async function savedFileBytes(page: Page, name = "household.hfw"): Promise<number[]> {
  return page.evaluate((n) => Array.from(window.__fsa.files.get(n)?.bytes ?? []), name);
}

test.describe("creating a workspace", () => {
  test.beforeEach(async ({ page }) => {
    await page.addInitScript(installFakeFsa);
    await page.goto("/");
  });

  test("weak passphrases are refused with reasons; a strong one creates an empty workspace", async ({ page }) => {
    await page.getByTestId("new-workspace").click();
    const dialog = page.getByTestId("new-workspace-dialog");
    const create = dialog.getByRole("button", { name: "Create workspace" });

    await page.getByTestId("new-passphrase").fill("password1234");
    await expect(page.getByTestId("strength-meter")).toContainText("Too weak");
    await expect(page.getByTestId("strength-meter")).toContainText("commonly used");
    await page.getByTestId("confirm-passphrase").fill("password1234");
    await expect(create).toBeDisabled();

    await page.getByTestId("new-passphrase").fill(PASS);
    await page.getByTestId("confirm-passphrase").fill(PASS);
    await expect(page.getByTestId("strength-meter")).toContainText("Strength: Fair");
    await expect(create).toBeEnabled();

    // The recovery warning must be acknowledged.
    await create.click();
    await expect(dialog.getByRole("alert")).toContainText("cannot be recovered");

    await page.getByTestId("ack-recovery").check();
    await create.click();
    await expect(dialog).toBeHidden({ timeout: 20_000 });
    await expect(page.getByTestId("household-card")).toContainText("My household");
    await expect(page.getByTestId("no-records")).toContainText("No financial records yet");
    await expect(status(page)).toContainText("Not saved yet");
    // The passphrase is no longer anywhere in the page.
    expect(await page.content()).not.toContain(PASS);
  });

  test("Escape closes the dialog without creating anything", async ({ page }) => {
    await page.getByTestId("new-workspace").click();
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("new-workspace-dialog")).toBeHidden();
    await expect(status(page)).toContainText("No workspace open");
  });
});

test.describe("saving with direct file access (fault injection)", () => {
  test.beforeEach(async ({ page }) => {
    await page.addInitScript(installFakeFsa);
    await page.goto("/");
    await createWorkspace(page);
  });

  test("Save writes an encrypted file and shows Saved only after verification", async ({ page }) => {
    await page.getByTestId("save-workspace").click();
    await expect(status(page)).toContainText(/Saved at \d\d:\d\d/);
    const bytes = await savedFileBytes(page);
    expect(String.fromCharCode(...bytes.slice(0, 8))).toBe("HFINWKSP");
    // Neither the household name nor any JSON structure is visible in the file.
    const asText = Buffer.from(bytes).toString("latin1");
    expect(asText).not.toContain("Test household");
    expect(asText).not.toContain("household-finance/workspace");
  });

  test("later saves are one click, with no file picker", async ({ page }) => {
    await page.getByTestId("save-workspace").click();
    await expect(status(page)).toContainText("Saved at");
    await page.getByTestId("household-fold-open").click();
    await page.getByLabel("Household name").fill("Renamed household");
    await page.getByRole("button", { name: "Change name" }).click();
    await expect(status(page)).toContainText("Unsaved changes");
    await page.evaluate(() => (window.__fsa.control.nextSaveFail = "AbortError")); // a picker would be cancelled
    await page.getByTestId("save-workspace").click();
    await expect(status(page)).toContainText("Saved at");
    expect(await page.evaluate(() => window.__fsa.control.writes)).toBe(2);
  });

  test("a cancelled picker saves nothing and says so", async ({ page }) => {
    await page.evaluate(() => (window.__fsa.control.nextSaveFail = "AbortError"));
    await page.getByTestId("save-workspace").click();
    await expect(status(page)).toContainText("Save cancelled · unsaved changes");
    expect(await page.evaluate(() => window.__fsa.files.size)).toBe(0);
  });

  const failures: Array<[string, (page: Page) => Promise<void>, RegExp]> = [
    ["no disk space", (p) => p.evaluate(() => void (window.__fsa.control.nextWriteFail = "QuotaExceededError")), /isn't enough disk space/],
    ["file in use", (p) => p.evaluate(() => void (window.__fsa.control.nextWriteFail = "NoModificationAllowedError")), /Another program is using/],
    ["permission denied", (p) => p.evaluate(() => void (window.__fsa.control.permission = "denied")), /wasn't allowed to write/],
    ["corrupted read-back", (p) => p.evaluate(() => void (window.__fsa.control.corruptReadback = true)), /didn't match what was written/],
  ];
  for (const [name, inject, message] of failures) {
    test(`${name}: shows Save failed with a plain reason, never Saved`, async ({ page }) => {
      await inject(page);
      await page.getByTestId("save-workspace").click();
      await expect(status(page)).toContainText("Save failed");
      await expect(status(page)).toContainText(message);
      await expect(page.getByTestId("workspace-message")).toContainText(message);
      await expect(status(page)).not.toContainText("Saved at");
    });
  }

  test("retry after a failed save succeeds", async ({ page }) => {
    await page.evaluate(() => (window.__fsa.control.nextWriteFail = "QuotaExceededError"));
    await page.getByTestId("save-workspace").click();
    await expect(status(page)).toContainText("Save failed");
    await page.getByTestId("save-workspace").click();
    await expect(status(page)).toContainText("Saved at");
  });

  test("warns before closing the page with unsaved changes", async ({ page }) => {
    const dialogPromise = page.waitForEvent("dialog");
    void page.close({ runBeforeUnload: true });
    const dialog = await dialogPromise;
    expect(dialog.type()).toBe("beforeunload");
    await dialog.dismiss();
  });

  test("asks before replacing a workspace with unsaved changes", async ({ page }) => {
    page.once("dialog", (d) => {
      expect(d.message()).toContain("unsaved changes");
      void d.dismiss();
    });
    await page.getByTestId("new-workspace").click();
    await expect(page.getByTestId("new-workspace-dialog")).toBeHidden();
    await expect(page.getByTestId("household-card")).toContainText("Test household");
  });
});

test.describe("opening a saved workspace", () => {
  test("after a restart nothing shows until the right passphrase unlocks the file", async ({ page }) => {
    await page.addInitScript(installFakeFsa);
    await page.goto("/");
    await createWorkspace(page, "Reopened household");
    await page.getByTestId("save-workspace").click();
    await expect(status(page)).toContainText("Saved at");
    const bytes = await savedFileBytes(page);

    await page.reload();
    await expect(status(page)).toContainText("No workspace open");
    expect(await page.content()).not.toContain("Reopened household");
    await page.evaluate((b) => window.__fsa.files.set("household.hfw", { bytes: new Uint8Array(b), lastModified: 5 }), bytes);

    await page.getByTestId("open-workspace").click();
    const dialog = page.getByTestId("open-workspace-dialog");
    await expect(dialog).toContainText("household.hfw");
    await page.getByTestId("open-passphrase").fill(WRONG);
    await dialog.getByRole("button", { name: "Unlock" }).click();
    await expect(dialog.getByRole("alert")).toContainText("didn't unlock the file", { timeout: 20_000 });
    expect(await page.content()).not.toContain("Reopened household");

    await page.getByTestId("open-passphrase").fill(PASS);
    await dialog.getByRole("button", { name: "Unlock" }).click();
    await expect(dialog).toBeHidden({ timeout: 20_000 });
    await expect(page.getByTestId("household-card")).toContainText("Reopened household");
    await expect(status(page)).toContainText("Opened · no changes");
  });

  test("a damaged file is refused and the current screen is unchanged", async ({ page }) => {
    await page.addInitScript(installFakeFsa);
    await page.goto("/");
    await createWorkspace(page, "Original");
    await page.getByTestId("save-workspace").click();
    await expect(status(page)).toContainText("Saved at");
    await page.evaluate(() => {
      const f = window.__fsa.files.get("household.hfw");
      if (f) f.bytes[f.bytes.length - 10] = (f.bytes[f.bytes.length - 10] ?? 0) ^ 1;
    });
    await page.getByTestId("open-workspace").click();
    await page.getByTestId("open-passphrase").fill(PASS);
    await page.getByTestId("open-workspace-dialog").getByRole("button", { name: "Unlock" }).click();
    await expect(page.getByTestId("open-workspace-dialog").getByRole("alert")).toContainText("damaged or changed", { timeout: 20_000 });
    await page.getByTestId("open-workspace-dialog").getByRole("button", { name: "Cancel" }).click();
    await expect(page.getByTestId("household-card")).toContainText("Original");
  });

  test("a file that is not a workspace is refused before asking for a passphrase", async ({ page }) => {
    await page.addInitScript(installFakeFsa);
    await page.goto("/");
    await page.evaluate(() => window.__fsa.files.set("statement.pdf", { bytes: new TextEncoder().encode("%PDF-1.7 fake"), lastModified: 1 }));
    await page.evaluate(() => (window.__fsa.control.nextOpenName = "statement.pdf"));
    await page.getByTestId("open-workspace").click();
    await expect(page.getByTestId("workspace-message")).toContainText("isn't a Household Finance workspace file");
    await expect(page.getByTestId("open-workspace-dialog")).toHaveCount(0);
  });
});

test.describe("locking", () => {
  test.beforeEach(async ({ page }) => {
    await page.addInitScript(installFakeFsa);
  });

  test("Lock removes all workspace content from the page; unlock restores unsaved changes", async ({ page }) => {
    await page.goto("/");
    await createWorkspace(page, "Locked household");
    await page.getByTestId("lock-workspace").click();
    await expect(page.getByTestId("lock-screen")).toBeVisible();
    await expect(status(page)).toContainText("Locked · unsaved changes kept");
    expect(await page.content()).not.toContain("Locked household");
    await expect(page.getByTestId("save-workspace")).toHaveCount(0);

    await page.getByTestId("unlock-passphrase").fill(WRONG);
    await page.getByRole("button", { name: "Unlock" }).click();
    await expect(page.getByTestId("lock-screen").getByRole("alert")).toContainText("not correct", { timeout: 20_000 });

    await page.getByTestId("unlock-passphrase").fill(PASS);
    await page.getByRole("button", { name: "Unlock" }).click();
    await expect(page.getByTestId("household-card")).toContainText("Locked household", { timeout: 20_000 });
    await expect(status(page)).toContainText("Not saved yet");
  });

  test("locks itself after 10 minutes without activity", async ({ page }) => {
    await page.clock.install();
    await page.goto("/");
    await createWorkspace(page, "Idle household");
    await page.clock.fastForward("09:00");
    await expect(page.getByTestId("household-card")).toBeVisible();
    await page.clock.fastForward("01:05");
    await expect(page.getByTestId("lock-screen")).toContainText("locked itself because it wasn't used", { timeout: 20_000 });
    expect(await page.content()).not.toContain("Idle household");
  });

  test("the auto-lock time can be changed in workspace settings", async ({ page }) => {
    await page.clock.install();
    await page.goto("/");
    await createWorkspace(page);
    await page.getByRole("link", { name: "Security, privacy and release information" }).click();
    const form = page.getByTestId("auto-lock-form");
    await form.getByLabel("Lock after this many minutes without use").fill("2");
    await form.getByRole("button", { name: "Set auto-lock" }).click();
    await expect(form.getByRole("status")).toContainText("Auto-lock set to 2 minutes");
    await page.clock.fastForward("02:05");
    await expect(page.getByTestId("lock-screen")).toBeVisible({ timeout: 20_000 });
  });
});

test.describe("download fallback: real browser download and re-upload", () => {
  test.beforeEach(async ({ page }) => {
    await page.addInitScript(removeFsa);
    await page.goto("/");
  });

  test("download is 'not yet confirmed' until the same file is chosen again; then it reopens", async ({ page }, testInfo) => {
    await createWorkspace(page, "Download household");
    await expect(page.getByTestId("save-workspace")).toHaveText("Save updated copy");

    const downloadPromise = page.waitForEvent("download");
    await page.getByTestId("save-workspace").click();
    const download = await downloadPromise;
    expect(download.suggestedFilename()).toBe("download-household.hfw");
    const path = testInfo.outputPath("download-household.hfw");
    await download.saveAs(path);
    await expect(status(page)).toContainText(/Copy downloaded at \d\d:\d\d, not yet confirmed/);
    await expect(status(page)).not.toContainText("Saved at");

    const header = (await readFile(path)).subarray(0, 8).toString("latin1");
    expect(header).toBe("HFINWKSP");

    const chooser = page.waitForEvent("filechooser");
    await page.getByRole("button", { name: "Check downloaded copy" }).click();
    await (await chooser).setFiles(path);
    await expect(status(page)).toContainText("(downloaded copy checked)");

    // Full round trip: restart and open the downloaded file through the upload control.
    await page.reload();
    await expect(status(page)).toContainText("No workspace open");
    const openChooser = page.waitForEvent("filechooser");
    await page.getByTestId("open-workspace").click();
    await (await openChooser).setFiles(path);
    await page.getByTestId("open-passphrase").fill(PASS);
    await page.getByTestId("open-workspace-dialog").getByRole("button", { name: "Unlock" }).click();
    await expect(page.getByTestId("household-card")).toContainText("Download household", { timeout: 20_000 });
  });

  test("choosing a different file does not confirm the download", async ({ page }, testInfo) => {
    await createWorkspace(page, "Download household");
    const downloadPromise = page.waitForEvent("download");
    await page.getByTestId("save-workspace").click();
    await downloadPromise;
    const other = testInfo.outputPath("other.hfw");
    await import("node:fs/promises").then((fs) => fs.writeFile(other, "HFINWKSP not really"));
    const chooser = page.waitForEvent("filechooser");
    await page.getByRole("button", { name: "Check downloaded copy" }).click();
    await (await chooser).setFiles(other);
    await expect(page.getByTestId("workspace-message")).toContainText("not the copy just downloaded");
    await expect(status(page)).toContainText("not yet confirmed");
  });
});

test.describe("nothing persists in the browser (PRD §3.4)", () => {
  test("after create, save, lock and unlock, browser storage and cookies are still empty", async ({ page, context }) => {
    await page.addInitScript(installFakeFsa);
    await page.goto("/");
    await createWorkspace(page);
    await page.getByTestId("save-workspace").click();
    await expect(status(page)).toContainText("Saved at");
    await page.getByTestId("lock-workspace").click();
    await page.getByTestId("unlock-passphrase").fill(PASS);
    await page.getByRole("button", { name: "Unlock" }).click();
    await expect(page.getByTestId("household-card")).toBeVisible({ timeout: 20_000 });
    const storage = await page.evaluate(async () => ({
      local: localStorage.length,
      session: sessionStorage.length,
      idb: (await indexedDB.databases()).length,
      caches: "caches" in window ? (await caches.keys()).length : 0,
    }));
    expect(storage).toEqual({ local: 0, session: 0, idb: 0, caches: 0 });
    expect(await context.cookies()).toEqual([]);
  });
});
