/**
 * Checks that used to be done by hand on Windows and didn't have a browser
 * test of their own. Each name starts with its numbers in
 * tests/manual/windows-checks.json. Every file and figure is SYNTHETIC.
 */
import { readFile } from "node:fs/promises";
import { statement, templateCsv } from "../synthetic/csv-statements";
import { hsbcCard, lloyds, templateStatement } from "../synthetic/household";
import { pdfSet } from "../synthetic/pdf-set";
import { expect, test, type Page } from "./support/test";
import { nav, newWorkspace, openSaved, PASS, unlockFile } from "./support/workspace";

test.describe.configure({ timeout: 120_000 });

const status = (page: Page) => page.getByTestId("save-status");
const csv = (name: string, text: string) => ({ name, mimeType: "text/csv", buffer: Buffer.from(text) });
const upload = (page: Page, ...files: { name: string; mimeType: string; buffer: Buffer }[]) => page.getByTestId("statement-file-input").setInputFiles(files);
const results = (page: Page) => page.getByTestId("import-results");

test("10, 13: a file changed elsewhere is never overwritten, and a backup copy leaves the original as the one to save", async ({ page }) => {
  await newWorkspace(page);
  await page.getByTestId("save-workspace").click();
  await expect(status(page)).toContainText("Saved at");

  await page.evaluate(() => (window.__fsa.control.nextSaveName = "backup.hfw"));
  await page.getByRole("button", { name: "Save a backup copy" }).click();
  await expect.poll(() => page.evaluate(() => [...window.__fsa.files.keys()])).toEqual(["household.hfw", "backup.hfw"]);
  const rename = async (name: string) => {
    await page.getByLabel("Household name").fill(name);
    await page.getByRole("button", { name: "Change name" }).click();
    await expect(status(page)).toContainText("Unsaved changes");
  };
  const size = (name: string) => page.evaluate((n) => window.__fsa.files.get(n)?.lastModified, name);
  const [original, backup] = [await size("household.hfw"), await size("backup.hfw")];
  await page.getByTestId("household-fold-open").click();
  await rename("SYNTHETIC second name");
  await page.getByTestId("save-workspace").click();
  await expect(status(page)).toContainText("Saved at");
  expect(await size("household.hfw")).not.toBe(original);
  expect(await size("backup.hfw")).toBe(backup);

  // Another program replaces the file.
  await page.evaluate(() => window.__fsa.files.set("household.hfw", { bytes: new Uint8Array([1, 2, 3]), lastModified: 99_999 }));
  await rename("SYNTHETIC third name");
  await page.getByTestId("save-workspace").click();
  await expect(page.getByTestId("workspace-message")).toContainText("was changed outside this app");
  await expect(status(page)).not.toContainText("Saved at");
  expect(await page.evaluate(() => window.__fsa.files.get("household.hfw")?.bytes.length)).toBe(3);
});

test("14: after changing the passphrase and saving, only the new one opens the file", async ({ page }) => {
  await newWorkspace(page);
  await nav(page, "Security, privacy and release information");
  const form = page.getByTestId("change-passphrase-form");
  const next = "harbour violet anchor nutmeg";
  await form.getByLabel("Current passphrase").fill(PASS);
  await form.getByLabel("New passphrase", { exact: true }).fill(next);
  await form.getByLabel("Type the new passphrase again").fill(next);
  await form.getByRole("button", { name: "Change passphrase" }).click();
  await expect(form.getByRole("status")).toContainText("Passphrase changed", { timeout: 20_000 });
  await page.getByTestId("save-workspace").click();
  await expect(status(page)).toContainText("Saved at", { timeout: 20_000 });
  const bytes = await page.evaluate(() => Array.from(window.__fsa.files.get("household.hfw")?.bytes ?? []));

  await page.reload();
  await page.evaluate((b) => window.__fsa.files.set("household.hfw", { bytes: new Uint8Array(b), lastModified: 5 }), bytes);
  await page.getByTestId("open-workspace").click();
  const dialog = page.getByTestId("open-workspace-dialog");
  await page.getByTestId("open-passphrase").fill(PASS);
  await dialog.getByRole("button", { name: "Unlock" }).click();
  await expect(dialog.getByRole("alert")).toContainText("didn't unlock the file", { timeout: 20_000 });
  await page.getByTestId("open-passphrase").fill(next);
  await dialog.getByRole("button", { name: "Unlock" }).click();
  await expect(dialog).toBeHidden({ timeout: 20_000 });
});

