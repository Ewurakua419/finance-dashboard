import { readFile } from "node:fs/promises";
import { expect, test, type Page } from "@playwright/test";
import { monthlyStatements, ordinaryMonth } from "../synthetic/cashflow";
import { lloyds, templateStatement } from "../synthetic/household";
import { installFakeFsa } from "./support/fake-fsa";

/**
 * Phase 8 browser tests: children, goals and milestones (PRD §11.6),
 * household inflation (§11.2), the forward cash flow (§11.1) and savings
 * projections (§11.5) through the real UI against the exact build. Every
 * entry is SYNTHETIC and typed by hand. Every request is recorded and none
 * may leave the computer.
 */

const PASS = "harbour lantern quartz meadow";
test.describe.configure({ timeout: 180_000 });

const offOrigin: string[] = [];
const iso = (d: Date) => d.toISOString().slice(0, 10);
const monthsAhead = (n: number, day = 15) => {
  const d = new Date();
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() + n);
  d.setUTCDate(day);
  return iso(d);
};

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
  await nav(page, "Goals & plans");
  await expect(page.getByRole("heading", { level: 1, name: "Goals & plans" })).toBeVisible();
}

/** A child, their school goal and two milestones in one step. */
async function guidedSchoolPlan(page: Page) {
  await page.getByTestId("plan-guided").click();
  const form = page.getByTestId("guided-form");
  await form.getByTestId("guided-who").selectOption("new");
  await form.getByTestId("guided-child-name").fill("SYNTHETIC Ama");
  await form.getByTestId("goal-name").fill("SYNTHETIC secondary school");
  await form.getByTestId("guided-step-0-name").fill("SYNTHETIC enrolment fee");
  await form.getByTestId("guided-step-0-amount").fill("1000");
  await form.getByTestId("guided-step-0-date").fill(monthsAhead(6));
  await form.getByTestId("guided-add-step").click();
  await form.getByTestId("guided-step-1-name").fill("SYNTHETIC term fees");
  await form.getByTestId("guided-step-1-amount").fill("2000");
  await form.getByTestId("guided-step-1-frequency").selectOption("termly");
  await form.getByTestId("guided-step-1-date").fill(monthsAhead(8, 1));
  // Three terms: months 8, 12 and 16.
  await form.getByTestId("guided-step-1-until").fill(monthsAhead(17, 1));
  await form.getByTestId("guided-save").click();
  await expect(page.getByTestId("goals-message")).toContainText('Goal "SYNTHETIC secondary school" planned with 2 milestones.');
}

test.afterEach(() => {
  expect(offOrigin, "every request stays on this computer").toEqual([]);
});

test("§11.6: plan a child's goal step by step, set money aside for it, see what's still needed, and remove safely", async ({ page }) => {
  await start(page);
  await expect(page.getByTestId("goals-empty")).toBeVisible();
  await guidedSchoolPlan(page);

  const child = page.getByTestId("child-section");
  await expect(child).toHaveAttribute("data-child", "SYNTHETIC Ama");
  const goal = page.getByTestId("goal-card");
  await expect(goal.getByTestId("milestone-row")).toHaveCount(2);
  // £1,000 + 3 × £2,000, with household inflation not set (shown at today's prices).
  await expect(goal.getByTestId("goal-cost")).toHaveText("£7,000.00");
  await expect(goal.getByTestId("goal-note").first()).toContainText("Household inflation isn't set");
  await expect(page.getByTestId("goals-education-still-needed")).toHaveText("£7,000.00");

  // Set money aside for this goal: it's allocated in one step.
  await goal.getByTestId("goal-set-aside-amount").fill("2500");
  await goal.getByTestId("goal-set-aside").click();
  await expect(page.getByTestId("goals-message")).toContainText("£2,500.00 set aside for SYNTHETIC secondary school");
  await expect(goal.getByTestId("goal-saved")).toHaveText("£2,500.00");
  await expect(goal.getByTestId("goal-still-needed")).toContainText("£4,500.00");
  await expect(page.getByTestId("child-still-needed")).toContainText("£4,500.00");
  await goal.getByText("Payments and how they're funded").click();
  await expect(goal.getByTestId("goal-payment")).toHaveCount(4);
  await expect(goal.getByTestId("goal-payment").first()).toHaveAttribute("data-uncovered", "no");

  // It shows in Assets & debts as money set aside, and on the Overview.
  await nav(page, "Assets & debts");
  await page.getByTestId("tab-set-aside").click();
  await expect(page.getByTestId("earmark-row")).toContainText("SYNTHETIC secondary school");
  await nav(page, "Overview");
  await expect(page.getByTestId("overview-education-needed")).toContainText("£4,500.00");

  // Removing the child keeps the goal, as a household goal.
  await nav(page, "Goals & plans");
  await page.getByTestId("child-remove").click();
  await expect(page.getByTestId("goals-message")).toContainText("SYNTHETIC Ama removed.");
  await expect(page.getByTestId("household-section").getByTestId("goal-card")).toHaveCount(1);
  await page.getByTestId("undo").click();
  await expect(page.getByTestId("child-section")).toHaveCount(1);

  // Removing the goal keeps its milestones (unlinked) and the money set aside.
  await page.getByTestId("goal-remove").click();
  await expect(page.getByTestId("unlinked-section").getByTestId("milestone-row")).toHaveCount(2);
  await nav(page, "Assets & debts");
  await page.getByTestId("tab-set-aside").click();
  await expect(page.getByTestId("earmark-row")).toHaveCount(1);
});

