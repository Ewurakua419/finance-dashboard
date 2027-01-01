import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { expect, test, type Page } from "@playwright/test";
import { installFakeFsa } from "./support/fake-fsa";

/**
 * Phase 9 browser tests: scenarios, comparing, adopting into the plan,
 * decision records (PRD §12) and assumption packs (§13, R9-H) through the
 * real UI against the exact build. They open the committed version 9
 * workspace: SYNTHETIC statements, a mortgage, goals, planned items, a pack
 * and saved scenarios. Every request is recorded and none may leave the
 * computer.
 */

test.describe.configure({ timeout: 120_000 });

const PASS = "SYNTHETIC fixture passphrase v9";
const FIXTURE = fileURLToPath(new URL("../fixtures/workspace-v9.hfw", import.meta.url));
const offOrigin: string[] = [];
const nav = (page: Page, name: string) => page.getByRole("navigation").getByRole("link", { name, exact: true }).click();
const row = (page: Page, name: string) => page.getByTestId("scenario-row").filter({ hasText: name });
const result = (page: Page, key: string, column: number) => page.locator(`[data-testid="result-row"][data-key="${key}"] td`).nth(column);

async function start(page: Page) {
  offOrigin.length = 0;
  page.on("request", (request) => {
    const url = new URL(request.url());
    if (!["127.0.0.1", "localhost"].includes(url.hostname) && url.protocol !== "data:" && url.protocol !== "blob:") offOrigin.push(request.url());
  });
  page.on("dialog", (d) => void d.accept());
  await page.clock.setFixedTime(new Date("2026-12-27T12:00:00Z"));
  await page.addInitScript(installFakeFsa);
  await page.goto("/");
  const bytes = (await readFile(FIXTURE)).toString("base64");
  await page.evaluate((b64) => window.__fsa.files.set("household.hfw", { bytes: Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)), lastModified: 1 }), bytes);
  await page.getByTestId("open-workspace").click();
  const dialog = page.getByTestId("open-workspace-dialog");
  await dialog.locator('input[type="password"]').fill(PASS);
  await dialog.getByRole("button", { name: "Unlock" }).click();
  await expect(dialog).toBeHidden({ timeout: 30_000 });
  await nav(page, "Compare decisions");
  await expect(page.getByRole("heading", { level: 1, name: "Compare decisions" })).toBeVisible();
}

/** Start "Pay more off your mortgage" with an extra amount each month. */
async function overpay(page: Page, monthly: string) {
  await page.getByTestId("scenario-start").filter({ hasText: "Pay more off your mortgage" }).click();
  await page.getByTestId("change-monthly").fill(monthly);
  await page.getByTestId("change-from").fill("2027-02-01");
  await page.getByTestId("change-save").click();
  await expect(page.getByTestId("scenario-change")).toHaveCount(1);
}

test.afterEach(() => {
  expect(offOrigin, "every request stays on this computer").toEqual([]);
});

