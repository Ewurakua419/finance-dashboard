import { expect, test, type Page } from "./support/test";
import { hsbcStyleCsv, lloydsStyleCsv, statement, templateCsv, unknownLayoutCsv } from "../synthetic/csv-statements";
import { installFakeFsa } from "./support/fake-fsa";

/**
 * Phase 2 browser tests: statements, accounts, people and transactions through
 * the real UI against the exact build. Every file is SYNTHETIC, generated in
 * the test (fake 9999xxxx account numbers).
 */

const PASS = "tulip canyon mortar velvet";
test.describe.configure({ timeout: 90_000 });

async function start(page: Page) {
  await page.addInitScript(installFakeFsa);
  await page.goto("/");
  await page.getByTestId("new-workspace").click();
  const dialog = page.getByTestId("new-workspace-dialog");
  await page.getByTestId("new-passphrase").fill(PASS);
  await page.getByTestId("confirm-passphrase").fill(PASS);
  await page.getByTestId("ack-recovery").check();
  await dialog.getByRole("button", { name: "Create workspace" }).click();
  await expect(dialog).toBeHidden({ timeout: 20_000 });
  // In-app navigation keeps the open workspace (a reload would close it).
  await page.getByRole("link", { name: "Statements & accounts" }).first().click();
  await expect(page.getByTestId("statements-section")).toBeVisible();
}

const csv = (name: string, text: string) => ({ name, mimeType: "text/csv", buffer: Buffer.from(text) });
const upload = (page: Page, ...files: ReturnType<typeof csv>[]) => page.getByTestId("statement-file-input").setInputFiles(files);
const results = (page: Page) => page.getByTestId("import-results");

test("a workspace must be open", async ({ page }) => {
  await page.goto("/accounts/");
  await expect(page.getByTestId("needs-workspace")).toBeVisible();
  await page.goto("/transactions/");
  await expect(page.getByTestId("needs-workspace")).toBeVisible();
});

test("I-2 / I-2A: template import with checks, then re-upload adds nothing; undo removes the import", async ({ page }) => {
  await start(page);
  const text = templateCsv(statement({ seed: 101 }));
  await upload(page, csv("march.csv", text));
  await expect(results(page)).toContainText("march.csv: 12 new transactions. Account: new account SYNTHETIC CURRENT ACCOUNT (SYNTHETIC BANK A ••0001).");
  await expect(page.getByTestId("statement-row")).toHaveCount(1);
  await expect(page.getByTestId("statement-row")).toContainText("Imported and checked");
  await expect(page.getByTestId("account-row")).toContainText("••0001");
  expect(await page.content()).not.toContain("99990001");

  await page.getByTestId("statement-row").getByRole("button", { name: "Details" }).click();
  const checks = page.getByTestId("statement-checks");
  await expect(checks.getByText("Agrees")).toHaveCount(4);
  await page.getByTestId("statement-details").getByRole("button", { name: "Close" }).click();

  await upload(page, csv("march.csv", text));
  await expect(results(page)).toContainText("march.csv has already been uploaded. No new transactions were added.");
  await expect(page.getByTestId("statement-row")).toHaveCount(1);

  await page.getByTestId("undo").click(); // the re-upload added nothing, so Undo reverses the first import
  await expect(page.getByTestId("no-statements")).toBeVisible();
  await page.getByTestId("tab-accounts").click();
  await expect(page.getByTestId("no-accounts")).toBeVisible();
});

test("T03: an overlapping bank CSV is not counted twice; Lloyds-style starter layout matches by number", async ({ page }) => {
  await start(page);
  const s = statement({ seed: 102 });
  await upload(page, csv("template.csv", templateCsv(s)), csv("bank.csv", lloydsStyleCsv(s)));
  await expect(results(page)).toContainText("bank.csv: 0 new transactions, 12 already in your records (not counted twice)");
  await expect(page.getByTestId("account-row")).toHaveCount(1);
  await page.getByRole("link", { name: "Income & spending" }).first().click();
  await expect(page.getByTestId("transaction-row")).toHaveCount(12);
  await page.getByTestId("show-hidden").check();
  await expect(page.getByTestId("transaction-row")).toHaveCount(24);
});

test("HSBC-style file is unassigned until moved; deleting a statement can be undone", async ({ page }) => {
  await start(page);
  await upload(page, csv("hsbc.csv", hsbcStyleCsv(statement({ seed: 103 }))));
  await expect(results(page)).toContainText("no account yet");
  await expect(page.getByTestId("statement-row")).toContainText("account not chosen yet");

  await page.getByTestId("tab-accounts").click();
  await page.getByTestId("add-account").click();
  await page.getByTestId("account-nickname").fill("SYNTHETIC HSBC current");
  await page.getByTestId("save-account").click();
  await expect(page.getByTestId("account-row")).toHaveCount(1);

  await page.getByTestId("tab-statements").click();
  await page.getByTestId("statement-row").getByRole("checkbox").check();
  await page.getByTestId("move-to").selectOption({ label: "SYNTHETIC HSBC current" });
  await page.getByTestId("move-statements").click();
  await expect(page.getByTestId("statement-row")).toContainText("SYNTHETIC HSBC current");

  page.once("dialog", (d) => void d.accept());
  await page.getByTestId("statement-row").getByRole("checkbox").check();
  await page.getByTestId("delete-statements").click();
  await expect(page.getByTestId("no-statements")).toBeVisible();
  await expect(page.getByTestId("undo")).toContainText("Delete 1 statement");
  await page.getByTestId("undo").click();
  await expect(page.getByTestId("statement-row")).toHaveCount(1);
});

