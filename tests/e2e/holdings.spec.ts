import { expect, test, type Page } from "@playwright/test";
import { writeXlsx, type XlsxCell } from "../../src/lib/export/xlsx";
import { WORKBOOK_FORMAT, WORKBOOK_SHEETS } from "../../src/lib/holdings/workbook";
import { installFakeFsa } from "./support/fake-fsa";

/**
 * Phase 7 browser tests: assets, debts and net position (PRD §9) and
 * mortgages and loans (§10) through the real UI against the exact build.
 * Every holding is SYNTHETIC and entered by hand. Every request is recorded
 * and none may leave the computer.
 */

const PASS = "harbour lantern quartz meadow";
test.describe.configure({ timeout: 180_000 });

const offOrigin: string[] = [];
const iso = (d: Date) => d.toISOString().slice(0, 10);
const daysAgo = (n: number) => iso(new Date(Date.now() - n * 86_400_000));
const yearsAhead = (n: number) => {
  const d = new Date();
  d.setFullYear(d.getFullYear() + n);
  return iso(d);
};
const RECENT = daysAgo(20);

const nav = (page: Page, name: string) => page.getByRole("navigation").getByRole("link", { name, exact: true }).click();

async function start(page: Page) {
  offOrigin.length = 0;
  page.on("request", (request) => {
    const url = new URL(request.url());
    if (!["127.0.0.1", "localhost"].includes(url.hostname) && url.protocol !== "data:" && url.protocol !== "blob:") offOrigin.push(request.url());
  });
  page.on("dialog", (d) => void d.accept());
  await page.addInitScript(installFakeFsa);
  await page.goto("/");
  await page.getByTestId("new-workspace").click();
  const dialog = page.getByTestId("new-workspace-dialog");
  await page.getByTestId("new-passphrase").fill(PASS);
  await page.getByTestId("confirm-passphrase").fill(PASS);
  await page.getByTestId("ack-recovery").check();
  await dialog.getByRole("button", { name: "Create workspace" }).click();
  await expect(dialog).toBeHidden({ timeout: 20_000 });
  await nav(page, "Assets & debts");
  await expect(page.getByRole("heading", { level: 1, name: "Assets & debts" })).toBeVisible();
}

async function addProperty(page: Page) {
  await page.getByTestId("tab-holdings").click();
  await page.getByTestId("add-property").click();
  const form = page.getByTestId("property-form");
  await form.getByTestId("property-name").fill("SYNTHETIC home");
  await form.getByTestId("property-value").fill("450000");
  await form.getByTestId("property-value-date").fill(RECENT);
  await form.getByTestId("mortgage-name").fill("SYNTHETIC home mortgage");
  await form.getByTestId("mortgage-balance").fill("200000");
  await form.getByTestId("mortgage-balance-date").fill(RECENT);
  await form.getByTestId("mortgage-terms-instalment").fill("1100");
  await form.getByTestId("mortgage-terms-day").fill("28");
  await form.getByTestId("mortgage-terms-end").fill(yearsAhead(20));
  await form.getByTestId("property-save").click();
  await expect(page.getByTestId("holdings-message")).toContainText("SYNTHETIC home added with 1 mortgage");
}

async function addCurrentAccount(page: Page, amount: string) {
  await page.getByTestId("add-asset").click();
  const form = page.getByTestId("asset-form");
  await form.getByTestId("asset-type").selectOption("current");
  await form.getByTestId("asset-name").fill("SYNTHETIC spare current");
  await form.getByTestId("asset-value").fill(amount);
  await form.getByTestId("asset-value-date").fill(RECENT);
  await form.getByTestId("asset-save").click();
  await expect(page.getByTestId("holdings-message")).toContainText("SYNTHETIC spare current");
}

/** A blank template as the owner would fill it in Excel: one new ISA with a value, and money set aside. */
function filledTemplate(): Buffer {
  const sheet = (key: keyof typeof WORKBOOK_SHEETS, rows: Record<string, XlsxCell>[]) => {
    const cols = WORKBOOK_SHEETS[key].cols;
    return { name: WORKBOOK_SHEETS[key].name, columns: cols.map((c) => ({ header: c.header, width: 16 })), rows: rows.map((r) => cols.map((c) => r[c.key] ?? { text: "" })) };
  };
  const t = (text: string): XlsxCell => ({ text });
  const bytes = writeXlsx(
    [
      { name: "Instructions", columns: [{ header: "Item", width: 20 }, { header: "Value", width: 40 }], rows: [[t("Workbook format"), t(WORKBOOK_FORMAT)], [t("Made"), t("Blank template")]] },
      sheet("assets", [{ name: t("SYNTHETIC workbook ISA"), type: t("Stocks & Shares ISA"), currency: t("GBP"), access: t("Can use now"), status: t("Active"), inHousehold: t("Yes"), newValue: { money: "12000.00" }, newValueDate: t(RECENT) }]),
      sheet("earmarks", [{ purpose: t("SYNTHETIC holiday"), kind: t("For a goal"), currency: t("GBP"), amount: { money: "500.00" }, from: t(RECENT), status: t("Set aside") }]),
    ],
    { title: "SYNTHETIC filled template", createdAt: new Date() },
  );
  return Buffer.from(bytes);
}