test("§11.6: add a child, goal and milestone separately, with a target, filters and status", async ({ page }) => {
  await start(page);
  await page.getByTestId("add-child").click();
  await page.getByTestId("child-name").fill("SYNTHETIC Kojo");
  await page.getByTestId("child-year").fill("2020");
  await page.getByTestId("child-save").click();
  await page.getByTestId("child-add-goal").click();
  const form = page.getByTestId("goal-form");
  await form.getByTestId("goal-name").fill("SYNTHETIC university");
  await form.getByTestId("goal-target").fill("12000");
  await form.getByTestId("goal-target-date").fill(monthsAhead(30));
  await form.getByTestId("goal-price-basis").selectOption("quoted");
  await form.getByTestId("goal-monthly").fill("100");
  await form.getByTestId("goal-save").click();
  const goal = page.getByTestId("goal-card");
  await expect(goal.getByTestId("goal-cost")).toHaveText("£12,000.00");
  // 29 month-end savings of £100 before the target date.
  await expect(goal).toContainText("£100.00 a month");
  await expect(goal.getByTestId("goal-still-needed")).toContainText("£9,100.00");

  // A separate household goal, then filter to it.
  await page.getByTestId("add-goal").click();
  await page.getByTestId("goal-form").getByTestId("goal-name").fill("SYNTHETIC house deposit");
  await page.getByTestId("goal-form").getByTestId("goal-kind").selectOption("home");
  await page.getByTestId("goal-form").getByTestId("goal-target").fill("30000");
  await page.getByTestId("goal-form").getByTestId("goal-target-date").fill(monthsAhead(48));
  await page.getByTestId("goal-form").getByTestId("goal-save").click();
  await page.getByTestId("goals-filter-who").selectOption("household");
  await expect(page.getByTestId("child-section")).toHaveCount(0);
  await expect(page.getByTestId("goal-card")).toHaveCount(1);
  await page.getByTestId("goals-filter-who").selectOption("all");

  // A milestone added on its own can be linked later.
  await page.getByTestId("add-milestone").click();
  const ms = page.getByTestId("milestone-form");
  await ms.getByTestId("milestone-name").fill("SYNTHETIC gift");
  await ms.getByTestId("milestone-amount").fill("150");
  await ms.getByTestId("milestone-date").fill(monthsAhead(3));
  await ms.getByTestId("milestone-save").click();
  await expect(page.getByTestId("unlinked-section")).toContainText("SYNTHETIC gift");

  // A repeating milestone without its last date is refused with a plain message.
  await page.getByTestId("add-milestone").click();
  await page.getByTestId("milestone-form").getByTestId("milestone-name").fill("SYNTHETIC clubs");
  await page.getByTestId("milestone-form").getByTestId("milestone-amount").fill("30");
  await page.getByTestId("milestone-form").getByTestId("milestone-frequency").selectOption("monthly");
  await page.getByTestId("milestone-form").getByTestId("milestone-date").fill(monthsAhead(1));
  await page.getByTestId("milestone-form").getByTestId("milestone-save").click();
  await expect(page.getByTestId("goals-error")).toContainText("Enter the date of the last payment.");
  await page.getByTestId("milestone-cancel").click();

  // Archive, then show it again.
  await page.locator('[data-goal="SYNTHETIC house deposit"]').getByTestId("goal-archive").click();
  await expect(page.locator('[data-goal="SYNTHETIC house deposit"]')).toHaveCount(0);
  await page.getByTestId("goals-show-all").check();
  await expect(page.locator('[data-goal="SYNTHETIC house deposit"]')).toHaveAttribute("data-status", "archived");
});