test("18, 19, 22: the template downloads blank with its guide, and two files dropped together are both read", async ({ page }) => {
  await newWorkspace(page);
  await nav(page, "Statements & accounts");
  const [template] = await Promise.all([page.waitForEvent("download"), page.getByTestId("download-template").click()]);
  expect(template.suggestedFilename()).toBe("statement-data-template-v1.csv");
  expect((await readFile(await template.path(), "utf8")).trim().split(/\r?\n/)).toHaveLength(1);
  const [guide] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: /Template guide/i }).click()]);
  expect((await readFile(await guide.path(), "utf8")).length).toBeGreaterThan(500);

  const files = [["one.csv", templateCsv(statement({ seed: 701 }))], ["two.csv", templateCsv(statement({ seed: 702, periodStart: "2026-04-01", periodEnd: "2026-04-30" }))]];
  const transfer = await page.evaluateHandle((list) => {
    const t = new DataTransfer();
    for (const [name, text] of list) t.items.add(new File([text as string], name as string, { type: "text/csv" }));
    return t;
  }, files);
  await page.getByTestId("drop-zone").dispatchEvent("drop", { dataTransfer: transfer });
  await expect(results(page)).toContainText("one.csv: 12 new transactions");
  await expect(results(page)).toContainText("two.csv: 12 new transactions");
});

test("26, 27: the list and its totals follow the filters, and everything is still there after saving and reopening", async ({ page }) => {
  await newWorkspace(page);
  await nav(page, "Statements & accounts");
  await upload(
    page,
    csv("card.csv", templateStatement(hsbcCard([{ date: "2026-03-03", description: "SYNTHETIC GROCER", out: "300.00" }]))),
    csv("current.csv", templateStatement(lloyds([{ date: "2026-04-01", description: "SYNTHETIC EMPLOYER SALARY", in: "2000.00" }, { date: "2026-04-12", description: "SYNTHETIC SHOES", out: "80.00" }]))),
  );
  await expect(page.getByTestId("account-row")).toHaveCount(2);
  await nav(page, "Income & spending");
  const rows = page.getByTestId("transaction-row");
  await expect(rows).toHaveCount(3);
  const accounts = page.getByTestId("filter-account");
  await accounts.selectOption({ index: await accounts.locator("option").evaluateAll((all) => all.findIndex((o) => /Lloyds/.test(o.textContent ?? ""))) });
  await expect(rows).toHaveCount(2);
  await page.getByTestId("filter-search").fill("SHOES");
  await expect(rows).toHaveCount(1);
  await expect(page.locator("main")).toContainText("£80.00");
  await expect(page.locator("main")).not.toContainText("£2,000.00");

  await page.getByTestId("save-workspace").click();
  await expect(status(page)).toContainText("Saved at");
  const bytes = await page.evaluate(() => Array.from(window.__fsa.files.get("household.hfw")?.bytes ?? []));
  await page.reload();
  await page.evaluate((b) => window.__fsa.files.set("household.hfw", { bytes: new Uint8Array(b), lastModified: 5 }), bytes);
  await unlockFile(page, PASS);
  await nav(page, "Income & spending");
  await expect(rows).toHaveCount(3);
  await nav(page, "Statements & accounts");
  await expect(page.getByTestId("statement-row")).toHaveCount(2);
});

test("29–37, 39: the whole set of made-up PDFs reads as it should, one after another", async ({ page }) => {
  await newWorkspace(page);
  await nav(page, "Statements & accounts");
  const set = new Map(await pdfSet());
  const add = async (name: string, says: string | RegExp) => {
    await upload(page, { name, mimeType: "application/pdf", buffer: Buffer.from(set.get(name) as Uint8Array) });
    await expect(page.getByTestId("statements-section")).toContainText(says);
  };
  const details = async (name: string, check: (d: ReturnType<Page["getByTestId"]>) => Promise<void>) => {
    await page.getByTestId("statement-row").filter({ hasText: name }).getByRole("button", { name: "Details" }).click();
    await check(page.getByTestId("statement-details"));
    await page.getByTestId("statement-details").getByRole("button", { name: "Close" }).click();
  };
  await add("01-lloyds-style-march.pdf", "01-lloyds-style-march.pdf: 14 new transactions. Account: new account Classic Account ••0001");
  await add("11-lloyds-style-march-copy.pdf", "is identical to 01-lloyds-style-march.pdf");
  await add("02-lloyds-style-closing-mismatch.pdf", "02-lloyds-style-closing-mismatch.pdf: 8 new transactions");
  await details("02-lloyds", async (d) => {
    await expect(d.getByTestId("statement-checks")).toContainText("£10.00");
    await expect(d.getByTestId("statement-checks")).toContainText("Agrees");
  });
  await add("03-hsbc-style-current.pdf", "03-hsbc-style-current.pdf: 20 new transactions");
  await add("04-card-full-balance.pdf", "04-card-full-balance.pdf: 3 new transactions. Account: new account Visa Credit Card ••0042");
  await add("05-other-issuer-card.pdf", /05-other-issuer-card\.pdf: 3 new transactions\. Account: new account .*••0099/);
  await add("06-other-bank.pdf", "06-other-bank.pdf: 10 new transactions");
  await add("10-damaged.pdf", "damaged or isn't a real PDF");
  await expect(page.getByTestId("account-row").filter({ hasText: "Credit card" })).toHaveCount(2);
  await nav(page, "Income & spending");
  await expect(page.locator("main")).not.toContainText(/BALANCE (BROUGHT|CARRIED) FORWARD/i);
});

