import { expect, test, type Page } from "@playwright/test";
import { lloyds, templateStatement } from "../synthetic/household";
import { installFakeFsa } from "./support/fake-fsa";

/**
 * Phase 5 browser tests: categories, rules, splits, giving and support,
 * needs attention and monthly amounts (PRD §6, I-4A), through the real UI
 * against the exact build. Every file is SYNTHETIC (fake 9999xxxx account
 * numbers). Every request is recorded and none may leave the computer:
 * categorising happens on this device.
 */

const PASS = "tulip canyon mortar velvet";
test.describe.configure({ timeout: 90_000 });

const offOrigin: string[] = [];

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
  await page.getByRole("link", { name: "Statements & accounts" }).first().click();
  await expect(page.getByTestId("statements-section")).toBeVisible();
  await page.getByTestId("statement-file-input").setInputFiles([
    {
      name: "lloyds.csv",
      mimeType: "text/csv",
      buffer: Buffer.from(
        templateStatement(
          lloyds([
            { date: "2026-03-01", description: "SYNTHETIC EMPLOYER LTD SALARY", in: "2000.00", type: "BGC" },
            { date: "2026-03-02", description: "OXFAM GB", out: "10.00", type: "DD" },
            { date: "2026-03-03", description: "TESCO STORES 9999", out: "90.00", type: "DEB" },
            { date: "2026-03-07", description: "SYNTHETIC K MENSAH", out: "50.00", type: "FPO" },
            { date: "2026-03-10", description: "WORLDREMIT SYNTHETIC", out: "150.00", type: "DEB" },
            { date: "2026-03-21", description: "SYNTHETIC K MENSAH", out: "70.00", type: "FPO" },
          ]),
        ),
      ),
    },
  ]);
  await expect(page.getByTestId("statement-row")).toHaveCount(1);
  await nav(page, "Income & spending");
  await expect(page.getByTestId("transaction-row")).toHaveCount(6);
}

test.afterEach(() => {
  expect(offOrigin, "every request stays on this computer").toEqual([]);
});

const nav = (page: Page, name: string) => page.getByRole("navigation").getByRole("link", { name, exact: true }).click();
const row = (page: Page, description: string) => page.getByTestId("transaction-row").filter({ hasText: description });

test("I-4A: categories are automatic when sure, remembered for similar payments, split, and giving counts once", async ({ page }) => {
  await start(page);

  // Recognised payees are categorised automatically; a payment to a person is never guessed.
  await expect(row(page, "TESCO STORES 9999").getByTestId("category-name")).toHaveText("Groceries");
  await expect(row(page, "OXFAM GB").getByTestId("category-name")).toHaveText("Charity");
  await expect(row(page, "SYNTHETIC K MENSAH").first().getByTestId("category-name")).toHaveText("No category yet");
  await expect(row(page, "SYNTHETIC EMPLOYER LTD SALARY").getByTestId("row-suggestion")).toContainText("Salary");

  // Choose once and remember: the other payment to the same person follows, after a preview.
  await row(page, "SYNTHETIC K MENSAH").first().getByTestId("choose-category").click();
  const dialog = page.getByTestId("category-dialog");
  await dialog.getByTestId("category-select").selectOption({ label: "Family support › Family support — Ghana" });
  await dialog.getByTestId("scope-remember").check();
  await expect(dialog.getByTestId("rule-editor")).toBeVisible();
  await expect(dialog.getByTestId("rule-payee")).toHaveValue(/K MENSAH/);
  await expect(dialog.getByTestId("rule-preview")).toBeVisible();
  await dialog.getByTestId("category-save").click();
  await expect(dialog).toBeHidden();
  await expect(page.getByTestId("transactions-notice")).toContainText("remembered for similar payments");
  for (const r of await row(page, "SYNTHETIC K MENSAH").all()) await expect(r.getByTestId("category-name")).toContainText("Family support — Ghana");

  // Split one shop: £60 groceries, £30 decided later.
  await row(page, "TESCO STORES 9999").getByTestId("choose-category").click();
  await page.getByTestId("open-split").click();
  const split = page.getByTestId("split-editor");
  await split.getByLabel("Part 1 amount").fill("60.00");
  await expect(split.getByTestId("split-remaining")).toContainText("£30.00 still to allocate.");
  await split.getByLabel("Part 2 amount").fill("40.00");
  await expect(split.getByTestId("split-remaining")).toContainText("£10.00 too much.");
  await expect(split.getByTestId("split-save")).toBeDisabled();
  await split.getByLabel("Part 2 amount").fill("30.00");
  await expect(split.getByTestId("split-remaining")).toHaveText("The parts add up exactly.");
  await split.getByTestId("split-save").click();
  await expect(split).toBeHidden();
  await expect(row(page, "TESCO STORES 9999").getByTestId("split-summary")).toBeVisible();

  // Giving and support: charity £10 + family £120, no confirmed income yet.
  await page.getByTestId("tab-giving").click();
  await expect(page.getByTestId("giving-total")).toHaveText("£130.00");
  await expect(page.getByTestId("giving-share")).toContainText("No confirmed income");
  await expect(page.getByTestId("giving-by-category")).toContainText("Family support");

  // Needs attention: the salary to confirm, the remittance's purpose, the open split part.
  await page.getByTestId("tab-attention").click();
  await expect(page.getByTestId("attention-income-uncertain")).toContainText("SYNTHETIC EMPLOYER LTD SALARY");
  await expect(page.getByTestId("attention-purpose")).toContainText("WORLDREMIT SYNTHETIC");
  await expect(page.getByTestId("attention-split-unresolved")).toContainText("TESCO STORES 9999");
  await page.getByTestId("attention-income-uncertain").getByTestId("attention-accept").click();
  await expect(page.getByTestId("attention-income-uncertain")).toHaveCount(0);

  // Income now confirmed: giving is 130 / 2000 = 6.5% of income.
  await page.getByTestId("tab-giving").click();
  await expect(page.getByTestId("giving-share")).toHaveText("6.5%");

  // Undo reverses the acceptance in one step.
  await page.getByTestId("undo").click();
  await expect(page.getByTestId("giving-share")).toContainText("No confirmed income");

  // The rule is listed on Categories & rules.
  await page.getByTestId("tab-categories").click();
  await expect(page.getByTestId("rule-row")).toHaveCount(1);
  await expect(page.getByTestId("rule-row")).toContainText("Family support — Ghana");
  expect(await page.content()).not.toContain("99990001");
});

