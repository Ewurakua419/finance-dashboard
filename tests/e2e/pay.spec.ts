import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { expect, test, type Page } from "./support/test";
import { installFakeFsa } from "./support/fake-fsa";

/**
 * Phase 10 browser tests: take-home pay (PRD §11.3), pension choices (§11.4),
 * retirement year by year (§11.7), tax-year figures, and the same choices as
 * scenarios, through the real UI against the exact build. They open the
 * committed version 10 workspace (SYNTHETIC). Every request is recorded and
 * none may leave the computer.
 */

test.describe.configure({ timeout: 120_000 });

const PASS = "SYNTHETIC fixture passphrase v10";
const FIXTURE = fileURLToPath(new URL("../fixtures/workspace-v10.hfw", import.meta.url));
const errors: string[] = [];
const nav = (page: Page, name: string) => page.getByRole("navigation").getByRole("link", { name, exact: true }).click();
const person = (page: Page, name: string) => page.getByTestId("pay-person").filter({ has: page.getByRole("heading", { level: 3, name }) });
const pounds = (text: string | null) => Number((text ?? "").replace(/[^0-9.-]/g, ""));

async function start(page: Page) {
  errors.length = 0;
  page.on("console", (m) => void (m.type() === "error" && errors.push(m.text())));
  page.on("pageerror", (e) => void errors.push(String(e)));
  page.on("dialog", (d) => void d.accept());
  await page.clock.setFixedTime(new Date("2026-12-27T12:00:00Z"));
  await page.addInitScript(installFakeFsa);
  await page.goto("/");
  const bytes = (await readFile(FIXTURE)).toString("base64");
  await page.evaluate((b64) => window.__fsa.files.set("household.hfw", { bytes: Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)), lastModified: 1 }), bytes);
  await page.getByTestId("open-workspace").click();
  const dialog = page.getByTestId("open-workspace-dialog");
  await dialog.locator('input[data-secret]').fill(PASS);
  await dialog.getByRole("button", { name: "Unlock" }).click();
  await expect(dialog).toBeHidden({ timeout: 30_000 });
  await expect(page.getByTestId("overview-take-home")).toContainText("£");
  await expect(page.getByTestId("overview-pension-deadline")).toContainText("28/02/2027");
  await nav(page, "Pay & retirement");
  await expect(page.getByRole("heading", { level: 1, name: "Pay & retirement" })).toBeVisible();
}

test.afterEach(() => {
  expect(errors, "no errors in the console").toEqual([]);
});

test("§11.3: a job's take-home pay, worked out line by line and checked against the household's own details", async ({ page }) => {
  await start(page);
  await expect(page.getByTestId("pay-person")).toHaveCount(2);
  await expect(person(page, "SYNTHETIC Adult A").getByTestId("pay-job")).toContainText("SYNTHETIC main job");

  // Replace Adult B's job with one that can be checked by hand.
  const b = person(page, "SYNTHETIC Adult B");
  await b.getByTestId("job-remove").click();
  await expect(b).toContainText("No job recorded");
  await b.getByTestId("profile-edit").click();
  await page.getByTestId("profile-region").selectOption("ruk");
  await page.getByTestId("profile-birthMonth").fill("1980-02");
  await page.getByTestId("profile-save").click();
  await expect(b.getByTestId("profile-summary")).toContainText("Born February 1980. State Pension from");

  await b.getByTestId("job-add").click();
  await page.getByTestId("job-name").fill("SYNTHETIC new job");
  await page.getByTestId("job-save").click();
  await expect(page.getByTestId("job-error")).toHaveText("Enter the yearly salary before tax.");
  await page.getByTestId("job-annualSalary").fill("35,000");
  await page.getByTestId("job-save").click();
  // £22,430 at 20% is £4,486. NI is 8% of £1,868.67 a month: £1,793.9. £35,000 less both.
  await expect(b.getByTestId("pay-tax")).toHaveText("£4,486.00");
  await expect(b.getByTestId("pay-take-home")).toContainText("£28,720.");
  await b.getByTestId("pay-breakdown").locator("summary").click();
  await expect(b.getByTestId("pay-breakdown")).toContainText("Basic rate: £22,430.00 at 20% is £4,486.00");

  // 5% by salary sacrifice costs 72p for each £1 that goes in.
  await b.getByTestId("job-edit").click();
  await page.getByTestId("job-method").selectOption("sacrifice");
  await page.getByTestId("job-employeePercent").fill("5");
  await page.getByTestId("job-employerPercent").fill("3");
  await page.getByTestId("job-save").click();
  await expect(b.getByTestId("pay-take-home")).toContainText("£27,460.");
  await expect(b.getByTestId("pay-pension")).toHaveText("£2,799.96"); // 8% of £35,000, rounded to the penny each month
  await expect(b.getByTestId("pay-warnings")).toContainText("add the weekly hours");

  // Next year has no figures of its own yet in a fresh household, but this one has imported them.
  await page.getByTestId("pay-year").selectOption({ label: "2027/28" });
  await expect(b.getByTestId("pay-tax")).toContainText("£");
  await page.getByTestId("undo").click();
  await expect(b.getByTestId("pay-warnings")).toHaveCount(0);
});

