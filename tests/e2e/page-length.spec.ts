/**
 * Shorter pages (D91): tabs on Statements & accounts, closed sections with a
 * summary, and long tables shown a part at a time. Nothing waiting, half-typed
 * or worth a warning may be lost or hidden by it. SYNTHETIC data only.
 */
import { lloyds, templateStatement } from "../synthetic/household";
import { expect, test, type Page } from "./support/test";
import { nav, newWorkspace, openSaved } from "./support/workspace";

const upload = (page: Page, files: { name: string; text: string }[]) =>
  page.getByTestId("statement-file-input").setInputFiles(files.map((f) => ({ name: f.name, mimeType: "text/csv", buffer: Buffer.from(f.text) })));
const two = (n: number) => String(n).padStart(2, "0");

test("files waiting and half-typed forms survive a change of tab, and links go straight to a tab", async ({ page }) => {
  await newWorkspace(page);
  await nav(page, "Statements & accounts");
  await expect(page.getByRole("tab")).toHaveText(["Statements", "Accounts", "People", "Saved layouts"]);
  await page.getByTestId("review-mode").check();
  await upload(page, [{ name: "waiting.csv", text: templateStatement(lloyds([{ date: "2026-04-01", description: "SYNTHETIC SHOP", out: "5.00" }])) }]);
  await expect(page.getByTestId("staged-files")).toContainText("waiting.csv");

  await page.getByTestId("tab-layouts").click();
  await expect(page.getByTestId("no-layouts")).toBeVisible();
  await expect(page.getByTestId("staged-files")).toBeHidden();
  await page.getByTestId("tab-statements").click();
  await expect(page.getByTestId("staged-files")).toContainText("waiting.csv");
  await page.getByTestId("import-staged").click();
  await expect(page.getByTestId("statement-row")).toHaveCount(1);

  await page.evaluate(() => (window.location.hash = "#people"));
  await expect(page.getByTestId("tab-people")).toHaveAttribute("aria-selected", "true");
  await expect(page.getByTestId("add-person")).toBeVisible();
});

test("transactions show 25 at a time, and a filter starts again", async ({ page }) => {
  await newWorkspace(page);
  await nav(page, "Statements & accounts");
  const rows = Array.from({ length: 60 }, (_, i) => ({ date: `2026-04-${two((i % 28) + 1)}`, description: `SYNTHETIC ${i % 2 ? "SHOP" : "CAFE"} ${two(i)}`, out: `${i + 1}.00` }));
  await upload(page, [{ name: "long.csv", text: templateStatement(lloyds(rows.sort((a, b) => a.date.localeCompare(b.date)))) }]);
  await expect(page.getByTestId("statement-row")).toHaveCount(1);
  await nav(page, "Income & spending");
  const shown = page.getByTestId("transaction-row");
  const show = page.getByTestId("transactions-show");
  await expect(shown).toHaveCount(25);
  await expect(show).toContainText("Showing 25 of 60");
  await page.getByTestId("transactions-show-more").click();
  await expect(shown).toHaveCount(50);
  await page.getByTestId("transactions-show-more").click();
  await expect(shown).toHaveCount(60);
  await page.getByTestId("transactions-show-fewer").click();
  await expect(shown).toHaveCount(25);
  await page.getByTestId("transactions-show-all").click();
  await expect(shown).toHaveCount(60);
  await page.getByPlaceholder("Description or reference").fill("CAFE");
  await expect(shown).toHaveCount(25);
  await expect(show).toContainText("of 30");
});

test("Select all covers only the statements on screen", async ({ page }) => {
  await newWorkspace(page);
  await nav(page, "Statements & accounts");
  const files = Array.from({ length: 27 }, (_, i) => ({ name: `s${two(i)}.csv`, text: templateStatement(lloyds([{ date: `2026-04-${two(i + 1)}`, description: `SYNTHETIC ${i}`, out: `${i + 1}.00` }])) }));
  await upload(page, files);
  await expect(page.getByTestId("statement-row")).toHaveCount(25);
  await page.getByRole("button", { name: "Select all shown" }).click();
  await expect(page.getByText("25 statements selected")).toBeVisible();
  await page.getByTestId("statements-show-more").click();
  await expect(page.getByTestId("statement-row")).toHaveCount(27);
});

test("the Overview opens short, with its warnings in view and its sections closed", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await openSaved(page, 11);
  for (const fold of ["money-fold", "plans-fold", "pay-fold", "records-fold", "household-fold"]) await expect(page.getByTestId(fold)).not.toHaveAttribute("open");
  await expect(page.getByTestId("overview-needs-attention")).toBeVisible();
  await expect(page.getByTestId("overview-forecast-warning")).toBeVisible();
  await expect(page.getByTestId("records-fold-open")).toContainText("3 accounts, 6 statements, 24 transactions");
  expect(await page.evaluate(() => document.documentElement.scrollHeight)).toBeLessThan(900 * 2);
  // Sections open from the keyboard.
  await page.getByTestId("records-fold-open").focus();
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("records-fold")).toHaveAttribute("open");
});

test("the forecast shows a year, then the rest on request", async ({ page }) => {
  await openSaved(page, 11);
  await nav(page, "Goals & plans");
  await page.getByTestId("tab-forecast").click();
  await expect(page.getByTestId("months-show")).toContainText("Showing 12 of");
  await page.getByTestId("months-show-more").click();
  await expect(page.getByTestId("months-show")).toContainText("Showing 24 of");
});

test("tables fit across a 1280 screen", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await openSaved(page, 11);
  for (const [name, table] of [["Statements & accounts", "statement-table"], ["Income & spending", "transaction-table"]] as const) {
    await nav(page, name);
    const hidden = await page.getByTestId(table).evaluate((t) => t.scrollWidth - (t.parentElement?.clientWidth ?? 0));
    expect(hidden, name).toBeLessThanOrEqual(0);
  }
});