test("§11.2: household inflation grows today's-price costs; a blank rate is 'not set'", async ({ page }) => {
  await start(page);
  await guidedSchoolPlan(page);
  await page.getByTestId("tab-assumptions").click();
  await expect(page.getByTestId("assumptions-rate")).toHaveValue("");
  await page.getByTestId("assumptions-rate").fill("5");
  await page.getByTestId("assumptions-add-period").click();
  await page.getByTestId("assumptions-period-0-from").fill(monthsAhead(12, 1));
  await page.getByTestId("assumptions-period-0-rate").fill("2.5");
  await page.getByTestId("assumptions-save").click();
  await expect(page.getByTestId("assumptions-message")).toContainText("Assumptions saved.");

  await page.getByTestId("tab-goals").click();
  const goal = page.getByTestId("goal-card");
  await expect(goal.getByTestId("goal-note")).toHaveCount(0);
  const cost = await goal.getByTestId("goal-cost").innerText();
  expect(Number(cost.replace(/[£,]/g, ""))).toBeGreaterThan(7000);
  await expect(goal).toContainText(/Household rate, 5% a year \(changing from \d{2}\/\d{2}\/\d{4}\)/);

  // Later rates need a household rate.
  await page.getByTestId("tab-assumptions").click();
  await page.getByTestId("assumptions-rate").fill("");
  await page.getByTestId("assumptions-save").click();
  await expect(page.getByTestId("assumptions-error")).toContainText("Set the household rate before adding later changes to it.");
});

test("§11.1: planned costs in the forward cash flow, the first shortfall, both bases, and CSV export", async ({ page }) => {
  await start(page);
  await page.getByTestId("tab-costs").click();
  await expect(page.getByTestId("planned-empty")).toBeVisible();
  await page.getByTestId("planned-add").click();
  const form = page.getByTestId("planned-form");
  await form.getByTestId("planned-name").fill("SYNTHETIC roof repair");
  await form.getByTestId("planned-amount").fill("5000");
  await form.getByTestId("planned-frequency").selectOption("once");
  await form.getByTestId("planned-start").fill(monthsAhead(2));
  await form.getByTestId("planned-save").click();
  await page.getByTestId("planned-add").click();
  await page.getByTestId("planned-form").getByTestId("planned-name").fill("SYNTHETIC tutoring income");
  await page.getByTestId("planned-form").getByTestId("planned-in").check();
  await page.getByTestId("planned-form").getByTestId("planned-amount").fill("400");
  await page.getByTestId("planned-form").getByTestId("planned-start").fill(monthsAhead(1, 28));
  // Essential or flexible is only asked about costs.
  await expect(page.getByTestId("planned-form").getByTestId("planned-flexibility")).toHaveCount(0);
  await page.getByTestId("planned-form").getByTestId("planned-save").click();
  await page.getByTestId("planned-add").click();
  await page.getByTestId("planned-form").getByTestId("planned-name").fill("SYNTHETIC water bill");
  await page.getByTestId("planned-form").getByTestId("planned-amount").fill("120");
  await page.getByTestId("planned-form").getByTestId("planned-frequency").selectOption("quarterly");
  await page.getByTestId("planned-form").getByTestId("planned-start").fill(monthsAhead(1, 10));
  await page.getByTestId("planned-form").getByTestId("planned-save").click();
  await expect(page.getByTestId("planned-row")).toHaveCount(3);
  await expect(page.locator('[data-testid="planned-row"][data-direction="in"]')).not.toContainText("Essential");

  await page.getByTestId("tab-forecast").click();
  // Normal-month basis without months chosen: it says what to do.
  await expect(page.getByTestId("forecast-warnings")).toContainText("Choose the months and method for everyday spending");
  await page.getByTestId("forecast-basis-entered").check();
  await expect(page.getByTestId("forecast-message")).toContainText("Showing only what you enter");
  await expect(page.getByTestId("forecast-start")).toHaveText("£0.00");
  // Month 1: +£400 tutoring −£120 water; month 2: +£400 tutoring −£5,000 roof.
  await expect(page.getByTestId("forecast-shortfall")).not.toHaveText("None");
  await expect(page.getByTestId("forecast-lowest")).toHaveText("-£4,320.00");
  await expect(page.getByTestId("forecast-year-gap").first()).not.toHaveText("—");
  await expect(page.getByTestId("forecast-sinking")).toContainText("£40.00");
  await expect(page.getByTestId("forecast-month").first()).toContainText("Rest of");

  const [download] = await Promise.all([page.waitForEvent("download"), page.getByTestId("forecast-export").click()]);
  expect(download.suggestedFilename()).toMatch(/^forward-cash-flow-\d{4}-\d{2}-\d{2}\.csv$/);
  const text = await readFile(await download.path(), "utf8");
  expect(text).toContain("SYNTHETIC roof repair");
  expect(text).toContain("-5000.00");
  await expect(page.getByTestId("forecast-message")).toContainText("not encrypted");

  // The Overview shows the low point ahead.
  await nav(page, "Overview");
  await expect(page.getByTestId("overview-forecast-shortfall")).not.toContainText("None");
});