test("§11.4: compare uses of the same pay, then save one as a scenario", async ({ page }) => {
  await start(page);
  await page.getByTestId("tab-choices").click();
  await page.getByTestId("choice-monthly").fill("200");
  await page.getByTestId("choice-compare").click();
  await expect(page.getByTestId("choice-error")).toContainText("It's your assumption, so the app doesn't guess it.");
  await page.getByTestId("choice-cashReturn").fill("2");
  await page.getByTestId("choice-investmentReturn").fill("4");
  await page.getByTestId("choice-pensionReturn").fill("4");
  await page.getByTestId("choice-compare").click();
  await expect(page.getByTestId("choice-summary")).toContainText("£2,400.00 a year before tax is worth");
  await expect(page.getByTestId("choice-row")).toHaveCount(5);
  const total = async (key: string) => pounds(await page.locator(`[data-testid="choice-row"][data-key="${key}"] [data-testid="choice-total"]`).textContent());
  // The same return: salary sacrifice beats investing take-home pay, because no National Insurance is paid on it.
  expect(await total("sacrifice")).toBeGreaterThan(await total("invest"));
  await expect(page.getByTestId("choice-notes")).toContainText("Check your employer's deadline");

  await page.locator('[data-testid="choice-row"][data-key="sacrifice"]').getByTestId("choice-save").click();
  await expect(page.getByTestId("choices-message")).toContainText('Saved as a scenario, "Salary sacrifice: £200.00 a month"');
  await nav(page, "Compare decisions");
  const saved = page.getByTestId("scenario-row").filter({ hasText: "Salary sacrifice: £200.00 a month" });
  await expect(saved).toContainText("Version 1, 1 change");

  // Retirement changes can be made there too.
  await page.getByTestId("tab-compare").click();
  await page.getByTestId("tab-scenarios").click();
  await saved.getByTestId("scenario-open").click();
  await page.getByTestId("change-add").click();
  await page.getByTestId("change-kind").selectOption("retire");
  await page.getByTestId("change-workEnds").fill("2034-05-01");
  await page.getByTestId("change-save").click();
  await expect(page.getByTestId("scenario-change")).toHaveCount(2);
  await expect(page.getByTestId("scenario-change").nth(1)).toContainText("SYNTHETIC Adult A stops work on 01/05/2034");
  await expect(page.getByTestId("scenario-issue")).toHaveCount(0);
  for (const key of ["take-home", "pension-added", "retirement-left"]) await expect(page.locator(`[data-testid="result-row"][data-key="${key}"]`)).toBeVisible();
});