test("§12: try a choice next to the plan, save it, revise it, and keep every version", async ({ page }) => {
  await start(page);
  await expect(page.getByTestId("scenario-row")).toHaveCount(1);
  await overpay(page, "200");
  await expect(page.getByTestId("scenario-change")).toContainText('"SYNTHETIC mortgage": pay £200.00 more a month from 01/02/2027');
  await expect(page.getByTestId("scenario-effect")).toContainText("-£");
  await expect(result(page, "end", 1)).toContainText("-£");
  await expect(page.getByTestId("scenario-dirty")).toBeVisible();

  // Switching tabs keeps the unsaved work.
  await page.getByTestId("tab-compare").click();
  await page.getByTestId("tab-scenarios").click();
  await expect(page.getByTestId("scenario-change")).toHaveCount(1);

  await page.getByTestId("scenario-save").click();
  await expect(page.getByTestId("scenarios-message")).toContainText("Your plan hasn't changed.");
  await expect(row(page, "Pay more off your mortgage")).toContainText("Version 1, 1 change");
  await expect(page.getByTestId("scenario-dirty")).toHaveCount(0);

  // Edit, undo the edit, edit again and save a second version.
  await page.getByTestId("change-edit").click();
  await expect(page.getByTestId("change-monthly")).toHaveValue("200.00");
  await page.getByTestId("change-monthly").fill("300");
  await page.getByTestId("change-save").click();
  await expect(page.getByTestId("scenario-change")).toContainText("£300.00");
  await page.getByTestId("scenario-undo").click();
  await expect(page.getByTestId("scenario-change")).toContainText("£200.00");
  await page.getByTestId("change-edit").click();
  await page.getByTestId("change-monthly").fill("300");
  await page.getByTestId("change-save").click();
  await page.getByTestId("scenario-save").click();
  await expect(row(page, "Pay more off your mortgage")).toContainText("Version 2");
  await page.getByTestId("scenario-versions").locator("summary").click();
  await expect(page.getByTestId("scenario-version")).toHaveCount(2);

  // Reset one change, then discard: the saved versions stay.
  await page.getByTestId("change-reset").click();
  await expect(page.getByTestId("scenario-empty")).toBeVisible();
  await page.getByTestId("scenario-discard").click();
  await expect(page.getByTestId("scenario-editor")).toHaveCount(0);
  await expect(row(page, "Pay more off your mortgage")).toContainText("Version 2");

  // Duplicate, archive and remove in bulk.
  await row(page, "Pay more off your mortgage").getByTestId("scenario-select").check();
  await row(page, "SYNTHETIC cautious").getByTestId("scenario-select").check();
  await page.getByTestId("scenarios-duplicate").click();
  await expect(page.getByTestId("scenario-row")).toHaveCount(4);
  await row(page, "(copy)").nth(0).getByTestId("scenario-select").check();
  await row(page, "(copy)").nth(1).getByTestId("scenario-select").check();
  await page.getByTestId("scenarios-remove").click();
  await expect(page.getByTestId("scenario-row")).toHaveCount(2);
});

test("§12: mistakes are explained in plain words", async ({ page }) => {
  await start(page);
  await page.getByTestId("scenario-start").filter({ hasText: "Start from my plan" }).click();
  await expect(page.getByTestId("scenario-save")).toBeDisabled();
  await page.getByTestId("change-add").click();
  await page.getByTestId("change-kind").selectOption("item");
  await page.getByTestId("change-save").click();
  await expect(page.getByTestId("change-error")).toHaveText("Enter what it is.");
  await page.getByTestId("change-name").fill("SYNTHETIC course");
  await page.getByTestId("change-save").click();
  await expect(page.getByTestId("change-error")).toHaveText("Enter the amount as a positive amount.");
  await page.getByTestId("change-amount").fill("500");
  await page.getByTestId("change-save").click();
  await expect(page.getByTestId("scenario-effect")).toHaveText("-£500.00");
  await page.getByTestId("scenario-save").click();
  await expect(page.getByTestId("scenarios-error")).toContainText("Enter a name for the scenario");
});

test("§12: allocate the surplus between goals, the mortgage and investing", async ({ page }) => {
  await start(page);
  await page.getByTestId("scenario-start").filter({ hasText: "Allocate your surplus" }).click();
  await expect(page.getByTestId("surplus-available")).toContainText("Your plan has no surplus");
  const amounts = page.getByTestId("surplus-amount");
  await amounts.first().fill("50");
  await amounts.last().fill("25");
  await page.getByTestId("surplus-save").click();
  await expect(page.getByTestId("surplus-error")).toContainText("assumed return");
  await page.getByTestId("surplus-return").fill("4");
  await page.getByTestId("surplus-save").click();
  await expect(page.getByTestId("scenario-change")).toHaveCount(2);
  await expect(page.getByTestId("scenario-change").nth(1)).toContainText("Invest £25.00 a month");
  await page.getByTestId("scenario-use-plan").click();
  await expect(page.getByTestId("scenario-empty")).toBeVisible();
  await expect(page.getByTestId("scenario-name")).toHaveValue("Allocate your surplus");
});

