import { expect, test, type Page } from "@playwright/test";
import { statement } from "../synthetic/csv-statements";
import { foreignHeadingPdf, hsbcStyleCardPdf, lloydsStylePages, lloydsStylePdf, scannedPdf, type CardSpec } from "../synthetic/pdf-statements";
import type { LocalDate } from "../../src/lib/dates";
import { installFakeFsa } from "./support/fake-fsa";

/**
 * Phase 3 browser tests: PDF statements through the real UI and the exact
 * build, with the bundled pdf.js and text-recognition engine. Every PDF is
 * SYNTHETIC, generated in the test (fake 9999xxxx numbers). Every request the
 * page makes is recorded and must stay on this computer (T12 / S-02 indicator).
 */

const PASS = "tulip canyon mortar velvet";
test.describe.configure({ timeout: 120_000 });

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

const pdf = (name: string, bytes: Uint8Array) => ({ name, mimeType: "application/pdf", buffer: Buffer.from(bytes) });
const upload = (page: Page, ...files: ReturnType<typeof pdf>[]) => page.getByTestId("statement-file-input").setInputFiles(files);
const results = (page: Page) => page.getByTestId("import-results");

test.afterEach(() => {
  expect(offOrigin, "every request stays on this computer").toEqual([]);
});

test("I-2A: a Lloyds-style PDF is read, the account is created and every check agrees", async ({ page }) => {
  await start(page);
  const s = statement({ seed: 301, transactionCount: 30 });
  await upload(page, pdf("lloyds-march.pdf", lloydsStylePdf(s, { wrapEvery: 5, rowsPerPage: 12 })));
  await expect(results(page)).toContainText("lloyds-march.pdf: 30 new transactions. Account: new account Classic Account ••0001 (Lloyds Bank ••0001).");
  await expect(page.getByTestId("statement-row")).toContainText("Imported and checked");
  await expect(page.getByTestId("account-row")).toContainText("Current account");
  expect(await page.content()).not.toContain("99990001");

  await page.getByTestId("statement-row").getByRole("button", { name: "Details" }).click();
  const details = page.getByTestId("statement-details");
  await expect(details.getByTestId("statement-checks").getByText("Agrees")).toHaveCount(4);
  await expect(details.getByTestId("pdf-facts")).toHaveText("3 pages");
  await expect(details.getByTestId("statement-fields")).toContainText("Balance on 1 March 2026");
  await expect(details).toContainText("PDF, read automatically from its column headings");
  await details.getByRole("button", { name: "Close" }).click();

  // The same file again adds nothing.
  await upload(page, pdf("lloyds-march.pdf", lloydsStylePdf(s, { wrapEvery: 5, rowsPerPage: 12 })));
  await expect(page.getByTestId("statement-row")).toHaveCount(1);
});

test("a password-protected PDF asks for its password, which is never kept", async ({ page }) => {
  await start(page);
  const s = statement({ seed: 302 });
  await upload(page, pdf("protected.pdf", lloydsStylePdf(s, {}, { password: "SYNTHETIC-open-1" })));
  await expect(page.getByTestId("staged-message")).toContainText("protected with a password");
  await page.getByTestId("pdf-password").fill("wrong password");
  await page.getByTestId("pdf-password-open").click();
  await expect(page.getByTestId("staged-message")).toContainText("didn't open the statement");
  await expect(page.getByTestId("pdf-password")).toHaveValue("");
  await page.getByTestId("pdf-password").fill("SYNTHETIC-open-1");
  await page.getByTestId("pdf-password-open").click();
  await expect(results(page)).toContainText("protected.pdf: 12 new transactions");
  const stored = await page.evaluate(() => JSON.stringify({ local: { ...localStorage }, session: { ...sessionStorage } }));
  expect(stored).not.toContain("SYNTHETIC-open-1");
  expect(await page.content()).not.toContain("SYNTHETIC-open-1");
});