test("§11.7: retirement year by year, what could go differently, and the chart", async ({ page }) => {
  await start(page);
  await page.getByTestId("tab-retirement").click();
  await expect(page.getByTestId("retirement-verdict")).toContainText("On these assumptions");
  await expect(page.getByTestId("retirement-test")).toHaveCount(10);
  const years = page.getByTestId("retirement-year");
  await expect(years.first()).toContainText("2026/27");
  await expect(years.first()).toContainText("Working");

  // The chart gives every year's figures by keyboard as well.
  const chart = page.getByTestId("retirement-chart").getByRole("img");
  await chart.focus();
  await page.keyboard.press("End");
  await expect(page.getByTestId("chart-tip")).toContainText("age");
  await page.keyboard.press("Home");
  await expect(page.getByTestId("chart-tip")).toContainText("2026/27");
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("chart-tip")).toHaveCount(0);

  // Ten years at a time; the chart above already shows them all.
  await expect(years).toHaveCount(10);
  await page.getByTestId("years-show-all").click();
  const plan = await years.count();
  expect(plan).toBeGreaterThan(20);
  await page.getByTestId("retirement-view").selectOption("longer");
  // "Show all" still means all when the plan gets longer.
  expect(await years.count()).toBe(plan + 5);

  // Much higher costs can't be covered, and it says when.
  await page.getByTestId("plan-edit").click();
  await page.getByTestId("plan-essentialCosts").fill("90000");
  await page.getByTestId("plan-save").click();
  await expect(page.getByTestId("retirement-verdict")).toContainText("doesn't cover everything from");
  await expect(page.getByTestId("retirement-first-short")).toContainText("/");
  await page.getByTestId("retirement-view").selectOption("plan");
  await expect(page.locator('[data-testid="retirement-year"][data-short="yes"]').first()).toBeVisible();
  await page.getByTestId("undo").click();

  // A pension's own date, and a pension that pays an income.
  await page.getByTestId("pot-edit").click();
  await page.getByTestId("pot-accessDate").fill("2035-01-01");
  await page.getByTestId("pot-save").click();
  await expect(page.getByTestId("pension-pot")).toContainText("Can be used from 01/01/2035");
  await page.getByTestId("income-add").click();
  await page.getByTestId("income-save").click();
  await expect(page.getByTestId("income-error")).toBeVisible();
  await page.getByTestId("income-name").fill("SYNTHETIC annuity");
  await page.getByTestId("income-annualAmount").fill("3000");
  await page.getByTestId("income-from").fill("2040-01-01");
  await page.getByTestId("income-save").click();
  await expect(page.getByTestId("pension-income")).toHaveCount(2);

  const [download] = await Promise.all([page.waitForEvent("download"), page.getByTestId("retirement-export").click()]);
  expect(download.suggestedFilename()).toBe("retirement-plan-2026-12-27.csv");
  const csv = await readFile(await download.path(), "utf8");
  expect(csv).toContain("An estimate, not a prediction or advice.");
  expect(csv).toContain("Higher inflation,2027/28");
});

test("tax years: see the figures, export a year, correct it, import it and go back", async ({ page }) => {
  await start(page);
  await page.getByTestId("tab-years").click();
  await expect(page.getByTestId("tax-year")).toHaveCount(3);
  const current = page.getByTestId("tax-year").filter({ has: page.getByRole("heading", { name: /2026\/27/ }) });
  await expect(current).toContainText("Built in");
  await current.locator("summary").click();
  await expect(current.getByTestId("tax-year-figures")).toContainText("£12,570");

  const [download] = await Promise.all([page.waitForEvent("download"), current.getByTestId("tax-export-csv").click()]);
  const csv = await readFile(await download.path(), "utf8");
  const broken = csv.replace(/^(Income tax,Basic rate,)20/m, "$1lots");
  await page.getByTestId("tax-file").setInputFiles({ name: "broken.csv", mimeType: "text/csv", buffer: Buffer.from(broken) });
  await expect(page.getByTestId("tax-refused")).toBeVisible();
  await expect(page.getByTestId("tax-import")).toHaveCount(0);
  await page.getByTestId("tax-cancel").click();

  const fixed = csv.replace(/^(Income tax,Basic rate,)20/m, "$121");
  await page.getByTestId("tax-file").setInputFiles({ name: "fixed.csv", mimeType: "text/csv", buffer: Buffer.from(fixed) });
  await expect(page.locator('[data-testid="tax-preview-row"][data-changed="yes"]')).toHaveCount(1);
  const before = async () => {
    await page.getByTestId("tab-pay").click();
    return pounds(await person(page, "SYNTHETIC Adult A").getByTestId("pay-tax").textContent());
  };
  await page.getByTestId("tax-import").click();
  await expect(current).toContainText("Imported by you");
  const dearer = await before();
  await page.getByTestId("tab-years").click();
  await current.getByTestId("tax-remove").click();
  await expect(current).toContainText("Built in");
  expect(dearer).toBeGreaterThan(await before());
});

test("every tab fits a narrow window without sideways scrolling", async ({ page }) => {
  await start(page);
  await page.setViewportSize({ width: 390, height: 844 });
  for (const tab of ["pay", "choices", "retirement", "years"]) {
    await page.getByTestId(`tab-${tab}`).click();
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), tab).toBeLessThanOrEqual(0);
  }
});