test("§12: update the plan only after a review, keep the old plan, undo it all, and record why", async ({ page }) => {
  await start(page);
  await row(page, "SYNTHETIC cautious").getByTestId("scenario-adopt").click();
  const rows = page.getByTestId("adopt-row");
  await expect(rows).toHaveCount(3);
  await expect(rows.nth(0)).toContainText("Household inflation is 3%, then 2.5% from 01/01/2028 now. It becomes 5%, then 3% from 01/01/2029.");
  await expect(rows.nth(1)).toHaveAttribute("data-applies", "no");
  await expect(rows.nth(1)).toContainText("Exchange rates are recorded as they are");
  await rows.nth(2).getByTestId("adopt-include").uncheck();
  await expect(rows.nth(2)).toContainText("Left out by you.");
  await expect(page.getByTestId("adopt-confirm")).toHaveText("Update my plan with 1 change");
  await rows.nth(2).getByTestId("adopt-include").check();
  await page.getByTestId("adopt-confirm").click();
  await expect(page.getByTestId("scenarios-message")).toContainText("Your plan now has 2 changes");

  await nav(page, "Goals & plans");
  await page.getByTestId("tab-costs").click();
  await expect(page.getByTestId("planned-row").filter({ hasText: "Extra payment: SYNTHETIC mortgage" })).toBeVisible();
  await page.getByTestId("tab-assumptions").click();
  await expect(page.getByTestId("assumptions-rate")).toHaveValue("5");

  await nav(page, "Compare decisions");
  await page.getByTestId("tab-decisions").click();
  await expect(page.getByTestId("plan-snapshot")).toHaveCount(2);
  await page.getByTestId("plan-snapshot").first().locator("summary").click();
  await expect(page.getByTestId("plan-snapshot").first()).toContainText("Household inflation: 3% a year");
  await page.getByTestId("decision-add").click();
  await page.getByTestId("decision-title").fill("SYNTHETIC mortgage choice");
  await page.getByTestId("decision-option").first().check();
  await page.getByTestId("decision-option").nth(1).check();
  await page.getByTestId("decision-reason").fill("SYNTHETIC reason");
  await page.getByTestId("decision-review").fill("2026-12-27");
  await page.getByTestId("decision-save").click();
  await expect(page.getByTestId("decisions-error")).toHaveText("Choose which option you picked.");
  await page.getByTestId("decision-choice").selectOption("SYNTHETIC cautious");
  await page.getByTestId("decision-save").click();
  await expect(page.getByTestId("decision-card").first()).toContainText("Chosen: SYNTHETIC cautious");
  await expect(page.getByTestId("decisions-due")).toContainText("1 decision to look at again.");
  await nav(page, "Overview");
  await expect(page.getByTestId("overview-decisions-due")).toContainText("1 decision to look at again.");
  await nav(page, "Compare decisions");
  await page.getByTestId("tab-decisions").click();
  await page.getByTestId("decision-edit").first().click();
  await page.getByTestId("decision-result").fill("SYNTHETIC it worked");
  await page.getByTestId("decision-save").click();
  await expect(page.getByTestId("decisions-due")).toHaveCount(0);

  // Undo the note, the decision, then the whole plan update in one go.
  for (let i = 0; i < 3; i += 1) await page.getByRole("button", { name: /^Undo/ }).first().click();
  await expect(page.getByTestId("plan-snapshot")).toHaveCount(1);
  await nav(page, "Goals & plans");
  await page.getByTestId("tab-assumptions").click();
  await expect(page.getByTestId("assumptions-rate")).toHaveValue("3");
});