test.afterEach(() => {
  expect(offOrigin, "every request stays on this computer").toEqual([]);
});

test("§9.1–9.4: holdings, net worth, property equity, values with history and corrections, undo", async ({ page }) => {
  await start(page);
  await expect(page.getByTestId("position-empty")).toBeVisible();

  await addProperty(page);
  await addCurrentAccount(page, "3000");
  await expect(page.getByTestId("asset-row")).toHaveCount(2);
  await expect(page.getByTestId("debt-row")).toHaveCount(1);

  // Net worth = 450,000 + 3,000 − 200,000; equity 250,000 at 44.4% LTV.
  await page.getByTestId("tab-position").click();
  await expect(page.getByTestId("position-net")).toContainText("£253,000.00");
  await expect(page.getByTestId("position-equity")).toContainText("£250,000.00");
  await expect(page.getByTestId("cash-accessible")).toContainText("£3,000.00");

  // A new value is a new dated observation; a correction keeps the original.
  await page.getByTestId("tab-holdings").click();
  const row = page.getByTestId("asset-row").filter({ hasText: "SYNTHETIC spare current" });
  await row.getByTestId("holding-update").click();
  await page.getByTestId("value-amount").fill("3500");
  await page.getByTestId("value-date").fill(daysAgo(5));
  await page.getByTestId("value-save").click();
  await expect(row.getByTestId("holding-latest")).toContainText("£3,500.00");

  await row.getByTestId("holding-history").click();
  await expect(page.getByTestId("history-row")).toHaveCount(2);
  await page.getByTestId("history-correct").first().click();
  await page.getByTestId("value-form").getByTestId("value-amount").fill("3400");
  await page.getByTestId("value-form").getByTestId("value-save").click();
  await expect(page.getByTestId("history-row")).toHaveCount(3);
  await expect(page.getByTestId("history-row").filter({ hasText: "Corrected" })).toHaveCount(1);
  await expect(row.getByTestId("holding-latest")).toContainText("£3,400.00");

  // Undo brings back the previous figure.
  await page.getByTestId("undo").click();
  await expect(row.getByTestId("holding-latest")).toContainText("£3,500.00");

  // The overview shows the same position.
  await nav(page, "Overview");
  await expect(page.getByTestId("overview-net-worth")).toContainText("£253,500.00");
  await expect(page.getByTestId("overview-uncommitted")).toContainText("£3,500.00");
});

test("§9.3: money set aside lowers uncommitted cash (or shows a shortfall), never net worth", async ({ page }) => {
  await start(page);
  await page.getByTestId("tab-holdings").click();
  await addCurrentAccount(page, "3000");

  await page.getByTestId("tab-set-aside").click();
  await expect(page.getByTestId("earmarks-empty")).toBeVisible();
  await page.getByTestId("earmark-add").click();
  await page.getByTestId("earmark-purpose").fill("SYNTHETIC school fees");
  await page.getByTestId("earmark-kind").selectOption("obligation");
  await page.getByTestId("earmark-amount").fill("5000");
  await page.getByTestId("earmark-from").fill(daysAgo(10));
  await page.getByTestId("earmark-save").click();
  await expect(page.getByTestId("earmark-row")).toHaveCount(1);

  await page.getByTestId("tab-position").click();
  await expect(page.getByTestId("cash-set-aside")).toContainText("£5,000.00");
  await expect(page.getByTestId("cash-shortfall")).toContainText("£2,000.00");
  await expect(page.getByTestId("position-net")).toContainText("£3,000.00");

  await page.getByTestId("tab-set-aside").click();
  await page.getByTestId("earmark-release").click();
  await expect(page.getByTestId("earmark-status")).toContainText("Released");
  await page.getByTestId("tab-position").click();
  await expect(page.getByTestId("cash-uncommitted")).toContainText("£3,000.00");
});