test("an unknown CSV layout is matched once and remembered", async ({ page }) => {
  await start(page);
  const s = statement({ seed: 104 });
  await upload(page, csv("unknown.csv", unknownLayoutCsv(s)));
  await expect(page.getByTestId("staged-files")).toContainText("doesn't recognise this CSV layout");
  await page.getByTestId("match-columns").click();
  const dialog = page.getByTestId("mapping-dialog");
  await dialog.getByText("One amount column with + and −").click();
  await page.getByTestId("map-date").selectOption({ index: 1 });
  await page.getByTestId("map-description").selectOption({ index: 2 });
  await page.getByTestId("map-amount").selectOption({ index: 3 });
  await dialog.getByLabel("In the amount column, a positive number means").selectOption("positive-out");
  await dialog.getByLabel("Dates are written").selectOption("ymd");
  await page.getByTestId("layout-name").fill("SYNTHETIC bank C CSV");
  await page.getByTestId("save-layout").click();
  await expect(dialog).toBeHidden();
  await expect(results(page)).toContainText("unknown.csv: 12 new transactions. Account: no account yet");

  await upload(page, csv("unknown-again.csv", unknownLayoutCsv(statement({ seed: 105 }))));
  await expect(results(page)).toContainText("unknown-again.csv: 12 new transactions");
});

test("review mode, people and joint owners, manual entry with duplicate warning, and save keeps it all", async ({ page }) => {
  await start(page);
  await page.getByTestId("review-mode").check();
  await upload(page, csv("plain.csv", templateCsv(statement({ seed: 106 }), { omitFigures: true })));
  await expect(page.getByTestId("staged-files")).toContainText("Ready: 12 transactions");
  await page.getByTestId("import-staged").click();
  await expect(page.getByTestId("statement-row")).toContainText("transactions only");

  await page.getByTestId("tab-people").click();
  for (const name of ["SYNTHETIC Sam", "SYNTHETIC Alex"]) {
    await page.getByTestId("add-person").click();
    await page.getByTestId("person-name").fill(name);
    await page.getByTestId("save-person").click();
  }
  await expect(page.getByTestId("person-row")).toHaveCount(2);
  await page.getByTestId("tab-accounts").click();
  await page.getByTestId("edit-account").click();
  await page.getByTestId("account-owner").nth(0).check();
  await page.getByTestId("account-owner").nth(1).check();
  await page.getByTestId("save-account").click();
  await expect(page.getByTestId("account-row")).toContainText("Joint: SYNTHETIC Sam and SYNTHETIC Alex");

  await page.getByRole("link", { name: "Income & spending" }).first().click();
  const first = page.getByTestId("transaction-row").first();
  const dateText = (await first.locator("td").nth(1).innerText()).split("\n")[0] ?? "";
  const [d, m, y] = dateText.split("/");
  const outCell = (await first.locator("td").nth(4).innerText()).replace(/[£,]/g, "");
  const inCell = (await first.locator("td").nth(3).innerText()).replace(/[£,]/g, "");
  await page.getByTestId("add-transaction").click();
  await page.getByTestId("txn-date").fill(`${y}-${m}-${d}`);
  await page.getByTestId("txn-description").fill("SYNTHETIC cash");
  if (inCell) await page.getByTestId("txn-money-in").check();
  await page.getByTestId("txn-amount").fill(inCell || outCell);
  await page.getByTestId("save-transaction").click();
  await expect(page.getByTestId("duplicate-warning")).toContainText("This might already be recorded");
  await page.getByTestId("add-anyway").click();
  await expect(page.getByTestId("transaction-row")).toHaveCount(13);

  await page.getByTestId("save-workspace").click();
  await expect(page.getByTestId("save-status")).toContainText("Saved");
  const storage = await page.evaluate(async () => ({ local: localStorage.length, session: sessionStorage.length, idb: (await indexedDB.databases()).length }));
  expect(storage).toEqual({ local: 0, session: 0, idb: 0 });
});

test("an unreadable PDF is explained, not imported, and other files in the batch still import", async ({ page }) => {
  await start(page);
  await upload(page, { name: "statement.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.7 synthetic") }, csv("ok.csv", templateCsv(statement({ seed: 107 }))));
  await expect(page.getByTestId("staged-files")).toContainText("damaged or isn't a real PDF");
  await expect(results(page)).toContainText("ok.csv: 12 new transactions");
});
