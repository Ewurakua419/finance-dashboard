/**
 * The app as the Windows app serves it: a missing file quietly becomes the
 * Overview page, and built-in objects are frozen. The first Windows run found
 * a dead menu and no warning on closing that ordinary browser tests can't see.
 */
import { expect, test } from "./support/test";
import { nav, openSaved } from "./support/workspace";

test.use({ baseURL: "http://127.0.0.1:4175" });
test.describe.configure({ timeout: 90_000 });
test.beforeEach(({ page }) => page.addInitScript(() => void Object.freeze(Object.prototype)));

const PAGES = ["Statements & accounts", "Income & spending", "Cash flow", "Assets & debts", "Goals & plans", "Pay & retirement", "Compare decisions", "Reconciliation", "Security, privacy and release information", "Overview"];

test("every page in the menu opens without reloading, so the workspace stays open", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => void errors.push(String(e)));
  page.on("console", (m) => void (m.type() === "error" && errors.push(m.text())));
  await openSaved(page, 11);
  let loads = 0;
  page.on("load", () => void (loads += 1));
  for (const name of PAGES) {
    await nav(page, name);
    await expect(page.getByRole("heading", { level: 1, name })).toBeVisible();
  }
  await expect(page.getByTestId("household-card")).toBeVisible();
  expect(loads).toBe(0);
  expect(errors).toEqual([]);
});

test("asks before the window closes, for saved changes and for text not added yet", async ({ page }) => {
  const canClose = () => page.evaluate(() => window.householdFinanceCanClose?.());
  const asked: string[] = [];
  let answer = false;
  page.on("dialog", (d) => {
    asked.push(d.message());
    void (answer ? d.accept() : d.dismiss());
  });
  await openSaved(page, 11);
  expect(await canClose()).toBe(true);
  expect(asked).toEqual([]);

  await page.getByTestId("household-fold-open").click();
  const name = page.getByLabel("Household name");
  await name.fill("SYNTHETIC typed only");
  expect(await canClose()).toBe(false);
  await page.getByRole("button", { name: "Change name" }).click();
  expect(await canClose()).toBe(false);
  answer = true;
  expect(await canClose()).toBe(true);
  expect(asked).toHaveLength(3);
  expect(asked[0]).toContain("aren't saved");

  await page.getByTestId("save-workspace").click();
  await expect(page.getByTestId("save-status")).toContainText("Saved at");
  asked.length = 0;
  expect(await canClose()).toBe(true);
  expect(asked).toEqual([]);
});