test("52: a payment in euros is only suggested at the owner's rate, never linked", async ({ page }) => {
  await newWorkspace(page);
  await nav(page, "Reconciliation");
  await page.getByTestId("tab-rates").click();
  await page.getByLabel("From currency").selectOption("EUR");
  await page.getByLabel("To currency").selectOption("GBP");
  await page.getByTestId("fx-rate").fill("0.86");
  await page.getByTestId("fx-save").click();
  await expect(page.getByTestId("rates-table")).toContainText("1 EUR = 0.86 GBP");
  await nav(page, "Statements & accounts");
  const euro = { provider: "SYNTHETIC EURO BANK", nickname: "SYNTHETIC euro account", type: "current", number: "99990005", currency: "EUR" } as const;
  await upload(
    page,
    csv("gbp.csv", templateStatement(lloyds([{ date: "2026-04-10", description: "TRANSFER TO 99990005", out: "430.00" }]))),
    csv("eur.csv", templateStatement({ ...euro, rows: [{ date: "2026-04-11", description: "TRANSFER FROM 99990001", in: "500.00" }] })),
  );
  await expect(page.getByTestId("account-row")).toHaveCount(2);
  await nav(page, "Reconciliation");
  await page.getByTestId("tab-matches").click();
  await expect(page.getByTestId("suggestion")).toHaveCount(1);
  await expect(page.getByTestId("suggestion")).toContainText(/exchange rate/i);
  await expect(page.getByTestId("automatic-match")).toHaveCount(0);
  await expect(page.getByTestId("confirmed-match")).toHaveCount(0);
});

test("69, 73: leaving an account out changes the totals, and the cash-flow export warns first", async ({ page }) => {
  await newWorkspace(page);
  await nav(page, "Statements & accounts");
  const joint = { provider: "Lloyds", nickname: "SYNTHETIC joint", type: "current", number: "99990002" } as const;
  await upload(
    page,
    csv("own.csv", templateStatement(lloyds([{ date: "2026-04-01", description: "SYNTHETIC EMPLOYER SALARY", in: "2000.00" }, { date: "2026-04-12", description: "=SYNTHETIC SHOES", out: "80.00" }]))),
    csv("joint.csv", templateStatement({ ...joint, rows: [{ date: "2026-04-20", description: "SYNTHETIC GROCER", out: "120.00" }] })),
  );
  await expect(page.getByTestId("account-row")).toHaveCount(2);
  await nav(page, "Cash flow");
  await page.getByTestId("tab-cash").click();
  await expect(page.getByTestId("cash-net")).toContainText("£1,800.00");
  await page.getByTestId("cash-view").getByLabel("SYNTHETIC joint").uncheck();
  await expect(page.getByTestId("cash-net")).toContainText("£1,920.00");

  let warning = "";
  page.on("dialog", (d) => {
    warning = d.message();
    void d.accept();
  });
  await page.getByTestId("tab-use").click();
  const [file] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "Export CSV" }).click()]);
  expect(warning).toContain("not encrypted");
  const text = await readFile(await file.path(), "utf8");
  expect(text).not.toMatch(/9999\d{4}/);
  // Nothing a spreadsheet would run as a formula.
  expect(text).not.toMatch(/(^|,)"?[=@]/m);
});

test("80: something with no value is missing, never zero, and the total says it's partial", async ({ page }) => {
  await newWorkspace(page);
  await nav(page, "Assets & debts");
  await page.getByTestId("tab-holdings").click();
  for (const [name, value] of [["SYNTHETIC valued", "3000"], ["SYNTHETIC no value", ""]] as const) {
    await page.getByTestId("add-asset").click();
    const form = page.getByTestId("asset-form");
    await form.getByTestId("asset-type").selectOption("current");
    await form.getByTestId("asset-name").fill(name);
    if (value) {
      await form.getByTestId("asset-value").fill(value);
      await form.getByTestId("asset-value-date").fill(new Date(Date.now() - 20 * 86_400_000).toISOString().slice(0, 10));
    }
    await form.getByTestId("asset-save").click();
    await expect(form).toBeHidden();
  }
  await page.getByTestId("tab-position").click();
  await expect(page.getByTestId("position-net")).toContainText("£3,000.00");
  await expect(page.getByTestId("position-partial")).toBeVisible();
  await expect(page.getByTestId("position-exclusions")).toContainText("SYNTHETIC no value");
});

for (let version = 1; version <= 11; version += 1) {
  test(`64, 74, 88, 103, 118: a workspace saved by data version ${version} opens and shows every page`, async ({ page }) => {
    const errors: string[] = [];
    page.on("pageerror", (e) => void errors.push(String(e)));
    await openSaved(page, version);
    for (const [link, heading] of [["Statements & accounts", "Statements & accounts"], ["Income & spending", "Income & spending"], ["Cash flow", "Cash flow"], ["Assets & debts", "Assets & debts"], ["Goals & plans", "Goals & plans"], ["Pay & retirement", "Pay & retirement"], ["Compare decisions", "Compare decisions"], ["Reconciliation", "Reconciliation"]] as const) {
      await nav(page, link);
      await expect(page.getByRole("heading", { level: 1, name: heading })).toBeVisible();
    }
    expect(errors).toEqual([]);
  });
}
