/** Problems found by hand in the first Windows run (01/01/2027), kept fixed. */
import { expect, test } from "./support/test";
import { nav, openSaved } from "./support/workspace";

test("browsers see no password box, the text is hidden, and it can't be copied out", async ({ page }) => {
  await page.goto("/");
  await page.getByTestId("new-workspace").click();
  const box = page.getByTestId("new-passphrase");
  await box.fill("tulip canyon mortar velvet");
  await expect(page.locator('input[type="password"]')).toHaveCount(0);
  await expect(box).toHaveAttribute("autocomplete", "off");
  await expect(box).toHaveCSS("-webkit-text-security", "disc");
  const copied = () => box.evaluate((el) => !el.dispatchEvent(new ClipboardEvent("copy", { bubbles: true, cancelable: true })));
  expect(await copied(), "copying is refused").toBe(true);
});

test("warns when closing with something typed but not added yet", async ({ page }) => {
  await openSaved(page, 11);
  await page.getByTestId("household-fold-open").click();
  await page.getByLabel("Household name").fill("SYNTHETIC typed only");
  const asked = page.waitForEvent("dialog");
  void page.close({ runBeforeUnload: true });
  const dialog = await asked;
  expect(dialog.type()).toBe("beforeunload");
  await dialog.dismiss();
});

test("the reconciliation reports can be exported when nothing needs attention", async ({ page }) => {
  page.on("dialog", (d) => void d.accept());
  await openSaved(page, 11);
  await nav(page, "Reconciliation");
  await expect(page.getByTestId("reconciliation-row").first()).toBeVisible();
  const download = page.waitForEvent("download");
  await page.getByTestId("export-pdf").click();
  expect((await download).suggestedFilename()).toMatch(/\.pdf$/);
});

test("comments have room to be read", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await openSaved(page, 11);
  await nav(page, "Statements & accounts");
  const row = page.getByTestId("statement-row").first();
  const width = async (cell: number) => (await row.locator("td").nth(cell).boundingBox())?.width ?? 0;
  expect(await width(1), "file name").toBeGreaterThan(120);
  expect(await width(6), "comments").toBeGreaterThan(215);
  const hidden = (table: string) => page.getByTestId(table).evaluate((t) => t.scrollWidth - (t.parentElement?.clientWidth ?? 0));
  expect(await hidden("statement-table"), "nothing cut off at the side").toBeLessThanOrEqual(0);
  await nav(page, "Reconciliation");
  await expect(page.getByTestId("reconciliation-row").first()).toBeVisible();
  expect(await hidden("reconciliation-table"), "nothing cut off at the side").toBeLessThanOrEqual(0);
});