test("the owner adds a category, sets a monthly amount and sees it beside actual spending, here and on the Overview", async ({ page }) => {
  await start(page);
  await page.getByTestId("tab-categories").click();

  await page.getByTestId("new-category-name").fill("SYNTHETIC hobbies");
  await page.getByTestId("new-category-group").selectOption("living");
  await page.getByTestId("add-category").click();
  await expect(page.getByTestId("setup-message")).toContainText('Category "SYNTHETIC hobbies" added.');
  await page.getByTestId("category-group-living").locator("summary").click();
  await expect(page.getByTestId("category-group-living")).toContainText("SYNTHETIC hobbies");

  await page.getByTestId("budget-category").selectOption({ label: "Groceries" });
  await page.getByTestId("budget-amount").fill("100");
  await page.getByTestId("budget-from").fill("2026-03");
  await page.getByTestId("save-budget").click();
  await expect(page.getByTestId("budget-list")).toContainText("Groceries: £100.00 a month from Mar-26");

  await page.getByTestId("tab-spending").click();
  await expect(page.getByTestId("spending-table")).toContainText("Groceries");
  await page.getByTestId("budget-month").selectOption("2026-03");
  await expect(page.getByTestId("budget-table")).toContainText("£10.00 less than your monthly amount");

  await nav(page, "Overview");
  await page.getByTestId("money-period").selectOption("2026-03");
  await expect(page.getByTestId("overview-top-categories")).toContainText("Groceries");
  await expect(page.getByTestId("overview-budgets")).toContainText("£10.00 less than your monthly amount");
  await expect(page.getByTestId("overview-giving")).toContainText("£10.00");
  await expect(page.getByTestId("overview-needs-attention")).toContainText("need a decision");
  await page.getByTestId("overview-needs-attention").getByRole("link", { name: "Review them" }).click();
  await expect(page.getByTestId("tab-attention")).toHaveAttribute("aria-selected", "true");
});

test("re-running built-in categories shows what would change and never touches the owner's choices", async ({ page }) => {
  await start(page);
  await row(page, "TESCO STORES 9999").getByTestId("choose-category").click();
  await page.getByTestId("category-select").selectOption({ label: "Housing" });
  await page.getByTestId("category-save").click();
  await expect(row(page, "TESCO STORES 9999").getByTestId("category-name")).toHaveText("Housing");

  await page.getByTestId("tab-categories").click();
  await page.getByTestId("rerun-preview").click();
  await expect(page.getByTestId("rerun-summary")).toContainText("Nothing to change.");

  await page.getByTestId("tab-transactions").click();
  await expect(row(page, "TESCO STORES 9999").getByTestId("category-name")).toHaveText("Housing");
});
