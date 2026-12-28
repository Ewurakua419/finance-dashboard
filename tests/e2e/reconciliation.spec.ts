import { expect, test, type Page } from "@playwright/test";
import { hsbcCard, lloyds, templateStatement } from "../synthetic/household";
import { installFakeFsa } from "./support/fake-fsa";

/**
 * Phase 4 browser tests: matching between accounts (I-4), statement
 * reconciliation (PRD §7) and its exports, through the real UI against the
 * exact build. Every file is SYNTHETIC (fake 9999xxxx account numbers). Every
 * request is recorded and none may leave the computer.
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
}

test.afterEach(() => {
  expect(offOrigin, "every request stays on this computer, exports included").toEqual([]);
});

const csv = (name: string, text: string) => ({ name, mimeType: "text/csv", buffer: Buffer.from(text) });
const upload = (page: Page, ...files: ReturnType<typeof csv>[]) => page.getByTestId("statement-file-input").setInputFiles(files);
const nav = (page: Page, name: string) => page.getByRole("navigation").getByRole("link", { name, exact: true }).click();

const CARD = csv(
  "card.csv",
  templateStatement(
    hsbcCard([
      { date: "2026-03-03", description: "SYNTHETIC GROCER", out: "300.00" },
      { date: "2026-03-09", description: "SYNTHETIC BOOKSHOP", out: "200.00" },
      { date: "2026-04-11", description: "PAYMENT RECEIVED - THANK YOU", in: "500.00" },
    ]),
  ),
);
const LLOYDS = csv(
  "lloyds.csv",
  templateStatement(
    lloyds([
      { date: "2026-04-01", description: "SYNTHETIC EMPLOYER SALARY", in: "2000.00" },
      { date: "2026-04-10", description: "HSBC CREDIT CARD", out: "500.00", type: "DD" },
    ]),
  ),
);

test("I-4: the owner is told about the automatic match, keeps it, and spending is £500 with no extra income", async ({ page }) => {
  await start(page);
  await upload(page, CARD, LLOYDS);
  const notice = page.getByTestId("auto-match-notice");
  await expect(notice).toContainText("1 payment matched automatically between your accounts.");
  await expect(notice).toContainText("card repayment");
  await page.getByTestId("keep-auto-matches").click();
  await expect(notice).toBeHidden();

  await nav(page, "Overview");
  const money = page.getByTestId("money-card");
  await expect(money.getByTestId("total-spending")).toContainText("£500.00");
  await expect(money.getByTestId("total-income")).toContainText("£0.00");
  await expect(money.getByTestId("total-moved")).toContainText("Card repayments: £500.00");
  await expect(money.getByTestId("money-accounts")).toBeVisible();
  await page.getByTestId("money-basis").selectOption("posting");
  await expect(money.getByTestId("money-accounts")).toContainText("£2,000.00");

  await nav(page, "Reconciliation");
  await page.getByTestId("tab-matches").click();
  await expect(page.getByTestId("confirmed-match")).toHaveCount(1);
  expect(await page.content()).not.toContain("99994321");
});

test("the owner can undo an automatic match and link the two rows again from Income & spending", async ({ page }) => {
  await start(page);
  await upload(page, CARD, LLOYDS);
  await page.getByTestId("review-auto-matches").click();
  await expect(page.getByTestId("matches-tab")).toBeVisible();
  const match = page.getByTestId("automatic-match");
  await expect(match).toHaveCount(1);
  await expect(match.getByTestId("match-leg")).toHaveCount(2);
  await match.getByTestId("unlink-match").click();
  await expect(page.getByTestId("automatic-match")).toHaveCount(0);
  // Both sides are now held as "other side not found", never spending or income.
  await expect(page.getByTestId("unresolved")).toHaveCount(2);

  await nav(page, "Income & spending");
  await page.getByTestId("filter-counts-as").selectOption("unresolved");
  const rows = page.getByTestId("transaction-row");
  await expect(rows).toHaveCount(2);
  for (const r of await rows.all()) await r.getByRole("checkbox").check();
  await page.getByTestId("link-selected").click();
  await expect(page.getByTestId("transactions-notice")).toContainText("Linked as one payment between your accounts");
  await expect(page.getByTestId("transactions-message")).toHaveCount(0);
  await page.getByTestId("filter-counts-as").selectOption("matched");
  await expect(rows).toHaveCount(2);
  await expect(rows.first().getByTestId("counts-as")).toContainText("Matched with");

  // Undo restores the unlinked state in one step.
  await page.getByTestId("undo").click();
  await page.getByTestId("filter-counts-as").selectOption("unresolved");
  await expect(rows).toHaveCount(2);
});

test("a statement that doesn't reconcile is listed with where the difference is, and exports after the privacy warning", async ({ page }) => {
  await start(page);
  const bad = lloyds(
    [
      { date: "2026-03-02", description: "SYNTHETIC SALARY", in: "600.00" },
      { date: "2026-03-12", description: "SYNTHETIC GROCER", out: "300.00" },
    ],
    { start: "2026-03-01", end: "2026-03-31", opening: "1000.00", closing: "1300.00", totalIn: "650.00", totalOut: "350.00" },
  );
  await upload(page, csv("march.csv", templateStatement(bad)));
  await expect(page.getByTestId("statement-comments")).toContainText("extracted credits differ by £50.00 (less read than reported)");
  await expect(page.getByTestId("statement-comments")).toContainText("extracted debits differ by £50.00 (less read than reported)");
  await page.getByTestId("statements-to-check").getByRole("link", { name: "1 statement to check" }).click();

  const row = page.getByTestId("reconciliation-row");
  await expect(row).toHaveCount(1);
  await expect(row).toContainText("Needs reconciliation");
  await row.getByTestId("recon-toggle").click();
  await expect(page.getByTestId("reconciliation-detail")).toBeVisible();
  await expect(page.getByTestId("reconciliation-checks")).toContainText("£50.00 less read than reported");

  let warning = "";
  page.on("dialog", async (d) => {
    warning = d.message();
    await d.accept();
  });
  for (const kind of ["csv", "xlsx", "pdf"] as const) {
    const [download] = await Promise.all([page.waitForEvent("download"), page.getByTestId(`export-${kind}`).click()]);
    expect(download.suggestedFilename()).toMatch(new RegExp(`^StatementReconciliation_\\d{4}-\\d{2}-\\d{2}\\.${kind}$`));
    const path = await download.path();
    expect(path).toBeTruthy();
  }
  expect(warning).toContain("This file is not encrypted.");
  await expect(page.getByTestId("recon-message")).toContainText(".pdf was offered as a download. It is not encrypted: keep it somewhere private.");
});

test("reconciliation tabs work from the keyboard and from a link", async ({ page }) => {
  await start(page);
  await upload(page, LLOYDS);
  await nav(page, "Reconciliation");
  const first = page.getByTestId("tab-statements");
  await first.focus();
  await page.keyboard.press("ArrowRight");
  await expect(page.getByTestId("tab-matches")).toHaveAttribute("aria-selected", "true");
  await expect(page.getByTestId("tab-matches")).toBeFocused();
  await page.keyboard.press("End");
  await expect(page.getByTestId("tab-rates")).toHaveAttribute("aria-selected", "true");
  await expect(page.getByTestId("fx-tab")).toBeVisible();
  await page.keyboard.press("Home");
  await expect(first).toHaveAttribute("aria-selected", "true");
  await page.keyboard.press("ArrowLeft");
  await expect(page.getByTestId("tab-rates")).toHaveAttribute("aria-selected", "true");
  await expect(page).toHaveURL(/#rates$/);
});