test("I-3: a card PDF reads its summary, checks credits and debits, and records the repayment notice only as expected", async ({ page }) => {
  await start(page);
  const card: CardSpec = {
    statementDate: "2026-01-15" as LocalDate,
    dueDate: "2026-02-10" as LocalDate,
    debitDate: "2026-02-10" as LocalDate,
    previousBalance: 45000,
    directDebit: "full",
    transactions: [
      { received: "2025-12-17" as LocalDate, date: "2025-12-15" as LocalDate, description: "SYNTHETIC BOOKSHOP", amount: 1299 },
      { received: "2025-12-20" as LocalDate, date: "2025-12-19" as LocalDate, description: "PAYMENT RECEIVED - THANK YOU", amount: -45000 },
      { received: "2026-01-05" as LocalDate, date: "2026-01-04" as LocalDate, description: "SYNTHETIC CAFE", amount: 450 },
    ],
  };
  await upload(page, pdf("card-jan.pdf", hsbcStyleCardPdf(card)));
  await expect(results(page)).toContainText("card-jan.pdf: 3 new transactions. Account: new account Visa Credit Card ••0042");
  await expect(page.getByTestId("account-row")).toContainText("Credit card");
  await page.getByTestId("statement-row").getByRole("button", { name: "Details" }).click();
  const details = page.getByTestId("statement-details");
  await expect(details.getByTestId("statement-checks")).toContainText("Credits (payments and refunds)");
  await expect(details.getByTestId("statement-checks").getByText("Agrees")).toHaveCount(3);
  await expect(details.getByTestId("expected-repayment")).toContainText("£17.49 is due to be collected on 10/02/2026 from the account ending 9911, as the full balance.");
  await expect(details.getByTestId("statement-fields")).toContainText("Payment to be credited by");
  await expect(details.getByTestId("statement-fields")).toContainText("29.9%");
  await details.getByRole("button", { name: "Close" }).click();
  await page.getByRole("link", { name: "Income & spending" }).first().click();
  // Three ledger rows: the summary and the repayment notice are never transactions; years cross December/January correctly.
  await expect(page.getByTestId("transaction-row")).toHaveCount(3);
  await expect(page.getByTestId("transaction-row").first()).toContainText("04/01/2026");
});

test("an unfamiliar PDF layout is matched once, then recognised; the redacted report hides every detail", async ({ page }) => {
  await start(page);
  const s = statement({ seed: 303, transactionCount: 8 });
  await upload(page, pdf("kredit-1.pdf", foreignHeadingPdf(s, "99993517")));
  await expect(page.getByTestId("staged-message")).toContainText("couldn't find the transaction table's column headings");

  await page.getByTestId("layout-report").click();
  const report = page.getByTestId("layout-report-text");
  await expect(report).toContainText("redacted PDF layout report");
  const text = (await report.textContent()) ?? "";
  expect(text).not.toContain("SYNTHETIC");
  expect(text).not.toContain("3517");
  expect(text).not.toMatch(/[0-8]\d*[.,]\d{2}\b(?![%])/);
  const download = page.waitForEvent("download");
  await page.getByTestId("save-layout-report").click();
  expect((await download).suggestedFilename()).toBe("pdf-layout-report.txt");
  await page.getByTestId("layout-report-dialog").getByRole("button", { name: "Close" }).click();

  await page.getByTestId("match-pdf-columns").click();
  const dialog = page.getByTestId("pdf-layout-dialog");
  await expect(dialog.getByTestId("pdf-trial-summary")).toContainText("8 transactions read");
  await dialog.getByTestId("pdf-layout-name").fill("SYNTHETIC Kreditbank");
  await dialog.getByTestId("save-pdf-layout").click();
  await expect(results(page)).toContainText("kredit-1.pdf: 8 new transactions");
  await expect(page.getByTestId("saved-layout-row")).toContainText("SYNTHETIC Kreditbank");

  // A second statement with the same layout is read automatically.
  await upload(page, pdf("kredit-2.pdf", foreignHeadingPdf(statement({ seed: 304, transactionCount: 6, periodStart: "2026-04-01", periodEnd: "2026-04-30" }), "99993517")));
  await expect(results(page)).toContainText("kredit-2.pdf: 6 new transactions");
  await expect(page.getByTestId("account-row")).toHaveCount(1);
});

test("a scanned statement is read with local text recognition", async ({ page }) => {
  test.setTimeout(180_000);
  await start(page);
  const s = statement({ seed: 305, transactionCount: 10 });
  await upload(page, pdf("scanned.pdf", await scannedPdf(lloydsStylePages(s))));
  await expect(results(page)).toContainText("scanned.pdf: 10 new transactions", { timeout: 150_000 });
  await expect(page.getByTestId("statement-row")).toContainText("Scanned");
  await expect(page.getByTestId("statement-row")).toContainText("Imported and checked");
});

test("a damaged PDF is reported plainly and never blocks other files", async ({ page }) => {
  await start(page);
  await upload(page, pdf("broken.pdf", new TextEncoder().encode("%PDF-1.7\nthis is not really a PDF")), pdf("good.pdf", lloydsStylePdf(statement({ seed: 306 }))));
  await expect(page.getByTestId("staged-files")).toContainText("damaged or isn't a real PDF");
  await expect(results(page)).toContainText("good.pdf: 12 new transactions");
});