test("§13 R9-H: templates, a checked import, a pack that does nothing until used, and a comparison", async ({ page }) => {
  await start(page);
  await page.getByTestId("tab-packs").click();
  for (const [button, name] of [["pack-template-xlsx", "AssumptionPack_BlankTemplate.xlsx"], ["pack-template-csv", "AssumptionPack_BlankTemplate.csv"], ["pack-guide", "AssumptionPack_Guide.txt"]] as const) {
    const [file] = await Promise.all([page.waitForEvent("download"), page.getByTestId(button).click()]);
    expect(file.suggestedFilename()).toBe(name);
  }
  const head = "Pack ID,Pack name,Pack version,Row ID,Scenario,Measure,Value,Unit,Currency,Country or place,From,Until,Kind of figure,Basis,Source,Link,Source date,Notes";
  const choose = (name: string, text: string) => page.getByTestId("pack-file").setInputFiles({ name, mimeType: "text/csv", buffer: Buffer.from(text) });
  await choose("not-a-pack.csv", "a,b,c\n1,2,3");
  await expect(page.getByTestId("pack-refused")).toContainText("headings weren't found");
  await choose("empty.csv", `${head}\n`);
  await expect(page.getByTestId("pack-refused")).toContainText("no rows yet");
  const stress = [
    head,
    "stress,SYNTHETIC stress,1,1,Cautious,Household inflation,8,% a year,,,,,What-if,,,,,",
    "stress,SYNTHETIC stress,1,2,Cautious,Mortgage rate,9,% a year,GBP,,,,What-if,,,https://example.invalid/<script>,,<img src=x onerror=alert(1)>",
    "stress,SYNTHETIC stress,1,3,Cautious,Exchange rate change,0.1,% change,GBP,,,,What-if,,,,,",
    "stress,SYNTHETIC stress,1,4,Cautious,Tax rate or threshold,12570,GBP,,UK,,,Published fact,,,,,",
    "stress,SYNTHETIC stress,1,5,Hopeful,Household inflation,1,% a year,,,,,What-if,,,,,",
  ].join("\n");
  await choose("stress.csv", stress);
  await expect(page.getByTestId("pack-counts")).toContainText("4 figures can be imported. 1 row can't be.");
  await expect(page.getByTestId("pack-row").nth(1)).toContainText("<img src=x onerror=alert(1)>");
  await expect(page.getByTestId("pack-row").nth(2)).toHaveAttribute("data-status", "error");
  await expect(page.getByTestId("pack-row").nth(3)).toContainText("Reference only");
  await page.getByTestId("pack-import").click();
  const card = page.getByTestId("pack-card").filter({ hasText: "SYNTHETIC stress" });
  await expect(card.getByTestId("pack-status")).toHaveText("Off");
  await expect(card.getByTestId("pack-use")).toHaveCount(0);
  await choose("stress.csv", stress);
  await expect(page.getByTestId("pack-refused")).toContainText("already imported this version");
  await page.getByTestId("pack-cancel").click();

  for (const name of ["Cautious", "Hopeful"]) {
    if (name === "Cautious") await card.getByTestId("pack-toggle").click();
    await card.getByTestId("pack-scenario").selectOption(name);
    await card.getByTestId("pack-use").click();
    await expect(page.getByTestId("scenario-name")).toHaveValue(name);
    await expect(page.getByTestId("scenario-packs")).toContainText("SYNTHETIC stress, version 1");
    await page.getByTestId("scenario-save").click();
    await expect(page.getByRole("row", { name: `Select ${name} ${name}` })).toBeVisible();
    await page.getByTestId("tab-packs").click();
  }

  await page.getByTestId("tab-compare").click();
  await expect(page.getByTestId("compare-choose")).toHaveCount(3);
  await page.getByRole("checkbox", { name: "Hopeful" }).check();
  await page.getByRole("checkbox", { name: "SYNTHETIC cautious" }).uncheck();
  await expect(page.getByTestId("compare-warnings")).toHaveCount(0);
  const end = [await result(page, "interest", 1).innerText(), await result(page, "interest", 2).innerText()];
  expect(end[0]).not.toBe(end[1]);
  // The one saved yesterday has another basis, and the page says so until they're recalculated.
  await page.getByRole("checkbox", { name: "SYNTHETIC cautious" }).check();
  await expect(page.getByTestId("compare-warnings")).toContainText("different days");
  await page.getByTestId("compare-recalculate").click();
  await expect(page.getByTestId("compare-warnings")).not.toContainText("different days");
  await expect(page.getByTestId("compare-recalculate")).toHaveCount(0);
  const [file] = await Promise.all([page.waitForEvent("download"), page.getByTestId("compare-export-csv").click()]);
  const text = await readFile((await file.path()) as string, "utf8");
  expect(text).toContain("Scenario comparison");
  expect(text).toContain("Hopeful (version 1)");
  const [book] = await Promise.all([page.waitForEvent("download"), page.getByTestId("compare-export-xlsx").click()]);
  expect(book.suggestedFilename()).toBe("scenario-comparison-2026-12-27.xlsx");
});

test("locking removes an unsaved scenario from the page", async ({ page }) => {
  await start(page);
  await overpay(page, "123.45");
  await page.getByRole("button", { name: /^Lock/ }).first().click();
  await expect(page.getByTestId("scenario-editor")).toHaveCount(0);
  expect(await page.content()).not.toContain("123.45");
});