test("§10: mortgage rates, schedule, comparison of options and stress test", async ({ page }) => {
  await start(page);
  await addProperty(page);

  await page.getByTestId("tab-mortgages").click();
  await expect(page.getByTestId("loan-terms")).toBeVisible();
  await expect(page.getByTestId("schedule-stopped")).toBeVisible(); // no rate yet: the schedule stops rather than guess

  await page.getByTestId("rate-add").click();
  await page.getByTestId("rate-from").fill(daysAgo(60));
  await page.getByTestId("rate-value").fill("4.5");
  await page.getByTestId("rates-save").click();
  await expect(page.getByTestId("mortgages-message")).toContainText("Rates for SYNTHETIC home mortgage saved");

  await expect(page.getByTestId("schedule-annual")).toBeVisible();
  await page.getByTestId("schedule-view").selectOption("monthly");
  await expect(page.getByTestId("schedule-row").first()).toBeVisible();
  await expect(page.getByTestId("schedule-row").first()).toContainText("4.5%");

  // Only the options given money are compared: the current plan plus extra monthly.
  await page.getByTestId("compare-monthly").fill("100");
  await page.getByTestId("compare-run").click();
  await expect(page.getByTestId("compare-row")).toHaveCount(2);
  // All five, with a lump sum, a new rate and an assumed return.
  await page.getByTestId("compare-lump").fill("10000");
  await page.getByTestId("compare-rate").fill("3.9");
  await page.getByTestId("compare-invest").fill("5");
  await page.getByTestId("compare-run").click();
  await expect(page.getByTestId("compare-row")).toHaveCount(5);
  await expect(page.getByTestId("compare-net")).toHaveCount(5);
  await expect(page.getByTestId("compare-row").filter({ hasText: "Pay extra each month" })).toContainText("less");

  await page.getByTestId("stress-rise").fill("2");
  await page.getByTestId("stress-income").fill("4000");
  await page.getByTestId("stress-essentials").fill("1500");
  await page.getByTestId("stress-run").click();
  await expect(page.getByTestId("stress-text")).toContainText("monthly payment would be");

  await page.getByTestId("event-kind").selectOption("overpayment");
  await page.getByTestId("event-amount").fill("5000");
  await page.getByTestId("event-date").fill(yearsAhead(1));
  await page.getByTestId("event-add").click();
  await expect(page.getByTestId("event-row")).toHaveCount(1);
});

test("§9.5: export the valuation workbook, re-import it unchanged, the blank template, a damaged file refused, and a filled template imported with preview and undo", async ({ page }) => {
  await start(page);
  await page.getByTestId("tab-holdings").click();
  await addCurrentAccount(page, "3000");

  await page.getByTestId("tab-workbook").click();
  const [download] = await Promise.all([page.waitForEvent("download"), page.getByTestId("workbook-export").click()]);
  expect(download.suggestedFilename()).toMatch(/^HouseholdValuations_\d{4}-\d{2}-\d{2}\.xlsx$/);
  const path = await download.path();
  await expect(page.getByTestId("workbook-message")).toContainText("not encrypted");

  // The same file back: nothing to import.
  await page.getByTestId("workbook-file").setInputFiles(path);
  await expect(page.getByTestId("workbook-counts")).toContainText("0 new, 0 changed");
  await expect(page.getByTestId("workbook-apply")).toBeDisabled();
  await page.getByTestId("workbook-cancel").click();

  // The blank template is offered too.
  const [template] = await Promise.all([page.waitForEvent("download"), page.getByTestId("workbook-template").click()]);
  expect(template.suggestedFilename()).toBe("HouseholdValuations_BlankTemplate.xlsx");

  // A file that isn't a workbook is refused, with nothing changed.
  await page.getByTestId("workbook-file").setInputFiles({ name: "not-a-workbook.xlsx", mimeType: "application/octet-stream", buffer: Buffer.from("SYNTHETIC not a zip") });
  await expect(page.getByTestId("workbook-refused")).toContainText("isn't an Excel workbook");
  await expect(page.getByTestId("workbook-apply")).toBeDisabled();
  await page.getByTestId("workbook-cancel").click();

  // A filled-in template: previewed first, applied as one change, and undone in one step.
  await page.getByTestId("workbook-file").setInputFiles({ name: "filled.xlsx", mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", buffer: filledTemplate() });
  await expect(page.getByTestId("workbook-counts")).toContainText("2 new, 0 changed");
  await expect(page.getByTestId("workbook-row").filter({ hasText: "SYNTHETIC workbook ISA" })).toHaveAttribute("data-action", "add");
  await page.getByTestId("workbook-apply").click();
  await expect(page.getByTestId("workbook-message")).toContainText("Use Undo");
  await page.getByTestId("tab-position").click();
  await expect(page.getByTestId("position-net")).toContainText("£15,000.00");
  await expect(page.getByTestId("cash-set-aside")).toContainText("£500.00");
  await page.getByTestId("undo").click();
  await expect(page.getByTestId("position-net")).toContainText("£3,000.00");
});
