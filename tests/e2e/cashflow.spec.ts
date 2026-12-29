import { expect, test, type Page } from "@playwright/test";
import { lloyds, templateStatement } from "../synthetic/household";
import { monthlyStatements, ordinaryMonth } from "../synthetic/cashflow";
import { installFakeFsa } from "./support/fake-fsa";

/**
 * Phase 6 browser tests: cash flow and resilience (PRD §8) through the real
 * UI against the exact build. Four SYNTHETIC monthly statements (fake
 * 9999xxxx account number) that each reconcile. Every request is recorded
 * and none may leave the computer: every figure is worked out on this device.
 */

const PASS = "harbour lantern quartz meadow";
test.describe.configure({ timeout: 120_000 });

const offOrigin: string[] = [];
const MONTHS = ["2026-01", "2026-02", "2026-03", "2026-04"];

async function start(page: Page) {
  offOrigin.length = 0;
  page.on("request", (request) => {
    const url = new URL(request.url());
    if (!["127.0.0.1", "localhost"].includes(url.hostname) && url.protocol !== "data:" && url.protocol !== "blob:") offOrigin.push(request.url());
  });
  await page.addInitScript(installFakeFsa);
  await page.goto("/");
  await page.getByTestId("new-workspace").click();
  const dialog = page.getByTestId("new-workspace-dialog");
  await page.getByTestId("new-passphrase").fill(PASS);
  await page.getByTestId("confirm-passphrase").fill(PASS);
  await page.getByTestId("ack-recovery").check();
  await dialog.getByRole("button", { name: "Create workspace" }).click();
  await expect(dialog).toBeHidden({ timeout: 20_000 });
  await nav(page, "Statements & accounts");
  await expect(page.getByTestId("statements-section")).toBeVisible();
  const statements = monthlyStatements(
    lloyds,
    MONTHS.map((m) => ordinaryMonth(m, m === "2026-02" ? [{ date: `${m}-20`, description: "IKEA SYNTHETIC SOFA", out: "600.00", type: "DEB" }] : [])),
    "1000.00",
  );
  await page.getByTestId("statement-file-input").setInputFiles(
    statements.map((s, i) => ({ name: `lloyds-${MONTHS[i]}.csv`, mimeType: "text/csv", buffer: Buffer.from(templateStatement(s)) })),
  );
  await expect(page.getByTestId("statement-row")).toHaveCount(4, { timeout: 20_000 });
  await nav(page, "Cash flow");
  await expect(page.getByRole("heading", { level: 1, name: "Cash flow" })).toBeVisible();
}

test.afterEach(() => {
  expect(offOrigin, "every request stays on this computer").toEqual([]);
});

const nav = (page: Page, name: string) => page.getByRole("navigation").getByRole("link", { name, exact: true }).click();

test("§8.1–8.3: use of income, the bridge to bank cash, and cash in & out per account", async ({ page }) => {
  await start(page);

  // Use of income: every month has its statement, so there are monthly figures for the same months.
  await expect(page.getByTestId("use-GBP")).toBeVisible();
  await expect(page.getByTestId("monthly-cards")).toBeVisible();
  await expect(page.getByTestId("use-table")).toBeVisible();

  // The bridge explains the bank change exactly: 4 × (3000 − 900 − 400 − 10.99 − 300) − 600 = 4956.04.
  await expect(page.getByTestId("bridge-table")).toBeVisible();
  await expect(page.getByTestId("bridge-bank")).toContainText("£4,956.04");

  // Narrow the period to one month.
  await page.getByTestId("use-period-from").selectOption("2026-03");
  await page.getByTestId("use-period-to").selectOption("2026-03");
  await expect(page.getByTestId("bridge-bank")).toContainText("£1,389.01");

  // Cash in & out: the statement balances, opening and closing, per account.
  await page.getByTestId("tab-cash").click();
  await expect(page.getByTestId("cash-accounts")).toBeVisible();
  await expect(page.getByTestId("cash-account")).toHaveCount(1);
  await expect(page.getByTestId("cash-account")).toContainText("£1,000.00");
  await expect(page.getByTestId("cash-account")).toContainText("£5,956.04");
});

