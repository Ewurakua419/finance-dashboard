/** Starting points shared by browser tests: a new workspace, or one saved by an earlier version. */
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { installFakeFsa } from "./fake-fsa";
import { expect, type Page } from "./test";

export const PASS = "tulip canyon mortar velvet";
export const nav = (page: Page, name: string) => page.getByRole("navigation").getByRole("link", { name, exact: true }).click();

export async function newWorkspace(page: Page) {
  await page.addInitScript(installFakeFsa);
  await page.goto("/");
  await page.getByTestId("new-workspace").click();
  const dialog = page.getByTestId("new-workspace-dialog");
  await page.getByTestId("new-passphrase").fill(PASS);
  await page.getByTestId("confirm-passphrase").fill(PASS);
  await page.getByTestId("ack-recovery").check();
  await dialog.getByRole("button", { name: "Create workspace" }).click();
  await expect(dialog).toBeHidden({ timeout: 20_000 });
}

/** Open a SYNTHETIC workspace as saved by data version 1 to 10. */
export async function openSaved(page: Page, version: number) {
  await page.addInitScript(installFakeFsa);
  await page.goto("/");
  const bytes = (await readFile(fileURLToPath(new URL(`../../fixtures/workspace-v${version}.hfw`, import.meta.url)))).toString("base64");
  await page.evaluate((b64) => window.__fsa.files.set("household.hfw", { bytes: Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)), lastModified: 1 }), bytes);
  await unlockFile(page, `SYNTHETIC fixture passphrase v${version}`);
}

export async function unlockFile(page: Page, passphrase: string) {
  await page.getByTestId("open-workspace").click();
  const dialog = page.getByTestId("open-workspace-dialog");
  await page.getByTestId("open-passphrase").fill(passphrase);
  await dialog.getByRole("button", { name: "Unlock" }).click();
  await expect(dialog).toBeHidden({ timeout: 30_000 });
}