test("§11.5: a savings projection matches the PRD formula", async ({ page }) => {
  await start(page);
  await page.getByTestId("tab-projections").click();
  await page.getByTestId("projection-start").fill("10000");
  await page.getByTestId("projection-monthly").fill("100");
  await page.getByTestId("projection-return").fill("5");
  await page.getByTestId("projection-years").fill("10");
  await page.getByTestId("projection-inflation").fill("2");
  // P(1+m)^n + C((1+m)^n − 1)/m with m = 1.05^(1/12) − 1, n = 120.
  await expect(page.getByTestId("projection-nominal")).toHaveText("£31,725.26");
  await expect(page.getByTestId("projection-contributions")).toHaveText("£12,000.00");
  await expect(page.getByTestId("projection-growth")).toHaveText("£9,725.26");
  await expect(page.getByTestId("projection-real-return")).toContainText("2.94%");
  await page.getByTestId("projection-years").fill("0");
  await expect(page.getByTestId("projection-error")).toContainText("between 1 and 60 years");
});

test("§11.1: a confirmed payment due since the last statement is counted and marked", async ({ page }) => {
  // Statements end on 31 December 2026; the mortgage is due on 1 January 2027, today.
  await page.clock.setFixedTime(new Date("2027-01-01T12:00:00Z"));
  await start(page);
  await nav(page, "Statements & accounts");
  const statements = monthlyStatements(lloyds, ["2026-09", "2026-10", "2026-11", "2026-12"].map((m) => ordinaryMonth(m)), "4000.00");
  await page.getByTestId("statement-file-input").setInputFiles(statements.map((s, i) => ({ name: `synthetic-${i}.csv`, mimeType: "text/csv", buffer: Buffer.from(templateStatement(s)) })));
  await expect(page.getByTestId("statement-row")).toHaveCount(4, { timeout: 20_000 });
  await nav(page, "Cash flow");
  await page.getByTestId("tab-regular").click();
  await page.getByRole("row").filter({ hasText: /MORTGAGE/i }).first().getByRole("button", { name: /^Confirm/ }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toBeVisible();
  await dialog.locator('button[type="submit"]').click();
  await expect(dialog).toBeHidden();

  await nav(page, "Goals & plans");
  await page.getByTestId("tab-forecast").click();
  await expect(page.getByTestId("forecast-due-note")).toContainText("includes 1 item due since your last statements (-£900.00 in all)");
  const january = page.locator('[data-month="2027-01"]');
  await january.locator("summary").click();
  await expect(january.getByTestId("forecast-due")).toHaveCount(1);
  await expect(january).toContainText("01/01/2027");
  await expect(page.locator('[data-month="2027-02"]').getByTestId("forecast-due")).toHaveCount(0);
});