test("§8.4: regular payments are detected, confirmed by the owner, and expected dates are estimates", async ({ page }) => {
  await start(page);
  await page.getByTestId("tab-regular").click();
  const netflix = page.getByTestId("regular-row").filter({ hasText: "NETFLIX" });
  await expect(netflix).toHaveAttribute("data-status", "detected");
  await expect(netflix).toContainText("Monthly");
  await expect(netflix).toContainText("£131.88"); // a year: 12 × 10.99

  await netflix.getByTestId("regular-confirm").click();
  const dialog = page.getByTestId("series-dialog");
  await dialog.getByTestId("series-name").fill("Netflix");
  await dialog.getByTestId("series-save").click();
  await expect(dialog).toBeHidden();
  await expect(page.getByTestId("regular-message")).toContainText("Netflix");
  const confirmed = page.getByTestId("regular-row").filter({ has: page.getByRole("rowheader", { name: /^Netflix/ }) });
  await expect(confirmed).toHaveAttribute("data-status", "confirmed");
  // Other payments can now be merged into it ("Same as… Netflix").
  await expect(page.getByTestId("regular-row").filter({ hasText: "TESCO" }).getByTestId("regular-merge")).toContainText("Netflix");

  // A wrongly detected one can be marked not regular, and it leaves the list.
  const tesco = page.getByTestId("regular-row").filter({ hasText: "TESCO" });
  await tesco.getByTestId("regular-one-off").click();
  await expect(page.getByTestId("regular-row").filter({ hasText: "TESCO" })).toHaveCount(0);
  await page.getByTestId("regular-show-stopped").check();
  await expect(page.getByTestId("regular-row").filter({ hasText: "TESCO" })).toHaveAttribute("data-status", "one-off");

  // Change threshold is the owner's.
  await page.getByTestId("regular-threshold").fill("25");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByTestId("regular-message")).toHaveText("Threshold saved.");
});

test("§8.5: no normal figures until the owner chooses months and method; one-off spending is tagged and left out", async ({ page }) => {
  await start(page);
  await page.getByTestId("tab-patterns").click();
  await expect(page.getByTestId("patterns-choose")).toBeVisible();
  await expect(page.getByTestId("patterns-GBP")).toHaveCount(0);

  await page.getByTestId("patterns-method-window").selectOption("3");
  await expect(page.getByTestId("patterns-choose")).toBeVisible(); // still no default method
  await page.getByTestId("patterns-method-method").selectOption("median");
  await expect(page.getByTestId("patterns-GBP")).toBeVisible();
  await expect(page.getByTestId("patterns-basis")).toContainText("Median of 3 complete months");

  // The sofa is spent once: not typed yet until the owner says what it is.
  const sofa = page.getByTestId("patterns-untyped-row").filter({ hasText: "IKEA SYNTHETIC SOFA" });
  await sofa.getByTestId("pattern-tag").selectOption("exceptional");
  await expect(page.getByTestId("patterns-message")).toContainText("Tagged exceptional or one-off");
  await expect(page.getByTestId("patterns-actual-exceptional")).toHaveText("£600.00");
  await expect(page.getByTestId("patterns-items-row").filter({ hasText: "IKEA SYNTHETIC SOFA" })).toHaveCount(1);

  // A payee tag, then removed.
  const tescoRow = page.getByTestId("patterns-untyped-row").first();
  await expect(tescoRow).toBeVisible();
  await tescoRow.getByTestId("pattern-every").check();
  await tescoRow.getByTestId("pattern-tag").selectOption("routine");
  await expect(page.getByTestId("tag-rule")).toHaveCount(1);
  await page.getByTestId("tag-rule-remove").click();
  await expect(page.getByTestId("tag-rules-none")).toBeVisible();
});

test("§8.6: essential cover uses statement balances, deducts money set aside, and accepts the owner's own amount", async ({ page }) => {
  await start(page);
  await page.getByTestId("tab-cover").click();
  await expect(page.getByTestId("cover-choose")).toBeVisible();

  // The owner's own monthly amount: £1,000 a month; cash £5,956.04 → 6.0 months.
  await page.getByTestId("cover-own").fill("1000.00");
  await page.getByTestId("cover-own-save").click();
  await expect(page.getByTestId("cover-months")).toContainText("6.0 months");
  await expect(page.getByTestId("cover-account").filter({ hasText: "SYNTHETIC Lloyds current" })).toHaveAttribute("data-included", "true");

  // Money set aside is deducted once: £956.04 → £5,000 left → 5.0 months.
  await page.getByTestId("cover-reserve-amount").fill("956.04");
  await page.getByTestId("cover-reserve-note").fill("Tax bill");
  await page.getByTestId("cover-reserve-add").click();
  await expect(page.getByTestId("cover-reserve")).toHaveCount(1);
  await expect(page.getByTestId("cover-months")).toContainText("5.0 months");

  // Marking the only account as not available now: not available, with the reason.
  await page.getByTestId("cover-available").uncheck();
  await expect(page.getByTestId("cover-reason")).toContainText("Not available");
  await page.getByTestId("cover-available").check();

  // A scenario needs the months and method, because income comes from history.
  await page.getByTestId("cover-stress-essential").fill("25");
  await expect(page.getByTestId("cover-stress-choose")).toBeVisible();
  await page.getByTestId("cover-method-window").selectOption("3");
  await page.getByTestId("cover-method-method").selectOption("mean");
  await expect(page.getByTestId("cover-stress")).toContainText("With no income at all: 4.0 months at £1,250.00 a month");

  // Back to history.
  await page.getByTestId("cover-own-clear").click();
  await expect(page.getByTestId("cover-message")).toHaveText("History is used again.");

  // The Overview shows the monthly cards and links here.
  await nav(page, "Overview");
  await expect(page.getByTestId("overview-cashflow")).toBeVisible();
  await expect(page.getByTestId("overview-cashflow").getByRole("link", { name: /months your cash covers/ })).toBeVisible();
});
